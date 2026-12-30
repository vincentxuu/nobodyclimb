import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { type GoalDraft, type GoalDraftCard, goalDraftCardSchema } from '@nobodyclimb/schemas'
import { aiRequestIssuedAt, generateAIRequestId } from '@nobodyclimb/utils'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { draftGoalChangeTool } from '../../services/agent/tools/goals'
import { goalDraftHistory } from '../../services/agent/trace'
import type { ToolContext } from '../../services/agent/types'
import {
  cleanupExpiredGoalDrafts,
  createGoalDraft,
  discardGoalDraft,
  enableGoalDraftRecovery,
} from '../../services/domain/goal-drafts'
import { GoalService } from '../../services/domain/goals'
import type { Env } from '../../types'
import { goalDraftRoutes } from '../goal-drafts'
import { goalsRoutes } from '../goals'
import { usersRoutes } from '../users'

import { localD1 } from './local-d1'

const create = { action: 'create', goal_type: 'grade', title: '難度挑戰', target: '5.12a' } as const
const secret = crypto.randomUUID()
const issuer = 'local-test'
let sqlite: DatabaseSync
let db: D1Database

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, last_active_at TEXT, is_active INTEGER DEFAULT 1, role TEXT DEFAULT 'user', updated_at TEXT);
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
  it('沒有新增草稿時也分批清除逾期資料，留下未到期的草稿及可復原的快照', async () => {
    const current = await createGoalDraft(db, 'alice', create)
    const confirmed = await createGoalDraft(db, 'bob', create)
    const result = await confirm(confirmed, create, 'bob')
    expect(result.status).toBe(200)
    sqlite
      .prepare("UPDATE goal_drafts SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?")
      .run(confirmed.id)
    sqlite.exec(`WITH RECURSIVE series(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM series WHERE i<501)
      INSERT INTO goal_drafts(id,user_id,action,payload,approval_token_hash,expires_at,created_at,status)
      SELECT 'old-'||i,'alice','create','{}','hash','2000-01-01T00:00:00.000Z','1999-12-31T00:00:00.000Z',
        CASE WHEN i%2=0 THEN 'discarded' ELSE 'pending' END FROM series`)
    const stale = () =>
      sqlite.prepare("SELECT COUNT(*) AS n FROM goal_drafts WHERE id LIKE 'old-%'").get()
    await cleanupExpiredGoalDrafts(db)
    expect(stale()).toEqual({ n: 1 })
    await cleanupExpiredGoalDrafts(db)
    expect(stale()).toEqual({ n: 0 })
    expect((await confirm(current)).status).toBe(200)
    expect(
      (await request(confirmed.id, 'undo', { undo_token: result.data.undo_token }, 'bob')).status
    ).toBe(200)
    expect(goals()).toMatchObject([{ user_id: 'alice' }])
  })

  function batch(prefix: string, userId = 'alice') {
    const cards: GoalDraftCard[] = []
    const ctx = {
      env: { DB: db },
      userId,
      draftOperations: { prefix, seen: {} },
      onDraft: async (card: GoalDraftCard) => {
        cards.push(card)
      },
    } as ToolContext
    return async (draft: GoalDraft) => {
      const result = await draftGoalChangeTool.execute(draft, ctx)
      if (!('drafted' in (result as object))) return null
      return cards.at(-1)!
    }
  }

  it.each([
    { action: 'progress', goal_id: 'a', current_value: '6' },
    { action: 'achieve', goal_id: 'a' },
  ] as const)('同輪重複提出 $action 不能另發票證或在放棄後改用下一個編號', async (change) => {
    seed()
    const send = batch('req-change')
    const first = await send(change)
    expect(first).not.toBeNull()
    expect(await send(change)).toBeNull()
    expect(
      (await request(first!.id, 'discard', { approval_token: first!.approval_token })).status
    ).toBe(200)
    const retry = batch('req-change')
    expect(await retry(change)).toBeNull()
    expect(await retry(change)).toBeNull()
    expect(sqlite.prepare('SELECT count(*) AS n FROM goal_drafts').get()).toEqual({ n: 1 })
    expect(goals()[0]).toMatchObject({ current_value: '3', status: 'active' })
    expect(await batch('req-separate')(change)).not.toBeNull()
  })
  it('原請求重送不能改成新增、換目標或改成標記達成', async () => {
    seed()
    sqlite.exec(
      "INSERT INTO user_goals(id,user_id,goal_type,title,target) VALUES ('c','alice','volume','其他','8')"
    )
    const change = { action: 'progress', goal_id: 'a', current_value: '6' } as const
    const first = await batch('req-strict')(change)
    const retry = batch('req-strict')
    expect(await retry(create)).toBeNull()
    expect(await retry({ ...change, goal_id: 'c' })).toBeNull()
    expect(await retry({ action: 'achieve', goal_id: 'a' })).toBeNull()
    const next = await retry({ ...change, current_value: '7' })
    expect(next?.id).toBe(first?.id)
    denied(await confirm(first!))
    expect((await confirm(next!)).success).toBe(true)
    const again = batch('req-strict')
    expect(await again(change)).toBeNull()
    expect(await again(change)).toBeNull()
    expect(goals()[0]).toMatchObject({ current_value: '7', status: 'active' })
    expect(sqlite.prepare('SELECT count(*) AS n FROM goal_drafts').get()).toEqual({ n: 1 })
  })
  it('混合批次換序時依變更類別與目標配對，各項只換票一次', async () => {
    seed()
    const send = batch('req-mixed')
    const change = { action: 'progress', goal_id: 'a', current_value: '6' } as const
    const a = await send(change)
    const b = await send(create)
    expect(a).not.toBeNull()
    expect(b).not.toBeNull()
    const retry = batch('req-mixed')
    expect((await retry({ ...create, title: '另一標題' }))?.id).toBe(b?.id)
    expect((await retry(change))?.id).toBe(a?.id)
    expect(await retry(change)).toBeNull()
    expect(sqlite.prepare('SELECT count(*) AS n FROM goal_drafts').get()).toEqual({ n: 2 })
  })

  it('難度的文字敘述與單一級數共用一張卡，確認時保留使用者手動編輯', async () => {
    const send = batch('req-grade')
    const plain = { ...create, target: '5.11b' }
    const card = await send({ ...plain, target: '完成 5.11b 難度路線' })
    expect(card?.payload).toEqual(plain)
    expect(await send(plain)).toBeNull()
    const retry = await batch('req-grade')(plain)
    expect(retry?.id).toBe(card?.id)
    expect(
      sqlite.prepare("SELECT json_extract(payload,'$.target') AS target FROM goal_drafts").all()
    ).toEqual([{ target: '5.11b' }])
    denied(await confirm(card!))
    expect(goals()).toEqual([])
    const edited = { ...plain, target: '完成 5.11c 難度路線' }
    expect((await confirm(retry!, edited)).status).toBe(200)
    expect(goals()).toMatchObject([{ target: edited.target }])
  })

  it('重送可從多張舊草稿辨認同一級數，遇到歧義不換票', async () => {
    const legacy = { ...create, title: '第一項', target: '完成 5.11b 難度路線' }
    const first = await createGoalDraft(db, 'alice', legacy, 'req-old:create:0')
    const second = await createGoalDraft(db, 'alice', create, 'req-old:create:1')
    const plain = { ...create, title: '換句話說', target: '5.11b' }
    const retry = await batch('req-old')(plain)
    expect(retry?.id).toBe(first.id)
    const third = await createGoalDraft(db, 'alice', legacy, 'req-old:create:2')
    expect(await batch('req-old')({ ...plain, title: '重新命名' })).toBeNull()
    expect(goals()).toEqual([])
    for (const card of [retry!, second, third]) expect((await confirm(card)).status).toBe(200)
  })

  it.each([
    [{ notes: '限龍洞' }, { notes: '限室內' }],
    [{ target_date: '2099-03-01' }, { target_date: '2099-04-02' }],
    [{ goal_type: 'grade' }, { goal_type: 'custom' }],
  ] as const)('舊稿轉成相同級數後，標題與其他條件矛盾時不覆蓋另一張卡 %j', async (left, right) => {
    const a = { ...create, title: '春季目標', target: '完成 5.11b 難度路線', ...left }
    const b = { ...create, title: '秋季目標', target: '5.11b', ...right }
    const first = await createGoalDraft(db, 'alice', a, 'req-seasons:create:0')
    const second = await createGoalDraft(db, 'alice', b, 'req-seasons:create:1')
    expect(
      (await request(first.id, 'discard', { approval_token: first.approval_token })).status
    ).toBe(200)
    const changes = () => sqlite.prepare('SELECT total_changes() AS writes').get()
    const before = changes()
    expect(await batch('req-seasons')({ ...a, title: b.title })).toBeNull()
    expect(changes()).toEqual(before)
    expect(goals()).toEqual([])
    expect((await confirm(second)).status).toBe(200)
    expect(goals()).toMatchObject([{ ...right, title: b.title, target: b.target }])
  })

  it('同一輪重複呼叫新增工具不會多出第二張相同卡片，另一則訊息仍可刻意重複', async () => {
    const send = batch('req-identical')
    const first = await send(create)
    expect(first).not.toBeNull()
    expect(await send(create)).toBeNull()
    expect((await batch('req-identical-new')(create))?.id).not.toBe(first?.id)
    expect(sqlite.prepare('SELECT count(*) AS n FROM goal_drafts').get()).toEqual({ n: 2 })
  })

  it.each([
    'pending',
    'confirmed',
    'discarded',
    'undone',
  ])('清理 %s 的草稿內容後，相同送出識別碼不能再次起草', async (state) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.now()
    vi.setSystemTime(start)
    const prefix = generateAIRequestId()
    expect(aiRequestIssuedAt(prefix)).toBe(start)
    const card = (await batch(prefix)(create))!
    expect(card.id).toBeTruthy()
    if (state === 'discarded') {
      expect(
        (await request(card.id, 'discard', { approval_token: card.approval_token })).status
      ).toBe(200)
    } else if (state !== 'pending') {
      const saved = await confirm(card)
      expect(saved.status).toBe(200)
      if (state === 'undone')
        expect((await request(card.id, 'undo', { undo_token: saved.data.undo_token })).status).toBe(
          200
        )
    }
    vi.setSystemTime(start + 86400000)
    const fresh = await batch(generateAIRequestId())(create)
    expect(fresh?.id).toBeTruthy()
    expect(sqlite.prepare('SELECT id FROM goal_drafts').all()).toEqual([{ id: fresh!.id }])
    expect(await batch(prefix)({ ...create, title: '過期後改名' })).toBeNull()
    await expect(createGoalDraft(db, 'alice', create, card.operation_id)).rejects.toMatchObject({
      status: 410,
    })
    expect(sqlite.prepare('SELECT id FROM goal_drafts').all()).toEqual([{ id: fresh!.id }])
    expect(goals()).toHaveLength(state === 'confirmed' ? 1 : 0)
  })
  it('容許快五分鐘的時鐘，建立後仍可在原期限內換票，但到期清理後不可重建', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.now()
    vi.setSystemTime(start + 300000)
    const id = generateAIRequestId()
    vi.setSystemTime(start)
    const first = (await batch(id)(create))!
    expect(Date.parse(first.expires_at)).toBe(start + 86400000)
    vi.setSystemTime(start + 86400000 - 1)
    expect((await batch(id)(create))?.id).toBe(first.id)
    vi.setSystemTime(start + 86400000)
    await createGoalDraft(db, 'bob', create)
    expect(await batch(id)(create)).toBeNull()
  })
  it('版本前綴不允許無效或超前過多的時間，保留既有識別碼相容性', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const now = Date.now()
    vi.setSystemTime(now + 300001)
    const future = generateAIRequestId()
    vi.setSystemTime(now)
    expect(await batch(future)(create)).toBeNull()
    expect(await batch('nc1_invalid')(create)).toBeNull()
    expect((await batch('client-old-id')(create))?.id).toBeTruthy()
    expect(sqlite.prepare('SELECT count(*) AS n FROM goal_drafts').get()).toEqual({ n: 1 })
  })
  it('模型重寫標題後保留同一筆、同步清單，已確認的操作再次改寫也不能新增', async () => {
    const first = await batch('req_12345')(create)
    const retry = await batch('req_12345')({ ...create, title: '今年想挑戰' })
    expect(retry?.id).toBe(first?.id)
    expect(retry?.expires_at).toBe(first?.expires_at)
    expect(sqlite.prepare('SELECT goal_title FROM goal_drafts').all()).toEqual([
      { goal_title: '今年想挑戰' },
    ])
    denied(await confirm(first!))
    expect((await confirm(retry!)).success).toBe(true)
    const repeated = batch('req_12345')
    expect(await repeated({ ...create, title: '再改標題' })).toBeNull()
    expect(await repeated({ ...create, title: '再次重試' })).toBeNull()
    expect(goals()).toHaveLength(1)
    expect((await batch('req_12346')(create))?.id).not.toBe(first?.id)
    expect((await batch('req_12345', 'bob')(create))?.id).not.toBe(first?.id)
  })
  it('重送批次順序互換與標題改寫仍能對應原草稿，不能把已放棄項目換成另一張', async () => {
    const send = batch('req-order')
    const other = { ...create, title: '夏季挑戰', target: '5.13a' }
    const a = await send(create)
    const b = await send(other)
    expect(a?.id).not.toBe(b?.id)
    expect((await request(a!.id, 'discard', { approval_token: a!.approval_token })).status).toBe(
      200
    )
    const repeat = batch('req-order')
    expect((await repeat({ ...other, title: '夏天攀岩' }))?.id).toBe(b?.id)
    expect(await repeat({ ...create, title: '冬天攀岩' })).toBeNull()
    expect(sqlite.prepare('SELECT count(*) AS n FROM goal_drafts').get()).toEqual({ n: 2 })
    expect(goals()).toEqual([])
  })

  it.each([
    [{ notes: '岩場甲' }, { notes: '岩場乙' }],
    [{ target_date: '2099-01-01' }, { target_date: '2099-02-01' }],
    [{ goal_type: 'grade' }, { goal_type: 'custom' }],
  ] as const)('同名同值倒序重送依其他欄位辨認，不能將已放棄的內容換到待確認卡 %j', async (left, right) => {
    const send = batch('req-similar')
    const a = { ...create, ...left }
    const b = { ...create, ...right }
    const first = await send(a)
    const second = await send(b)
    expect(second!.id).not.toBe(first!.id)
    expect(
      (await request(first!.id, 'discard', { approval_token: first!.approval_token })).status
    ).toBe(200)
    const retry = batch('req-similar')
    const renewed = await retry(b)
    const discarded = await retry(a)
    expect(discarded).toBeNull()
    expect(renewed?.id).toBe(second!.id)
    expect(await retry(b)).toBeNull()
    expect(goals()).toHaveLength(0)
    expect((await confirm(renewed!)).status).toBe(200)
    expect(goals()).toMatchObject([right])
  })
  it('同名同值的重送缺少辨識欄位時不換票，原卡仍可確認', async () => {
    const send = batch('req-no-match')
    const first = await send({ ...create, notes: '岩場甲' })
    const second = await send({ ...create, notes: '岩場乙' })
    expect(await batch('req-no-match')(create)).toBeNull()
    expect((await confirm(first!)).status).toBe(200)
    expect((await confirm(second!)).status).toBe(200)
  })
  it('重送同一項兩次不能占用另一個同值項目', async () => {
    const send = batch('req-used')
    const first = await send(create)
    const other = await send({ ...create, title: '另一個目標' })
    const retry = batch('req-used')
    expect((await retry(create))?.id).toBe(first!.id)
    expect(await retry(create)).toBeNull()
    expect((await confirm(other!)).status).toBe(200)
  })
  it('重送標題與數值分別屬於不同目標時拒絕換票', async () => {
    const send = batch('req-conflicting')
    const a = await send(create)
    const b = await send({ ...create, title: '別的目標', target: '5.13a' })
    expect(await batch('req-conflicting')({ ...create, target: '5.13a' })).toBeNull()
    expect((await confirm(a!)).status).toBe(200)
    expect((await confirm(b!)).status).toBe(200)
  })
  it('同批目標值相同時優先比對標題，無法辨認就保留兩張原卡', async () => {
    const send = batch('req-ambiguous')
    const first = await send(create)
    const other = { ...create, title: '另一座岩場' }
    const second = await send(other)
    expect(second?.id).not.toBe(first?.id)
    expect(await batch('req-ambiguous')({ ...create, title: '模糊改名' })).toBeNull()
    expect(sqlite.prepare('SELECT count(*) AS n FROM goal_drafts').get()).toEqual({ n: 2 })
    const retry = batch('req-ambiguous')
    expect((await retry(other))?.id).toBe(second?.id)
    expect((await retry(create))?.id).toBe(first?.id)
    expect(goals()).toEqual([])
  })
  it('兩個並行首送即使標題不同也只能建立一筆操作', async () => {
    const cards = await Promise.all([
      batch('req-race1')(create),
      batch('req-race1')({ ...create, title: '換句話說' }),
    ])
    expect(cards.some(Boolean)).toBe(true)
    expect(sqlite.prepare('SELECT count(*) AS n FROM goal_drafts').get()).toEqual({ n: 1 })
    expect(goals()).toEqual([])
  })
  it('舊版同一請求已有草稿時沿用舊操作鍵，前綴相似的請求不會混用', async () => {
    const first = await createGoalDraft(db, 'alice', create, 'req-abcd:create.1a2b3c4d:0')
    expect((await batch('req-abcdx')(create))?.id).not.toBe(first.id)
    expect((await batch('req-abcd')({ ...create, title: '改名' }))?.id).toBe(first.id)
  })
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

  it('台灣跨日後僅能取回原確認收據，不能再套用昨天到期的待確認目標', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2099-06-30T15:59:59.000Z'))
    const edited = { ...create, title: '當天確認', target_date: '2099-06-30' }
    const confirmed = await createGoalDraft(db, 'alice', create)
    const pending = await createGoalDraft(db, 'alice', edited)
    const first = await confirm(confirmed, edited)
    expect(first.status).toBe(200)
    const state = () => sqlite.prepare('SELECT * FROM goal_drafts ORDER BY id').all()
    const original = state()
    const saved = goals()
    expect(saved).toHaveLength(1)

    vi.setSystemTime(new Date('2099-06-30T16:00:01.000Z'))
    expect((await confirm(pending)).status).toBe(400)
    const retry = await confirm(confirmed, edited)
    expect(retry).toEqual(first)
    expect((await confirm(confirmed, edited, 'bob')).status).toBe(404)
    expect((await confirm(confirmed, { ...edited, title: '另一次修改' })).status).toBe(409)
    expect(state()).toEqual(original)
    expect(goals()).toEqual(saved)
    const undo = { undo_token: retry.data.undo_token }
    expect((await request(confirmed.id, 'undo', undo)).status).toBe(200)
    expect(goals()).toEqual([])
    expect((await confirm(confirmed, edited)).status).toBe(409)
  })

  it.each([
    'create',
    'progress',
    'achieve',
  ] as const)('確認 %s 回應遺失，重送相同內容能取回原結果與復原票證', async (action) => {
    seed()
    const before = goals()
    const proposal: GoalDraft =
      action === 'create'
        ? create
        : action === 'progress'
          ? { action, goal_id: 'a', current_value: '4' }
          : { action, goal_id: 'a' }
    const edited: GoalDraft =
      action === 'create'
        ? { ...create, notes: '使用者修改', target: '5.13a' }
        : action === 'progress'
          ? { action: 'progress', goal_id: 'a', current_value: '6' }
          : proposal
    const card = await createGoalDraft(db, 'alice', proposal, 'lost:0')
    const first = await confirm(card, edited)
    expect(first.status).toBe(200)
    const saved = goals()
    const draft = () => sqlite.prepare('SELECT * FROM goal_drafts WHERE id=?').get(card.id)
    const original = draft()
    expect(JSON.stringify(original)).not.toContain(first.data.undo_token)
    expect(JSON.stringify(original)).not.toContain(card.approval_token)
    expect(first.data.undo_token).not.toBe(card.approval_token)
    denied(await confirm(card, edited, 'bob'))
    denied(await confirm({ ...card, approval_token: 'invalid' }, edited))
    if (action !== 'achieve') expect((await confirm(card, proposal)).status).toBe(409)
    const retry = await confirm(card, edited)
    expect(retry.status).toBe(200)
    expect(retry.data).toEqual(first.data)
    expect(await confirm(card, edited)).toEqual(retry)
    expect(goals()).toEqual(saved)
    expect(draft()).toEqual(original)
    expect((await request(card.id, 'undo', { undo_token: retry.data.undo_token })).status).toBe(200)
    expect(goals()).toEqual(before)
    denied(await confirm(card, edited))
  })

  it.each([
    'edited',
    'deleted',
    'disabled',
    'expired',
    'undoExpired',
    'revoked',
    'legacy',
  ] as const)('狀態已變更或舊版票證 %s 不可藉重送取回復原權限', async (mode) => {
    const card = await createGoalDraft(db, 'alice', create)
    const first = await confirm(card)
    expect(first.status).toBe(200)
    const updates = {
      edited: "UPDATE user_goals SET title='手動修改'",
      deleted: 'DELETE FROM user_goals',
      disabled: "UPDATE users SET is_active=0 WHERE id='alice'",
      expired: "UPDATE goal_drafts SET expires_at='2000-01-01T00:00:00.000Z'",
      undoExpired: "UPDATE goal_drafts SET undo_expires_at='2000-01-01T00:00:00.000Z'",
      revoked: 'UPDATE goal_drafts SET undo_token_hash=NULL, snapshot=NULL',
      legacy: "UPDATE goal_drafts SET undo_token_hash='legacy'",
    }
    sqlite.exec(updates[mode])
    const before = goals()
    const retry = await confirm(card)
    denied(retry)
    expect(retry.data).toBeUndefined()
    expect(goals()).toEqual(before)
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
    expect(card.preview).toEqual({
      kind: payload.action,
      target_id: 'a',
      base_version: expect.stringMatching(/^[a-f0-9]{64}$/),
      constraints_note: 'active_unchanged',
      rows: [
        {
          ...(payload.action === 'progress'
            ? { key: 'current_value', from: '3', to: '6' }
            : { key: 'status', from: 'active', to: 'achieved' }),
          reason: payload.action,
          default: 'keep',
        },
      ],
    })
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
    expect(
      sqlite
        .prepare(
          'SELECT snapshot IS NULL AS cleared,undo_token_hash IS NULL AS revoked FROM goal_drafts WHERE id=?'
        )
        .get(card.id)
    ).toEqual({ cleared: 1, revoked: 1 })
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

  it.each([
    'progress',
    'achieve',
  ] as const)('並行寫入相同結果時，失敗的 %s 確認不能消耗草稿', async (action) => {
    seed()
    vi.useFakeTimers({ toFake: ['Date'] })
    const now = new Date().toISOString()
    const card = await createGoalDraft(
      db,
      'alice',
      action === 'achieve' ? { action, goal_id: 'a' } : { action, goal_id: 'a', current_value: '4' }
    )
    const batch = db.batch.bind(db)
    vi.spyOn(db, 'batch').mockImplementationOnce((statements) => {
      if (action === 'progress')
        sqlite
          .prepare("UPDATE user_goals SET current_value='4', updated_at=? WHERE id='a'")
          .run(now)
      else
        sqlite
          .prepare(
            "UPDATE user_goals SET status='achieved', achieved_at=?, updated_at=? WHERE id='a'"
          )
          .run(now, now)
      return batch(statements)
    })
    expect((await confirm(card)).status).toBe(409)
    expect(goals()[0].updated_at).toBe(now)
    expect(
      sqlite
        .prepare('SELECT status,confirmed_at,undo_token_hash,snapshot FROM goal_drafts WHERE id=?')
        .get(card.id)
    ).toEqual({ status: 'pending', confirmed_at: null, undo_token_hash: null, snapshot: null })
    expect(
      (await request(card.id, 'discard', { approval_token: card.approval_token })).status
    ).toBe(200)
  })

  it('目標已由其他操作恢復原值，復原衝突不得將本次操作標為成功', async () => {
    seed()
    const before = goals()[0]
    const card = await createGoalDraft(db, 'alice', {
      action: 'progress',
      goal_id: 'a',
      current_value: '4',
    })
    const result = await confirm(card)
    expect(result.success).toBe(true)
    sqlite
      .prepare("UPDATE user_goals SET current_value=?, updated_at=? WHERE id='a'")
      .run(before.current_value, before.updated_at)
    const row = () =>
      sqlite
        .prepare('SELECT status,undone_at,snapshot,undo_token_hash FROM goal_drafts WHERE id=?')
        .get(card.id)
    const original = row()
    expect((await request(card.id, 'undo', { undo_token: result.data.undo_token })).status).toBe(
      409
    )
    expect(goals()[0]).toEqual(before)
    expect(row()).toEqual(original)
  })

  it.each([
    'confirm',
    'discard',
    'undo',
  ] as const)('請求時間早於期限但資料庫執行時已過期，%s 不得生效', async (action) => {
    const card = await createGoalDraft(db, 'alice', create)
    const undo = action === 'undo' ? (await confirm(card)).data.undo_token : null
    const column = undo ? 'undo_expires_at' : 'expires_at'
    const expired = Date.now() - 60000
    sqlite
      .prepare(`UPDATE goal_drafts SET ${column}=? WHERE id=?`)
      .run(new Date(expired).toISOString(), card.id)
    const before = goals()
    const state = () =>
      sqlite
        .prepare('SELECT status,confirmed_at,discarded_at,undone_at FROM goal_drafts WHERE id=?')
        .get(card.id)
    const original = state()
    // 模擬請求進入時尚有一秒，交易執行時 SQLite 的時鐘已超過期限。
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(expired - 1000)
    const result =
      action === 'confirm'
        ? await confirm(card)
        : await request(
            card.id,
            action,
            undo ? { undo_token: undo } : { approval_token: card.approval_token }
          )
    expect([409, 410]).toContain(result.status)
    expect(goals()).toEqual(before)
    expect(state()).toEqual(original)
  })

  it('第一句寫入後才到期，確認與復原都要一併完成草稿狀態', async () => {
    seed()
    const card = await createGoalDraft(db, 'alice', {
      action: 'progress',
      goal_id: 'a',
      current_value: '4',
    })
    // 用 SQLite 觸發器在目標更新與草稿狀態更新之間推進資料庫時鐘。
    let clock = new Date().toISOString()
    sqlite.function('strftime', (_format, _time) => clock)
    sqlite.function('advance_clock', () => {
      clock = '9999-12-31T23:59:59.999Z'
      return 1
    })
    sqlite.exec(
      'CREATE TRIGGER expire_after_goal AFTER UPDATE ON user_goals BEGIN SELECT advance_clock(); END;'
    )
    const status = () =>
      sqlite.prepare('SELECT status FROM goal_drafts WHERE id=?').get(card.id)?.status
    const saved = await confirm(card)
    expect(saved.status).toBe(200)
    expect(status()).toBe('confirmed')
    expect(goals()[0].current_value).toBe('4')
    expect(clock).toContain('9999-')
    clock = new Date().toISOString()
    expect((await request(card.id, 'undo', { undo_token: saved.data.undo_token })).status).toBe(200)
    expect(clock).toContain('9999-')
    expect(status()).toBe('undone')
    expect(goals()[0].current_value).toBe('3')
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

  it('換票寫入時若已過期，保留原本的提案與票證', async () => {
    const card = await createGoalDraft(db, 'alice', create, 'expiry-retry')
    const expired = Date.now() - 60000
    sqlite
      .prepare('UPDATE goal_drafts SET expires_at=? WHERE id=?')
      .run(new Date(expired).toISOString(), card.id)
    const state = () => sqlite.prepare('SELECT * FROM goal_drafts WHERE id=?').get(card.id)
    const before = state()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(expired - 1000)
    await expect(
      createGoalDraft(db, 'alice', { ...create, title: '不可覆寫' }, 'expiry-retry')
    ).rejects.toMatchObject({ status: 409 })
    expect(state()).toEqual(before)
  })

  it('重送只能換票，不能延長原本的 24 小時期限', async () => {
    const op = 'req-deadline:0'
    const first = await createGoalDraft(db, 'alice', create, op)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.parse(first.expires_at) - 1000))
    const retry = await createGoalDraft(db, 'alice', create, op)
    expect(retry.expires_at).toEqual(first.expires_at)
    vi.setSystemTime(new Date(first.expires_at))
    await expect(createGoalDraft(db, 'alice', create, op)).rejects.toMatchObject({ status: 410 })
    denied(await confirm(retry))
    expect(goals()).toEqual([])
  })

  it('使用者修改目標後，舊操作重送不能改用新版本來覆寫進度', async () => {
    seed()
    const payload = { action: 'progress', goal_id: 'a', current_value: '6' } as const
    const op = 'req-progress:0'
    const first = await createGoalDraft(db, 'alice', payload, op)
    sqlite.exec("UPDATE user_goals SET current_value='8' WHERE id='a'")
    await expect(createGoalDraft(db, 'alice', payload, op)).rejects.toMatchObject({ status: 409 })
    denied(await confirm(first))
    expect(goals()[0].current_value).toBe('8')
    const next = await createGoalDraft(db, 'alice', payload, 'req-progress:1')
    expect(next.id).not.toBe(first.id)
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

describe('目標草稿撤權', () => {
  it('復原後保留防重送識別碼與期限，立即清除快照及復原票證雜湊', async () => {
    const card = await createGoalDraft(db, 'alice', create, 'cleared')
    const { data } = await confirm(card)
    const read = () =>
      sqlite
        .prepare(
          'SELECT operation_id,status,snapshot,undo_token_hash,undo_expires_at FROM goal_drafts WHERE id=?'
        )
        .get(card.id)
    const before = read()
    expect(before).toMatchObject({
      snapshot: expect.any(String),
      undo_token_hash: expect.any(String),
      undo_expires_at: expect.any(String),
    })
    const body = { undo_token: data.undo_token }
    expect((await request(card.id, 'undo', body)).success).toBe(true)
    const after = read()
    expect(after?.snapshot).toBeNull()
    expect(after?.undo_token_hash).toBeNull()
    expect(after).toMatchObject({
      operation_id: 'cleared',
      status: 'undone',
      undo_expires_at: before?.undo_expires_at,
    })
    expect((await request(card.id, 'undo', body)).status).toBe(404)
    await expect(createGoalDraft(db, 'alice', create, 'cleared')).rejects.toMatchObject({
      status: 409,
    })
    expect(goals()).toEqual([])
  })

  it('匿名持有合法票證仍不可放棄或復原', async () => {
    const card = await createGoalDraft(db, 'alice', create)
    expect(
      (await request(card.id, 'discard', { approval_token: card.approval_token }, '')).status
    ).toBe(401)
    const result = await confirm(card)
    expect(
      (await request(card.id, 'undo', { undo_token: result.data.undo_token }, '')).status
    ).toBe(401)
    expect(goals()).toHaveLength(1)
  })
  it('帳號失效時即使 JWT 仍有效也不能確認、放棄、重送、起草或復原', async () => {
    const pending = await createGoalDraft(db, 'alice', create, 'pending')
    const confirmed = await createGoalDraft(db, 'alice', create)
    const { data } = await confirm(confirmed)
    const before = goals()
    sqlite.exec("UPDATE users SET is_active=0 WHERE id='alice'")
    expect((await confirm(pending)).status).toBe(403)
    expect(
      (await request(pending.id, 'discard', { approval_token: pending.approval_token })).status
    ).toBe(403)
    expect((await request(confirmed.id, 'undo', { undo_token: data.undo_token })).status).toBe(403)
    await expect(createGoalDraft(db, 'alice', create, 'pending')).rejects.toMatchObject({
      status: 409,
    })
    await expect(createGoalDraft(db, 'alice', create)).rejects.toMatchObject({
      status: 404,
    })
    expect(goals()).toEqual(before)
    expect(sqlite.prepare('SELECT COUNT(*) n FROM goal_drafts').get()).toEqual({ n: 2 })
  })
  it.each([
    ['admin', 0],
    ['user', 1],
  ])('舊管理員 JWT 不可撤銷其他帳號的草稿，現行角色 %s 啟用 %i', async (role, active) => {
    sqlite.prepare('INSERT INTO users(id,role,is_active) VALUES(?,?,?)').run('former', role, active)
    const pending = await createGoalDraft(db, 'alice', create)
    const jwt = await new SignJWT({ sub: 'former', role: 'admin' })
      .setIssuer(issuer)
      .setProtectedHeader({ alg: 'HS256' })
      .sign(new TextEncoder().encode(secret))
    const res = await usersRoutes.request(
      '/admin/alice/status',
      {
        method: 'PUT',
        headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: false }),
      },
      { DB: db, JWT_SECRET: secret, JWT_ISSUER: issuer } as Env
    )
    expect(res.status).toBe(403)
    expect((await confirm(pending)).success).toBe(true)
  })
  it('管理員停用後重新啟用，原確認及復原票證永久失效，其他帳號不受影響', async () => {
    sqlite.exec("INSERT INTO users(id,role) VALUES('admin','admin')")
    const jwt = await new SignJWT({ sub: 'admin', role: 'admin' })
      .setIssuer(issuer)
      .setProtectedHeader({ alg: 'HS256' })
      .sign(new TextEncoder().encode(secret))
    const pending = await createGoalDraft(db, 'alice', create, 'pending')
    const other = await createGoalDraft(db, 'bob', create, 'pending')
    const confirmed = await createGoalDraft(db, 'alice', create)
    const { data } = await confirm(confirmed)
    // 舊版已復原的操作仍可能留有快照。
    const legacy = await createGoalDraft(db, 'alice', create, 'legacy')
    sqlite
      .prepare(
        "UPDATE goal_drafts SET status='undone',snapshot='{}',undo_token_hash='old' WHERE id=?"
      )
      .run(legacy.id)
    const before = goals()
    for (const is_active of [false, true]) {
      const res = await usersRoutes.request(
        '/admin/alice/status',
        {
          method: 'PUT',
          headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_active }),
        },
        { DB: db, JWT_SECRET: secret, JWT_ISSUER: issuer } as Env
      )
      expect(res.status).toBe(200)
      expect(sqlite.prepare("SELECT is_active FROM users WHERE id='alice'").get()).toEqual({
        is_active: Number(is_active),
      })
    }
    expect(
      sqlite
        .prepare('SELECT status,snapshot,undo_token_hash FROM goal_drafts WHERE id=?')
        .get(legacy.id)
    ).toEqual({ status: 'undone', snapshot: null, undo_token_hash: null })
    denied(await confirm(pending))
    denied(await request(confirmed.id, 'undo', { undo_token: data.undo_token }))
    await expect(createGoalDraft(db, 'alice', create, 'pending')).rejects.toMatchObject({
      status: 409,
    })
    expect(goals()).toEqual(before)
    expect((await confirm(other, create, 'bob')).success).toBe(true)
    expect((await confirm(await createGoalDraft(db, 'alice', create, 'fresh'))).success).toBe(true)
  })
})

