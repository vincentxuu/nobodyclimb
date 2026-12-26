import { readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { type GoalDraft, type GoalDraftCard, goalDraftCardSchema } from '@nobodyclimb/schemas'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGoalDraft } from '../../services/domain/goal-drafts'
import type { Env } from '../../types'
import { goalDraftRoutes } from '../goal-drafts'

// 保留實際 SQL 和受影響列數，整批在同一個 SQLite 交易內執行以模擬 D1 batch。
function localD1(sqlite: DatabaseSync): D1Database {
  function prepare(sql: string, args: SQLInputValue[] = []) {
    const stmt = sqlite.prepare(sql)
    function execute() {
      const results = stmt.all(...args)
      const meta = sqlite.prepare('SELECT changes() AS changes').get()
      return { success: true, results, meta }
    }
    return {
      bind: (...values: SQLInputValue[]) => prepare(sql, values),
      first: async () => stmt.get(...args) ?? null,
      run: async () => execute(),
      all: async () => execute(),
      execute,
    }
  }
  return {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) {
      sqlite.exec('BEGIN')
      try {
        const results = statements.map((statement) => statement.execute())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  } as unknown as D1Database
}

const create = { action: 'create', goal_type: 'grade', title: '難度挑戰', target: '5.12a' } as const
const secret = crypto.randomUUID()
const issuer = 'local-test'
let sqlite: DatabaseSync
let db: D1Database

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, last_active_at TEXT);
    INSERT INTO users(id) VALUES ('alice'), ('bob');`)
  const schema = readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8')
  const goalTable = schema.match(/CREATE TABLE IF NOT EXISTS user_goals \([^;]+;/)?.[0]
  if (!goalTable) throw new Error('找不到 user_goals 定義')
  sqlite.exec(goalTable)
  sqlite.exec(
    readFileSync(new URL('../../../migrations/0087_goal_drafts.sql', import.meta.url), 'utf8')
  )
  db = localD1(sqlite)
})
afterEach(() => {
  vi.useRealTimers()
  sqlite.close()
})

async function request(id: string, action: string, body: unknown, user = 'alice') {
  const token = await new SignJWT({ sub: user })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(issuer)
    .sign(new TextEncoder().encode(secret))
  const response = await goalDraftRoutes.request(
    `/${id}/${action}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: user ? `Bearer ${token}` : '' },
      body: JSON.stringify(body),
    },
    { DB: db, JWT_SECRET: secret, JWT_ISSUER: issuer } as Env
  )
  expect(
    response.headers.get('content-type'),
    `POST /${id}/${action} 回傳 ${response.status}`
  ).toContain('application/json')
  const json = await response.json()
  expect(json.success).toBe(response.ok)
  return { status: response.status, ...json }
}

function confirm(card: GoalDraftCard, payload = card.payload, user = 'alice') {
  return request(card.id, 'confirm', { approval_token: card.approval_token, payload }, user)
}

function goals() {
  return sqlite.prepare('SELECT * FROM user_goals ORDER BY id').all()
}

function seed() {
  sqlite.exec(`INSERT INTO user_goals(id,user_id,goal_type,title,target,current_value)
    VALUES ('a','alice','volume','次數','10','3'), ('b','bob','volume','次數','8','0')`)
}

function denied(response: { status: number }) {
  expect(response.status).toBeGreaterThanOrEqual(400)
  expect(response.status).toBeLessThan(500)
}

