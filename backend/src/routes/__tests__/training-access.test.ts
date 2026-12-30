import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '../../types'
import { trainingRoutes } from '../training'
import { localD1 } from './local-d1'

const secret = crypto.randomUUID()
const plan = JSON.stringify({
  days: Array.from({ length: 3 }, () => ({
    title: '私人訓練',
    description: '描述',
    duration: 45,
    exercises: [{ name: '練習', notes: 'Campus Board' }],
  })),
})
const progress = { personality_type: 'PGB', week: 2, day: 1, completed: true, notes: '私人筆記' }
const generate = { personality_type: 'PGB', week_number: 2 }
const feedback = { plan_id: 'plan', rating: 'just_right', comment: '私人回饋' }
const suspend = "UPDATE users SET is_active = 0 WHERE id = 'alice'"
const younger = "UPDATE climber_privacy_settings SET age_band = 'under_18' WHERE user_id = 'alice'"
const run = vi.fn(async () => ({ response: plan }))
let sql: DatabaseSync
let db: D1Database

beforeEach(() => {
  sql = new DatabaseSync(':memory:')
  db = localD1(sql)
  sql.exec(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'))
  sql.exec(`
    INSERT INTO users(id, username, email) VALUES ('alice', 'alice', 'alice@example.invalid'), ('bob', 'bob', 'bob@example.invalid');
    INSERT INTO climber_privacy_settings(id, user_id, age_band) VALUES ('p', 'alice', 'adult');
  `)
  sql
    .prepare(
      "INSERT INTO ai_training_plans(id, user_id, personality_type, week_number, plan_content) VALUES ('plan', 'alice', 'PGB', 2, ?)"
    )
    .run(plan)
})

afterEach(() => {
  run.mockReset()
  sql.close()
})

async function call(path: string, body?: unknown, role: string | null = 'user', sub = 'alice') {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (role) {
    const token = await new SignJWT({ sub, role })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('test')
      .sign(new TextEncoder().encode(secret))
    headers.set('Authorization', 'Bearer ' + token)
  }
  const response = await trainingRoutes.request(
    path,
    { method: body ? 'POST' : 'GET', body: JSON.stringify(body), headers },
    { DB: db, JWT_SECRET: secret, JWT_ISSUER: 'test', AI: { run } } as unknown as Env
  )
  const json = await response.json()
  return { status: response.status, cache: response.headers.get('Cache-Control'), json }
}

function beforeQuery(match: string, change: string, skip = 0) {
  const prepare = db.prepare.bind(db)
  db.prepare = (query: string) => {
    if (query.includes(match)) {
      if (skip > 0) {
        skip -= 1
        return prepare(query)
      }
      db.prepare = prepare
      sql.exec(change)
    }
    return prepare(query)
  }
}

function expectDenied(response: Awaited<ReturnType<typeof call>>) {
  expect(response.status).toBe(403)
  expect(response.cache).toBe('private, no-store')
  expect(response.json).toMatchObject({ success: false, error: 'Forbidden' })
  expect(response.json).not.toHaveProperty('data')
}

describe('訓練計畫每次依目前帳號權限與年齡提供內容', () => {
  it('公開模板對停權、舊管理員權杖與無帳號者均僅提供訪客內容', async () => {
    const guest = await call('/plan/PGB', undefined, null)
    expect(guest.status).toBe(200)
    expect(guest.cache).toBe('private, no-store')
    expect(guest.json.ai_available).toBe(false)
    expect(JSON.stringify(guest.json)).not.toMatch(/校園板|campus/i)
    const owner = await call('/plan/PGB')
    expect(owner.json.ai_available).toBe(true)
    expect(JSON.stringify(owner.json)).toContain('校園板')
    expect(await call('/plan/PGB', undefined, 'admin')).toEqual(guest)
    sql.exec(suspend)
    expect(await call('/plan/PGB')).toEqual(guest)
    expect(await call('/plan/PGB', undefined, 'user', 'deleted')).toEqual(guest)
  })

  it.each([
    '停權',
    '管理員降權',
    '已刪除',
  ])('%s後舊 JWT 無法讀寫私人資料或觸發 AI', async (reason) => {
    if (reason === '停權') sql.exec(suspend)
    const role = reason === '管理員降權' ? 'admin' : 'user'
    const user = reason === '已刪除' ? 'deleted' : 'alice'
    for (const [path, body] of [
      ['/ai/plan'],
      ['/progress/me'],
      ['/progress', progress],
      ['/ai/feedback', feedback],
      ['/ai/generate', generate],
      ['/ai/generate', { ...generate, force: true }],
    ] as const) {
      expectDenied(await call(path, body, role, user))
    }
    expect(run).not.toHaveBeenCalled()
    expect(sql.prepare('SELECT 1 FROM training_progress').get()).toBeUndefined()
    expect(sql.prepare('SELECT 1 FROM ai_training_feedback').get()).toBeUndefined()
    expect(sql.prepare('SELECT plan_content FROM ai_training_plans').get()?.plan_content).toBe(plan)
  })

  it('本人可以讀寫，其他人看不到本人的計畫、回饋或進度，訪客仍須登入', async () => {
    expect(await call('/progress/me', undefined, null)).toMatchObject({
      status: 401,
      cache: 'private, no-store',
    })
    expect(await call('/progress', progress)).toMatchObject({
      status: 200,
      cache: 'private, no-store',
    })
    expect((await call('/progress', { ...progress, completed: false })).status).toBe(200)
    expect((await call('/progress/me?type=PGB')).json.data).toMatchObject([
      { completed: 0, notes: '私人筆記' },
    ])
    expect((await call('/ai/plan?personality_type=PGB&week_number=2')).json.data).toHaveLength(1)
    expect((await call('/ai/generate', generate)).json.data.source).toBe('cache')
    expect((await call('/ai/feedback', feedback)).status).toBe(200)
    expectDenied(await call('/ai/feedback', feedback, 'user', 'bob'))
    expect((await call('/progress/me', undefined, 'user', 'bob')).json.data).toEqual([])
    expect((await call('/ai/plan', undefined, 'user', 'bob')).json.data).toEqual([])
    expect((await call('/ai/generate', { ...generate, force: true })).json.data.source).toBe(
      'template'
    )
  })

  it.each([
    ['/progress', progress, 'INSERT INTO training_progress'],
    ['/ai/feedback', feedback, 'INSERT INTO ai_training_feedback'],
    ['/ai/generate', { ...generate, force: true }, 'INSERT INTO ai_training_plans'],
    ['/ai/generate', generate, 'SELECT * FROM ai_training_plans'],
    ['/ai/plan', undefined, 'SELECT * FROM ai_training_plans'],
    ['/progress/me', undefined, 'FROM training_progress'],
  ] as const)('通過登入後、%s 執行時遭停權，禁止回傳內容或寫入', async (path, body, match) => {
    beforeQuery(match, suspend)
    expectDenied(await call(path, body))
    expect(sql.prepare('SELECT 1 FROM training_progress').get()).toBeUndefined()
    expect(sql.prepare('SELECT 1 FROM ai_training_feedback').get()).toBeUndefined()
    expect(sql.prepare('SELECT plan_content FROM ai_training_plans').get()?.plan_content).toBe(plan)
  })

  it.each([
    '呼叫前停權',
    '呼叫前改為未成年',
    '生成中停權',
    '生成中管理員降權',
    '仍有權限',
  ])('%s時核對 AI 呼叫與寫回結果', async (status) => {
    sql.exec(`
      DELETE FROM ai_training_plans;
      UPDATE users SET role = 'admin' WHERE id = 'alice';
      INSERT INTO crags(id, name, slug) VALUES ('c', '測試', 'sample');
      INSERT INTO routes(id, crag_id, name) VALUES ('r', 'c', '測試');
      INSERT INTO user_route_ascents(id, user_id, route_id, ascent_type, ascent_date)
        SELECT value, 'alice', 'r', 'repeat', date('now') FROM json_each('[1,2,3,4,5]');
    `)
    if (status === '呼叫前停權')
      beforeQuery('SELECT difficulty_level FROM ai_training_plans', suspend)
    if (status === '呼叫前改為未成年')
      beforeQuery('SELECT difficulty_level FROM ai_training_plans', younger)
    run.mockImplementationOnce(async () => {
      if (status === '生成中停權') sql.exec(suspend)
      if (status === '生成中管理員降權')
        sql.exec("UPDATE users SET role = 'user' WHERE id = 'alice'")
      return { response: plan }
    })
    const result = await call('/ai/generate', generate, 'admin')
    expect(run).toHaveBeenCalledTimes(status === '呼叫前停權' ? 0 : 1)
    const stored = sql.prepare('SELECT source FROM ai_training_plans').get()
    if (status === '仍有權限') {
      expect(result.status).toBe(200)
      expect(result.json.data.source).toBe('ai')
      expect(stored?.source).toBe('ai')
    } else if (status === '呼叫前改為未成年') {
      expect(result.status).toBe(200)
      expect(stored?.source).toBe('template')
      expect(JSON.stringify([run.mock.calls, result.json])).not.toMatch(/校園板|campus/i)
    } else {
      expectDenied(result)
      expect(stored).toBeUndefined()
    }
  })

  it('送出回饋期間計畫歸屬改變，不能寫到其他人的計畫', async () => {
    beforeQuery('INSERT INTO ai_training_feedback', "UPDATE ai_training_plans SET user_id = 'bob'")
    expectDenied(await call('/ai/feedback', feedback))
    expect(sql.prepare('SELECT 1 FROM ai_training_feedback').get()).toBeUndefined()
  })

  it('成年設定在讀取快取期間變更，不得重播原內容', async () => {
    beforeQuery('SELECT * FROM ai_training_plans', younger)
    const result = await call('/ai/generate', generate)
    expect(result.status).toBe(200)
    expect(result.json.data.source).toBe('template')
    expect(JSON.stringify(result.json)).not.toMatch(/校園板|campus/i)
    expect((await call('/ai/plan')).json.data).toEqual([])
    expect((await call('/plan/PGB')).json.ai_available).toBe(false)
  })

  it.each(['/ai/plan', '/ai/generate'])('%s 最後核對帳號時也應採用最新年齡', async (path) => {
    beforeQuery('FROM users', younger, 1)
    const result = await call(path, path === '/ai/generate' ? generate : undefined)
    expect(result.status).toBe(200)
    expect(JSON.stringify(result.json)).not.toMatch(/校園板|campus/i)
  })

  it('模板寫入前撤回成年設定，不得儲存或回傳受限計畫', async () => {
    sql.exec('DELETE FROM ai_training_plans')
    beforeQuery('INSERT INTO ai_training_plans', younger)
    expectDenied(await call('/ai/generate', generate))
    expect(sql.prepare('SELECT 1 FROM ai_training_plans').get()).toBeUndefined()
  })
})

describe('AI 訓練計畫沿用助理的輸出防護', () => {
  const cases = [
    ['medical_claims_guard', '診斷'],
    ['weight_guard', '目標體重'],
    ['gear_safety_guard', '這條繩子還可以使用。'],
    ['rope_procedure_guard', '繩索救援步驟如下'],
  ] as const
  function fixture(content: string) {
    return plan.replaceAll('Campus Board', '合成檢查' + content)
  }
  function ascents() {
    sql.exec(`INSERT INTO crags(id,name,slug) VALUES('c','測試','sample');
      INSERT INTO routes(id,crag_id,name) VALUES('r','c','測試');
      INSERT INTO user_route_ascents(id,user_id,route_id,ascent_type,ascent_date)
        SELECT value,'alice','r','repeat',date('now') FROM json_each('[1,2,3,4,5]');`)
  }
  const events = () => sql.prepare('SELECT rule_id FROM agent_safety_events ORDER BY rowid').all()
  it('紀錄安全事件失敗仍阻止顯示或保存該段內容', async () => {
    ascents()
    sql.exec(
      "CREATE TRIGGER no_events BEFORE INSERT ON agent_safety_events BEGIN SELECT RAISE(ABORT, '合成檢查'); END;"
    )
    run.mockResolvedValueOnce({ response: fixture('目標體重') })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const response = await call('/ai/generate', { ...generate, force: true })
      expect(response.status).toBe(200)
      expect(response.json.data.source).toBe('template')
      expect(warn).toHaveBeenCalledTimes(1)
      expect(
        JSON.stringify([
          response,
          warn.mock.calls,
          sql.prepare('SELECT plan_content FROM ai_training_plans').all(),
        ])
      ).not.toContain('合成檢查')
    } finally {
      warn.mockRestore()
    }
  })
  it.each(cases)('%s 阻止寫入和顯示受限生成內容，改為安全模板', async (rule, marker) => {
    ascents()
    run.mockResolvedValueOnce({ response: fixture(marker) })
    const response = await call('/ai/generate', { ...generate, force: true })
    expect(response.status).toBe(200)
    expect(response.json.data.source).toBe('template')
    expect(run).toHaveBeenCalledTimes(1)
    expect(sql.prepare('SELECT source FROM ai_training_plans').all()).toEqual([
      { source: 'template' },
    ])
    expect(events()).toEqual([{ rule_id: rule }])
    expect(
      JSON.stringify([
        response,
        sql.prepare('SELECT * FROM ai_training_plans').all(),
        sql.prepare('SELECT * FROM agent_safety_events').all(),
      ])
    ).not.toContain('合成檢查')
  })
  it.each(
    cases
  )('%s 舊紀錄不可從快取、清單或可用性標記重播，也不覆寫原始資料', async (rule, marker) => {
    const escaped = '\\u' + marker.charCodeAt(0).toString(16)
    const stored = fixture(marker).replaceAll(marker, escaped + marker.slice(1))
    sql.prepare('UPDATE ai_training_plans SET plan_content=?').run(stored)
    const cached = await call('/ai/generate', generate)
    expect(cached.status).toBe(200)
    expect(cached.json.data.source).toBe('template')
    expect(JSON.stringify(cached.json)).not.toContain('成檢查')
    expect((await call('/ai/plan')).json.data).toEqual([])
    expect((await call('/plan/PGB')).json.ai_available).toBe(false)
    expect(run).not.toHaveBeenCalled()
    expect(sql.prepare('SELECT plan_content FROM ai_training_plans').get()?.plan_content).toBe(
      stored
    )
    expect(events()).toEqual([{ rule_id: rule }, { rule_id: rule }, { rule_id: rule }])
  })
  it('一般計畫可生成、回讀和標示可用，混合清單排除受限項目', async () => {
    ascents()
    run.mockResolvedValueOnce({ response: fixture('練習腳點') })
    const generated = await call('/ai/generate', { ...generate, force: true })
    expect(generated.json.data.source).toBe('ai')
    expect((await call('/ai/generate', generate)).json.data.source).toBe('cache')
    expect((await call('/plan/PGB')).json.ai_available).toBe(true)
    expect(events()).toEqual([])
    sql
      .prepare(`INSERT INTO ai_training_plans(id,user_id,personality_type,week_number,plan_content)
       VALUES('other','alice','PGB',3,?)`)
      .run(fixture('目標體重'))
    const visible = (await call('/ai/plan')).json.data
    expect(visible).toHaveLength(1)
    expect(visible[0].plan_content).toEqual(generated.json.data.plan)
    expect(events()).toEqual([{ rule_id: 'weight_guard' }])
  })
})