describe('目標頁找回已交付草稿', () => {
  beforeEach(() => {
    sqlite.exec(
      readFileSync(
        new URL('../../../migrations/0095_goal_draft_recovery.sql', import.meta.url),
        'utf8'
      )
    )
    sqlite.exec(
      readFileSync(
        new URL('../../../migrations/0102_goal_draft_query_log.sql', import.meta.url),
        'utf8'
      )
    )
  })
  async function list(user = 'alice', expected = user) {
    const jwt = await new SignJWT({ sub: user })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(issuer)
      .sign(new TextEncoder().encode(secret))
    const res = await goalsRoutes.request(
      '/drafts?expected_user_id=' + expected,
      { headers: { Authorization: user ? 'Bearer ' + jwt : '' } },
      { DB: db, JWT_SECRET: secret, JWT_ISSUER: issuer } as Env
    )
    expect(res.headers.get('cache-control')).toContain('no-store')
    return { status: res.status, ...(await res.json()) }
  }
  async function issue(payload: GoalDraft = create) {
    const card = await createGoalDraft(db, 'alice', payload, 'resume-op')
    await enableGoalDraftRecovery(db, 'alice', card)
    const { data } = await list()
    expect(data).toHaveLength(1)
    return { card, body: { expected_user_id: 'alice', recovery_id: data[0].recovery_id } }
  }
  describe('原查詢的目標草稿歸因', () => {
    beforeEach(() => {
      sqlite.exec(
        'CREATE TABLE ai_query_logs(id TEXT PRIMARY KEY,user_id TEXT,pipeline_trace TEXT)'
      )
    })
    function addLog(id: string, ids: string[], owner = 'alice', delivery = 'queued') {
      const drafts = ids.map((draft_id) => ({ module: 'goals', draft_id, delivery }))
      sqlite
        .prepare('INSERT INTO ai_query_logs VALUES(?,?,?)')
        .run(id, owner, JSON.stringify({ strategy: 'agent', drafts, turn_count: 2 }))
    }
    function trace(id = 'original') {
      const row = sqlite.prepare('SELECT pipeline_trace FROM ai_query_logs WHERE id=?').get(id)
      return JSON.parse(String(row?.pipeline_trace))
    }
    it('多卡續編、確認和捨棄各自保留，與未到期的卡片按交付順序合併', async () => {
      seed()
      const progress = { action: 'progress', goal_id: 'a', current_value: 'PRIVATE-1' } as const
      const first = await createGoalDraft(db, 'alice', progress)
      const second = await createGoalDraft(db, 'alice', { ...create, title: 'PRIVATE-title' })
      const pending = await createGoalDraft(db, 'alice', create)
      const cards = [first, second, pending]
      addLog(
        'original',
        cards.map((card) => card.id)
      )
      for (const card of cards) await enableGoalDraftRecovery(db, 'alice', card, 'original')
      const recovery = (await list()).data.find((entry: { id: string }) => entry.id === first.id)
      const resumed = await request(first.id, 'resume', {
        expected_user_id: 'alice',
        recovery_id: recovery.recovery_id,
      })
      const [confirmed, discarded] = await Promise.all([
        confirm(resumed.data, { ...progress, current_value: 'PRIVATE-2' }),
        request(second.id, 'discard', { approval_token: second.approval_token }),
      ])
      expect([confirmed.status, discarded.status]).toEqual([200, 200])
      const saved = trace()
      expect(saved.turn_count).toBe(2)
      expect(Object.keys(saved.draft_history).sort()).toEqual([first.id, second.id].sort())
      for (const value of [
        'PRIVATE',
        first.approval_token,
        resumed.data.approval_token,
        confirmed.data.undo_token,
        recovery.recovery_id,
        'snapshot',
        'payload',
        'goal_id',
      ])
        expect(JSON.stringify(saved)).not.toContain(value)
      const history = () =>
        goalDraftHistory(db, 'alice', saved.drafts, 'original', saved.draft_history)
      const before = await history()
      expect(before).toMatchObject([
        {
          draft_id: first.id,
          status: 'confirmed',
          edit_summary: { changed_fields: ['current_value'], editable_count: 1 },
        },
        { draft_id: second.id, status: 'discarded', edit_summary: null },
        { draft_id: pending.id, status: 'pending', edit_summary: null },
      ])
      sqlite.exec(
        "UPDATE goal_drafts SET expires_at='2000',undo_expires_at='2000' WHERE status!='pending'"
      )
      await cleanupExpiredGoalDrafts(db)
      expect(sqlite.prepare('SELECT id FROM goal_drafts').all()).toEqual([{ id: pending.id }])
      expect(await history()).toEqual(before)
    })
    it('模型重送換票時解除舊綁定，過時交付無法搶走新提案的歸因', async () => {
      const card = await createGoalDraft(db, 'alice', create, 'resend')
      for (const id of ['old', 'original']) addLog(id, [card.id])
      await enableGoalDraftRecovery(db, 'alice', card, 'old')
      const fresh = await createGoalDraft(db, 'alice', { ...create, target: '5.13a' }, 'resend')
      await enableGoalDraftRecovery(db, 'alice', card, 'old')
      expect(sqlite.prepare('SELECT recovery_id,query_log_id FROM goal_drafts').get()).toEqual({
        recovery_id: null,
        query_log_id: null,
      })
      await enableGoalDraftRecovery(db, 'alice', fresh, 'original')
      expect((await confirm(fresh)).status).toBe(200)
      expect(trace('old').draft_history).toBeUndefined()
      expect(await goalDraftHistory(db, 'alice', trace('old').drafts, 'old')).toEqual([])
      expect(trace().draft_history[card.id]).toMatchObject({
        status: 'confirmed',
        edit_summary: { changed_fields: [], editable_count: 5 },
      })
    })
    it.each([
      'owner',
      'id',
      'delivery',
      'missing',
      'write',
    ])('歸因不符或失敗（%s）不改寫日誌，也不影響操作', async (failure) => {
      const card = await createGoalDraft(db, 'alice', create)
      addLog(
        'original',
        [failure === 'id' ? 'f'.repeat(32) : card.id],
        failure === 'owner' ? 'bob' : 'alice',
        failure === 'delivery' ? 'blocked' : 'queued'
      )
      await enableGoalDraftRecovery(
        db,
        'alice',
        card,
        failure === 'missing' ? 'missing' : 'original'
      )
      if (failure === 'write')
        sqlite.exec(`CREATE TRIGGER deny_log BEFORE UPDATE ON ai_query_logs
        BEGIN SELECT RAISE(ABORT,'PRIVATE-error'); END;`)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const result = await confirm(card)
        expect(result.status).toBe(200)
        expect(
          (await request(card.id, 'undo', { undo_token: result.data.undo_token })).status
        ).toBe(200)
        expect(goals()).toEqual([])
        expect(trace().draft_history).toBeUndefined()
        expect(JSON.stringify(warn.mock.calls)).not.toContain('PRIVATE')
        if (failure === 'write') expect(warn).toHaveBeenCalledTimes(2)
      } finally {
        warn.mockRestore()
      }
    })
  })
  async function manualGoalRequest() {
    const token = await new SignJWT({ sub: 'alice' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(issuer)
      .sign(new TextEncoder().encode(secret))
    return (path: string, method = 'GET', payload: unknown = create) =>
      goalsRoutes.request(
        path,
        {
          method,
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: method === 'POST' ? JSON.stringify(payload) : undefined,
        },
        { DB: db, JWT_SECRET: secret, JWT_ISSUER: issuer } as Env
      )
  }
  describe('草稿與正式目標都要以目前年齡重驗', () => {
    const campus = { ...create, title: 'Campus Board 每週訓練' }
    function age(band: 'adult' | 'under_18' | 'unknown') {
      sqlite
        .prepare(`INSERT INTO climber_privacy_settings(id,user_id,age_band) VALUES('p','alice',?)
        ON CONFLICT(user_id) DO UPDATE SET age_band=excluded.age_band,revision=revision+1`)
        .run(band)
    }
    beforeEach(() => {
      const schema = readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8')
      const table = schema.match(
        /CREATE TABLE IF NOT EXISTS climber_privacy_settings \([^;]+;/
      )?.[0]
      if (!table) throw new Error('找不到 climber_privacy_settings 定義')
      sqlite.exec(table)
    })
    it('停權後舊 JWT 不能讀取、建立、達成或刪除本人正式目標', async () => {
      const call = await manualGoalRequest()
      seed()
      const before = goals()
      sqlite.exec("UPDATE users SET is_active=0 WHERE id='alice'")
      for (const [url, method] of [
        ['/', 'GET'],
        ['/progress', 'GET'],
        ['/', 'POST'],
        ['/a/achieve', 'POST'],
        ['/a', 'DELETE'],
      ]) {
        expect((await call(url, method)).status).toBe(403)
      }
      expect(goals()).toEqual(before)
      const service = new GoalService(db)
      expect(await service.getActiveGoals('alice', true)).toEqual([])
      expect(await service.achieveGoal('alice', 'a')).toBe(false)
      expect(await service.updateProgress('alice', 'a', '4')).toBeNull()
      expect(goals()).toEqual(before)
    })
    it('手動新增的限制與草稿一致，變更年齡後不顯示進度、不得更新或標為達成，但可刪除', async () => {
      const call = await manualGoalRequest()
      const input = { ...campus, goal_type: 'custom' }
      expect((await call('/', 'POST', input)).status).toBe(409)
      expect(goals()).toEqual([])
      age('adult')
      const res = await call('/', 'POST', input)
      expect(res.status).toBe(201)
      const { data } = await res.json()
      expect((await (await call('/progress')).json()).data.activeGoals).toHaveLength(1)
      age('unknown')
      expect((await (await call('/progress')).json()).data).toEqual({
        activeGoals: [],
        recentlyAchieved: [],
        suggestions: [],
      })
      const before = goals()
      expect((await call('/' + data.id + '/achieve', 'POST')).status).toBe(404)
      expect(await new GoalService(db).updateProgress('alice', data.id, '4')).toBeNull()
      expect(goals()).toEqual(before)
      expect((await call('/' + data.id, 'DELETE')).status).toBe(200)
      expect(goals()).toEqual([])
    })
    it('手動建立目標時拒絕錯誤型別、空白與無效日期，不污染整份正式清單', async () => {
      const call = await manualGoalRequest()
      for (const input of [
        null,
        { ...create, target: {} },
        { ...create, title: '  ' },
        { ...create, target_date: '2030-02-30' },
      ]) {
        expect((await call('/', 'POST', input)).status).toBe(400)
      }
      expect(goals()).toEqual([])
    })
    it.each([
      'progress',
      'achieve',
    ] as const)('不能用復原 %s 寫回不再適用的訓練', async (action) => {
      age('adult')
      const { data } = await confirm(await createGoalDraft(db, 'alice', campus))
      const goal_id = data.goal_id
      const edit = await createGoalDraft(
        db,
        'alice',
        action === 'progress' ? { action, goal_id, current_value: '3' } : { action, goal_id }
      )
      const updated = await confirm(edit)
      expect(updated.status).toBe(200)
      const after = goals()
      age('under_18')
      const call = await manualGoalRequest()
      expect((await (await call('/progress')).json()).data).toEqual({
        activeGoals: [],
        recentlyAchieved: [],
        suggestions: [],
      })
      denied(await request(edit.id, 'undo', { undo_token: updated.data.undo_token }))
      expect(goals()).toEqual(after)
    })
    it('一般目標也不可把目前進度手動編成受限制訓練', async () => {
      seed()
      const service = new GoalService(db)
      const before = goals()
      expect(await service.updateProgress('alice', 'a', 'Campus Board 每週兩次')).toBeNull()
      expect(goals()).toEqual(before)
      expect(await service.updateProgress('alice', 'a', '4')).toMatchObject({
        id: 'a',
        current_value: '4',
      })
    })
    it.each([
      'under_18',
      'unknown',
    ] as const)('成年後改為 %s，不得顯示、續編或確認原提案', async (band) => {
      age('adult')
      const { card, body } = await issue(campus)
      age(band)
      expect((await list()).data).toEqual([])
      denied(await request(card.id, 'resume', body))
      denied(await confirm(card))
      denied(await confirm(card, create))
      expect(goals()).toEqual([])
      expect(
        (await request(card.id, 'discard', { approval_token: card.approval_token })).success
      ).toBe(true)
    })
    it('沒有成年資料時，不能起草受限提案或將合法提案改成受限訓練', async () => {
      await expect(createGoalDraft(db, 'alice', campus)).rejects.toMatchObject({ status: 409 })
      const { card } = await issue()
      denied(await confirm(card, { ...create, notes: 'campus-board' }))
      expect(goals()).toEqual([])
      expect((await confirm(card)).success).toBe(true)
    })
    it('完成驗證到批次真正寫入之間年齡改變也不可套用', async () => {
      age('adult')
      const { card } = await issue(campus)
      const batch = db.batch.bind(db)
      vi.spyOn(db, 'batch').mockImplementationOnce((statements) => {
        age('under_18')
        return batch(statements)
      })
      denied(await confirm(card))
      expect(goals()).toEqual([])
      expect(sqlite.prepare('SELECT status FROM goal_drafts').get()?.status).toBe('pending')
    })
    it.each([
      'achieve',
      'progress',
    ] as const)('舊正式訓練與 %s 草稿不再顯示或套用，保留本人一般目標', async (action) => {
      age('adult')
      const original = await createGoalDraft(db, 'alice', campus)
      const created = await confirm(original)
      const goal_id = created.data.goal_id
      const { card, body } = await issue(
        action === 'achieve' ? { action, goal_id } : { action, goal_id, current_value: '3' }
      )
      const other = await confirm(await createGoalDraft(db, 'alice', create))
      age('under_18')
      expect((await list()).data).toEqual([])
      denied(await request(card.id, 'resume', body))
      denied(await confirm(card))
      const service = new GoalService(db)
      expect((await service.getActiveGoals('alice', true)).map((g) => g.id)).toEqual([
        other.data.goal_id,
      ])
      expect(goals()).toHaveLength(2)
      expect(
        (await request(original.id, 'undo', { undo_token: created.data.undo_token })).success
      ).toBe(true)
      expect(goals()).toHaveLength(1)
    })
  })
  it.each([
    'enable',
    'list',
    'resume',
  ])('資料庫執行 %s 時已到期，不開放續編、不換票', async (action) => {
    const { card, body } = await issue()
    if (action === 'enable')
      sqlite.prepare('UPDATE goal_drafts SET recovery_id=NULL WHERE id=?').run(card.id)
    const expired = Date.now() - 60000
    sqlite
      .prepare('UPDATE goal_drafts SET expires_at=? WHERE id=?')
      .run(new Date(expired).toISOString(), card.id)
    const state = () => sqlite.prepare('SELECT * FROM goal_drafts WHERE id=?').get(card.id)
    const before = state()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(expired - 1000)
    if (action === 'enable') await enableGoalDraftRecovery(db, 'alice', card)
    if (action === 'list') expect((await list()).data).toEqual([])
    if (action === 'resume') expect((await request(card.id, 'resume', body)).status).toBe(409)
    expect(state()).toEqual(before)
    expect(goals()).toEqual([])
  })
  it('目標日期跨過台灣午夜後不再可續編，即使原票證期限尚未到', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2099-12-20T15:59:00Z'))
    const { card, body } = await issue({ ...create, target_date: '2099-12-20' })
    vi.setSystemTime(new Date('2099-12-20T16:01:00Z'))
    expect((await list()).data).toEqual([])
    expect((await request(card.id, 'resume', body)).status).toBe(409)
  })
  it('目標頁僅讀取本人正式目標，跨帳號請求不能建立或修改', async () => {
    const call = await manualGoalRequest()
    seed()
    await issue()
    for (const [path, method] of [
      ['/', 'GET'],
      ['/', 'POST'],
      ['/a/achieve', 'POST'],
      ['/a', 'DELETE'],
    ]) {
      expect((await call(path + '?expected_user_id=bob', method)).status).toBe(403)
    }
    expect(
      (await (await call('/?expected_user_id=alice')).json()).data.map((g: { id: string }) => g.id)
    ).toEqual(['a'])
    expect((await call('/a/achieve?expected_user_id=alice', 'POST')).status).toBe(200)
    expect((await (await call('/')).json()).data).toEqual([])
    expect((await (await call('/?include_achieved=true')).json()).data).toMatchObject([
      { id: 'a', status: 'achieved' },
    ])
  })
  it('清單唯讀且無票證或提案，續編保留期限、重發票證、確認及復原', async () => {
    const { card, body } = await issue()
    const summary = await list()
    expect(summary.data).toEqual([
      {
        id: card.id,
        action: 'create',
        goal_title: create.title,
        expires_at: card.expires_at,
        recovery_id: body.recovery_id,
      },
    ])
    expect(JSON.stringify(summary)).not.toContain(card.approval_token)
    expect(await list()).toEqual(summary)
    const results = await Promise.all([
      request(card.id, 'resume', body),
      request(card.id, 'resume', body),
    ])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    const resumed = goalDraftCardSchema.parse(results.find((r) => r.status === 200).data)
    expect(resumed).toEqual({ ...card, approval_token: expect.any(String) })
    expect(resumed.approval_token).not.toBe(card.approval_token)
    expect((await confirm(card)).status).toBe(404)
    expect(goals()).toEqual([])
    const applied = await confirm(resumed, { ...create, target: '5.11c' })
    expect(applied.status).toBe(200)
    expect(goals()).toMatchObject([{ target: '5.11c' }])
    expect((await list()).data).toEqual([])
    expect((await request(card.id, 'undo', { undo_token: applied.data.undo_token })).status).toBe(
      200
    )
    expect(goals()).toEqual([])
    expect((await list()).data).toEqual([])
  })
  it('僅可找回本人仍有效的版本，拒絕跨帳號、停權與過期', async () => {
    const { card, body } = await issue()
    expect((await list('')).status).toBe(401)
    expect((await list('bob')).data).toEqual([])
    expect((await list('bob', 'alice')).status).toBe(403)
    expect((await request(card.id, 'resume', body, 'bob')).status).toBe(403)
    expect(
      (await request(card.id, 'resume', { ...body, expected_user_id: 'bob' }, 'bob')).status
    ).toBe(404)
    sqlite.exec("UPDATE users SET is_active=0 WHERE id='alice'")
    const stopped = await list()
    expect(stopped.status).toBe(403)
    expect(stopped.data).toBeUndefined()
    expect((await request(card.id, 'resume', body)).status).toBe(403)
    sqlite.exec(
      "UPDATE users SET is_active=1 WHERE id='alice'; UPDATE goal_drafts SET expires_at='2001-01-01T00:00:00.000Z'"
    )
    expect((await list()).data).toEqual([])
    expect((await request(card.id, 'resume', body)).status).toBe(410)
  })
  it.each([
    null,
    { action: 'progress', goal_id: 'a', current_value: '6' },
    { action: 'achieve', goal_id: 'a' },
  ] as const)('安全攔截清空新增提案後，重送拒絕配對且不影響同批其他卡片（%j）', async (change) => {
    seed()
    const prefix = 'req-blocked'
    const blocked = await createGoalDraft(db, 'alice', create, prefix + ':create:0')
    const sibling = change
      ? await createGoalDraft(
          db,
          'alice',
          { ...create, title: '同難度的另一項目標' },
          prefix + ':create:1'
        )
      : null
    const independent = change
      ? await createGoalDraft(db, 'alice', change, prefix + ':' + change.action + '.a:0')
      : null
    await discardGoalDraft(db, 'alice', blocked.id, blocked.approval_token, 'safety')
    const writes = () => sqlite.prepare('SELECT total_changes() AS n').get()
    const before = writes()
    const original = goals()
    expect(
      sqlite
        .prepare('SELECT status, payload, goal_title FROM goal_drafts WHERE id=?')
        .get(blocked.id)
    ).toEqual({ status: 'discarded', payload: '{}', goal_title: null })
    const cards: GoalDraftCard[] = []
    const ctx = {
      env: { DB: db },
      userId: 'alice',
      draftOperations: { prefix, seen: {} },
      onDraft: async (card: GoalDraftCard) => {
        cards.push(card)
      },
    } as ToolContext
    const result = await draftGoalChangeTool.execute(create, ctx)
    expect(result).toEqual({
      error: '無法對應原批次，請使用者核對待確認清單後另行提出變更，不要自動重試。',
    })
    expect(draftGoalChangeTool.formatResult(result).metadata).toEqual({ rejected: true })
    expect(cards).toEqual([])
    expect(writes()).toEqual(before)
    denied(await confirm(blocked))
    expect(goals()).toEqual(original)
    if (independent && sibling) {
      expect(await draftGoalChangeTool.execute(change, ctx)).toEqual({ drafted: true })
      expect(cards.map((card) => card.id)).toEqual([independent.id])
      expect((await confirm(sibling)).status).toBe(200)
    } else {
      ctx.draftOperations = { prefix: 'req-separate', seen: {} }
      expect(await draftGoalChangeTool.execute(create, ctx)).toEqual({ drafted: true })
      expect(cards[0].id).not.toBe(blocked.id)
    }
  })
  it('未交付、重送後遭攔截、捨棄的草稿不能找回，舊回應無法替重送版本開啟續編', async () => {
    const { card, body } = await issue()
    const replacement = await createGoalDraft(
      db,
      'alice',
      { ...create, title: '新提案' },
      'resume-op'
    )
    await enableGoalDraftRecovery(db, 'alice', card)
    expect((await list()).data).toEqual([])
    expect((await request(card.id, 'resume', body)).status).toBe(409)
    await enableGoalDraftRecovery(db, 'alice', replacement)
    expect((await request(card.id, 'resume', body)).status).toBe(409)
    const item = (await list()).data[0]
    const reply = await request(card.id, 'resume', { ...body, recovery_id: item.recovery_id })
    expect(reply.data.payload.title).toBe('新提案')
    expect(
      (await request(card.id, 'discard', { approval_token: reply.data.approval_token })).status
    ).toBe(200)
    expect((await list()).data).toEqual([])
    expect(goals()).toEqual([])
  })
  it.each([
    'progress',
    'achieve',
  ] as const)('續編 %s 保留差異預覽，正式資料變更後不得重新綁到新版本', async (action) => {
    seed()
    const { card, body } = await issue(
      action === 'progress'
        ? { action, goal_id: 'a', current_value: '7' }
        : { action, goal_id: 'a' }
    )
    const first = await request(card.id, 'resume', body)
    expect(first.data.preview).toEqual(card.preview)
    const latest = (await list()).data[0]
    sqlite.exec("UPDATE user_goals SET current_value='9' WHERE id='a'")
    expect((await list()).data).toEqual([])
    expect(
      (await request(card.id, 'resume', { ...body, recovery_id: latest.recovery_id })).status
    ).toBe(409)
    expect((await confirm(first.data)).status).toBe(409)
    expect(goals()[0].current_value).toBe('9')
    sqlite.exec("DELETE FROM user_goals WHERE id='a'")
    expect((await list()).data).toEqual([])
  })
})

describe('放棄與復原結果查詢', () => {
  async function outcome(id: string, user = 'alice', expected = user) {
    const jwt = await new SignJWT({ sub: user })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(issuer)
      .sign(new TextEncoder().encode(secret))
    const res = await goalsRoutes.request(
      '/drafts/' + id + '/outcome?expected_user_id=' + expected,
      { headers: { Authorization: user ? 'Bearer ' + jwt : '' } },
      { DB: db, JWT_SECRET: secret, JWT_ISSUER: issuer } as Env
    )
    expect(res.headers.get('cache-control')).toContain('no-store')
    return { status: res.status, ...(await res.json()) }
  }
  it.each([
    'discarded',
    'undone',
  ])('僅本人讀取 %s 結果，不換票、不續期、不再修改目標', async (status) => {
    const card = await createGoalDraft(db, 'alice', create, 'replay')
    expect((await outcome(card.id)).status).toBe(404)
    if (status === 'undone') {
      const { data } = await confirm(card)
      expect((await outcome(card.id)).status).toBe(404)
      expect((await request(card.id, 'undo', { undo_token: data.undo_token })).status).toBe(200)
    } else {
      expect(
        (await request(card.id, 'discard', { approval_token: card.approval_token })).status
      ).toBe(200)
    }
    const read = () => sqlite.prepare('SELECT * FROM goal_drafts WHERE id=?').get(card.id)
    const before = read()
    for (let i = 0; i < 2; i++)
      expect(await outcome(card.id)).toEqual({
        status: 200,
        success: true,
        data: { id: card.id, status },
      })
    expect(read()).toEqual(before)
    expect(goals()).toEqual([])
    expect((await outcome(card.id, 'bob')).status).toBe(404)
    expect((await outcome(card.id, 'alice', 'bob')).status).toBe(403)
    expect((await outcome(card.id, '')).status).toBe(401)
    sqlite.exec("UPDATE users SET is_active=0 WHERE id='alice'")
    expect((await outcome(card.id)).status).toBe(403)
    sqlite.exec(
      "UPDATE users SET is_active=1 WHERE id='alice';UPDATE goal_drafts SET expires_at='2001-01-01T00:00:00.000Z',undo_expires_at='2001-01-01T00:00:00.000Z'"
    )
    expect((await outcome(card.id)).status).toBe(404)
  })
})