describe('攀岩目標草稿 API（SQLite）', () => {
  it('確認前不寫目標，確認後使用編輯內容，僅接受本人的復原票證', async () => {
    const card = goalDraftCardSchema.parse(await createGoalDraft(db, 'alice', create))
    expect(goals()).toEqual([])
    const result = await confirm(card, { ...create, target: '5.12b' })
    expect(result.success).toBe(true)
    expect(goals()).toMatchObject([{ id: result.data.goal_id, user_id: 'alice', target: '5.12b' }])
    const undo = { undo_token: result.data.undo_token }
    denied(await request(card.id, 'undo', undo, 'bob'))
    const other = await createGoalDraft(db, 'alice', create)
    denied(await request(other.id, 'undo', undo))
    denied(await request(card.id, 'undo', { undo_token: card.approval_token }))
    expect(goals()).toHaveLength(1)
    expect((await request(card.id, 'undo', undo)).success).toBe(true)
    expect(goals()).toEqual([])
    denied(await confirm(card))
    expect(goals()).toEqual([])
  })

  it('兩次同時確認和稍後重送都只能建立一筆', async () => {
    const card = await createGoalDraft(db, 'alice', create)
    const responses = await Promise.all([confirm(card), confirm(card)])
    expect(responses.some((r) => r.success)).toBe(true)
    const [goal] = goals()
    const repeated = await confirm(card)
    for (const result of [...responses, repeated]) {
      if (result.success) expect(result.data.goal_id).toBe(goal.id)
      else denied(result)
    }
    expect(goals()).toEqual([goal])
  })

  it('拒絕匿名、跨帳號、混用其他草稿票證，放棄後不能確認', async () => {
    const card = await createGoalDraft(db, 'alice', create)
    const other = await createGoalDraft(db, 'alice', create)
    const body = { approval_token: card.approval_token }
    expect((await confirm(card, create, '')).status).toBe(401)
    denied(await confirm(card, create, 'bob'))
    denied(await request(card.id, 'discard', body, 'bob'))
    denied(await confirm({ ...card, approval_token: other.approval_token }))
    denied(await request(other.id, 'discard', body))
    expect((await request(card.id, 'discard', body)).success).toBe(true)
    denied(await confirm(card))
    expect(goals()).toEqual([])
  })

  it('資料庫內的原始草稿被更改後，舊票證不可批准', async () => {
    const card = await createGoalDraft(db, 'alice', create)
    sqlite
      .prepare('UPDATE goal_drafts SET payload = ? WHERE id = ?')
      .run(JSON.stringify({ ...create, target: '5.14a' }), card.id)
    denied(await confirm(card))
    expect(goals()).toEqual([])
  })

  it('到期後不能寫入', async () => {
    const card = await createGoalDraft(db, 'alice', create)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.parse(card.expires_at) + 1000))
    denied(await confirm(card))
    expect(goals()).toEqual([])
  })

  it('確認時重新驗證輸入、動作及目標歸屬', async () => {
    seed()
    sqlite.exec(
      "INSERT INTO user_goals(id,user_id,goal_type,title,target) VALUES ('c','alice','volume','次數','15')"
    )
    const before = goals()
    const payload = { action: 'progress', goal_id: 'a', current_value: '6' } as const
    await expect(createGoalDraft(db, 'bob', payload)).rejects.toThrow()
    const card = await createGoalDraft(db, 'alice', payload)
    denied(await confirm(card, create))
    denied(await confirm(card, { ...payload, goal_id: 'b' }))
    denied(await confirm(card, { ...payload, goal_id: 'c' }))
    denied(await confirm(card, { ...payload, current_value: ' ' }))
    denied(
      await request(card.id, 'confirm', {
        approval_token: card.approval_token,
        payload: { ...payload, user_id: 'bob' },
      })
    )
    expect(goals()).toEqual(before)
  })

  it.each<GoalDraft>([
    { action: 'progress', goal_id: 'a', current_value: '6' },
    { action: 'achieve', goal_id: 'a' },
  ])('$action 可還原先前值，不影響別人的目標', async (payload) => {
    seed()
    const before = goals()
    const card = await createGoalDraft(db, 'alice', payload)
    expect(goals()).toEqual(before)
    const result = await confirm(card)
    expect(result.success).toBe(true)
    expect(goals()[0]).toMatchObject(
      payload.action === 'progress'
        ? { current_value: '6' }
        : { status: 'achieved', achieved_at: expect.any(String) }
    )
    expect((await request(card.id, 'undo', { undo_token: result.data.undo_token })).success).toBe(
      true
    )
    expect(goals()[0]).toMatchObject({ status: 'active', achieved_at: null, current_value: '3' })
    expect(goals()[1]).toEqual(before[1])
  })

  it('確認與放棄同時送出時只可完成其中一種操作', async () => {
    const card = await createGoalDraft(db, 'alice', create)
    const [confirmed, discarded] = await Promise.all([
      confirm(card),
      request(card.id, 'discard', { approval_token: card.approval_token }),
    ])
    expect([confirmed, discarded].filter((r) => r.success)).toHaveLength(1)
    expect(goals()).toHaveLength(confirmed.success ? 1 : 0)
    denied(confirmed.success ? discarded : confirmed)
  })

  it('草稿產生後若已有其他進度，不能用舊草稿覆蓋', async () => {
    seed()
    const card = await createGoalDraft(db, 'alice', {
      action: 'progress',
      goal_id: 'a',
      current_value: '4',
    })
    sqlite.exec("UPDATE user_goals SET current_value='8' WHERE id='a'")
    denied(await confirm(card))
    expect(goals()[0].current_value).toBe('8')
  })

  it('確認時若目標已不再進行中，不可修改', async () => {
    seed()
    const card = await createGoalDraft(db, 'alice', { action: 'achieve', goal_id: 'a' })
    sqlite.exec("UPDATE user_goals SET status='paused' WHERE id='a'")
    denied(await confirm(card))
    expect(goals()[0].status).toBe('paused')
  })

  it('復原不能覆蓋確認後的其他編輯', async () => {
    seed()
    const card = await createGoalDraft(db, 'alice', {
      action: 'progress',
      goal_id: 'a',
      current_value: '4',
    })
    const result = await confirm(card)
    sqlite.exec(
      "UPDATE user_goals SET current_value='7',updated_at='2099-01-01T00:00:00.000Z' WHERE id='a'"
    )
    denied(await request(card.id, 'undo', { undo_token: result.data.undo_token }))
    expect(goals()[0].current_value).toBe('7')
  })

  it('同一 operation_id 重送只留一張有效草稿，舊票證失效', async () => {
    const first = await createGoalDraft(db, 'alice', create, 'req-1:0')
    const retry = await createGoalDraft(db, 'alice', { ...create, target: '5.12b' }, 'req-1:0')
    expect(retry.id).toBe(first.id)
    expect(retry.operation_id).toBe('req-1:0')
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM goal_drafts').get()).toEqual({ n: 1 })
    denied(await confirm(first))
    const result = await confirm(retry)
    expect(result.success).toBe(true)
    expect(goals()).toMatchObject([{ target: '5.12b' }])
    // 已確認的操作再重送，不得產生新草稿
    await expect(createGoalDraft(db, 'alice', create, 'req-1:0')).rejects.toMatchObject({
      status: 409,
    })
    expect(goals()).toHaveLength(1)
  })

  it('不同 operation_id 或不同帳號仍可建立同內容草稿', async () => {
    const a = await createGoalDraft(db, 'alice', create, 'req-1:0')
    const b = await createGoalDraft(db, 'alice', create, 'req-2:0')
    const c = await createGoalDraft(db, 'bob', create, 'req-1:0')
    const d = await createGoalDraft(db, 'alice', create)
    expect(new Set([a.id, b.id, c.id, d.id]).size).toBe(4)
    expect(d.operation_id).toBe(d.id)
    expect((await confirm(a)).success).toBe(true)
    expect((await confirm(b)).success).toBe(true)
    expect(goals()).toHaveLength(2)
  })

  it('捨棄後同一操作重送不會復活', async () => {
    const card = await createGoalDraft(db, 'alice', create, 'req-3:0')
    expect(
      (await request(card.id, 'discard', { approval_token: card.approval_token })).success
    ).toBe(true)
    await expect(createGoalDraft(db, 'alice', create, 'req-3:0')).rejects.toMatchObject({
      status: 409,
    })
  })

  it('同一 operation_id 但變更種類或目標不同時不沿用', async () => {
    seed()
    await createGoalDraft(db, 'alice', create, 'req-4:x')
    await expect(
      createGoalDraft(db, 'alice', { action: 'achieve', goal_id: 'a' }, 'req-4:x')
    ).rejects.toMatchObject({ status: 409 })
    expect(sqlite.prepare('SELECT action FROM goal_drafts').all()).toEqual([{ action: 'create' }])
  })

  it('新增後目標已被刪除，復原仍回報成功', async () => {
    const card = await createGoalDraft(db, 'alice', create)
    const result = await confirm(card)
    sqlite.exec('DELETE FROM user_goals')
    const undo = await request(card.id, 'undo', { undo_token: result.data.undo_token })
    expect(undo.success).toBe(true)
    expect(sqlite.prepare('SELECT status FROM goal_drafts').get()).toEqual({ status: 'undone' })
  })

  it('新目標日期早於台灣時間今天時拒絕起草與確認', async () => {
    await expect(
      createGoalDraft(db, 'alice', { ...create, target_date: '2020-06-30' })
    ).rejects.toMatchObject({ status: 400 })
    const card = await createGoalDraft(db, 'alice', { ...create, target_date: '2999-06-30' })
    const result = await request(card.id, 'confirm', {
      approval_token: card.approval_token,
      payload: { ...create, target_date: '2020-06-30' },
    })
    expect(result.success).toBe(false)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM user_goals').get()).toEqual({ n: 0 })
  })
})
