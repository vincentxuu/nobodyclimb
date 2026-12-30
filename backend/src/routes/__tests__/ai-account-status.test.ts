import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EmbeddingService } from '../../services/core/embedding'
import { RecommendationService } from '../../services/domain/recommendation'
import { QueryService } from '../../services/entry'
import { IndexingService } from '../../services/indexing'
import type { Env } from '../../types'
import { aiRoutes } from '../ai'
import { localD1 } from './local-d1'

let sql: DatabaseSync
let env: Env
beforeEach(() => {
  sql = new DatabaseSync(':memory:')
  sql.exec(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'))
  sql.exec(`INSERT INTO users(id,email,username,role) VALUES ('alice','alice@example.com','alice','user');
    INSERT INTO climber_ranks(id,name,display_name,daily_ai_limit,color) VALUES ('foothill','foothill','麓',2,'gray');
    INSERT INTO user_ranks(user_id) VALUES ('alice');
    INSERT INTO chat_sessions VALUES ('s','alice','私人對話',0,0);
    INSERT INTO chat_messages(id,session_id,role,content,created_at) VALUES ('m','s','user','我偏好開車',0);
    INSERT INTO user_ai_memory(id,user_id,memory_key,memory_type,content,updated_at,source_message_id)
      VALUES ('memo','alice','preferred_transport','preference','開車',datetime('now'),'m');`)
  env = {
    DB: localD1(sql),
    JWT_SECRET: crypto.randomUUID(),
    JWT_ISSUER: 'local',
    CACHE: { get: vi.fn().mockResolvedValue(null), put: vi.fn() },
    AI: { run: vi.fn() },
  } as unknown as Env
  vi.spyOn(QueryService.prototype, 'ask').mockResolvedValue({
    answer: '模擬回答',
    query_id: 'q',
    sources: [],
    suggested_questions: [],
  })
  vi.spyOn(RecommendationService.prototype, 'generate').mockResolvedValue(null)
  vi.spyOn(IndexingService.prototype, 'reindexAll').mockResolvedValue({
    indexed: 0,
    failed: 0,
    nextOffset: 0,
    hasMore: false,
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  sql.close()
})

async function issue(role: 'user' | 'admin') {
  return new SignJWT({ sub: 'alice', role })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('local')
    .sign(new TextEncoder().encode(env.JWT_SECRET))
}
function request(token: string, method: string, path: string, body?: unknown) {
  return aiRoutes.request(
    path,
    {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: token ? 'Bearer ' + token : '',
      },
      body: JSON.stringify(body),
    },
    env,
    { waitUntil: () => {}, passThroughOnException() {} } as ExecutionContext
  )
}

const privateRequests: [string, string, unknown?][] = [
  ['POST', '/ask', { query: '龍洞有哪些路線' }],
  ['POST', '/ask?stream=true', { query: '龍洞有哪些路線' }],
  ['GET', '/quota/me'],
  ['GET', '/sessions'],
  ['GET', '/sessions/s/messages'],
  ['POST', '/sessions/s/messages', { role: 'user', content: '私人內容' }],
  ['POST', '/sessions'],
  ['DELETE', '/sessions/s'],
  ['GET', '/recommendations'],
  ['POST', '/recommendations'],
  ['GET', '/memory'],
  ['GET', '/memory/memo/source?revision=1&expected_user_id=alice'],
  ['PUT', '/memory/memo', { content: '捷運', revision: 1, expected_user_id: 'alice' }],
  ['DELETE', '/memory/memo'],
  ['POST', '/index', {}],
]

it.each([
  ['停權', 'user', 'UPDATE users SET is_active=0'],
  ['刪除', 'user', 'DELETE FROM users'],
  ['管理員降權', 'admin', "UPDATE users SET role='user'"],
  ['管理員停權', 'admin', 'UPDATE users SET is_active=0'],
] as const)('%s 後舊 JWT 不可讀寫私人資料、扣額度或啟動服務', async (_label, role, change) => {
  sql.prepare('UPDATE users SET role=?').run(role)
  const token = await issue(role)
  sql.exec(change)
  const queries = vi.spyOn(env.DB, 'prepare')
  for (const [method, path, body] of privateRequests) {
    const response = await request(token, method, path, body)
    const content = await response.text()
    expect.soft(response.status, method + ' ' + path).toBe(403)
    expect.soft(response.headers.get('Cache-Control'), path).toContain('no-store')
    expect.soft(content, path).not.toMatch(/私人|開車|模擬回答|admin|alice/)
  }
  expect(queries.mock.calls.flat().join(' ')).not.toMatch(
    /user_ranks|chat_sessions|chat_messages|user_ai_memory|ai_query_logs|user_recommendations|agent_safety_events/
  )
  expect(env.CACHE.get).not.toHaveBeenCalled()
  expect(env.AI.run).not.toHaveBeenCalled()
  expect(QueryService.prototype.ask).not.toHaveBeenCalled()
  expect(RecommendationService.prototype.generate).not.toHaveBeenCalled()
  expect(IndexingService.prototype.reindexAll).not.toHaveBeenCalled()
})

it('只有 JWT 與現況都為管理員時才允許重建索引及豁免額度', async () => {
  const user = await issue('user')
  sql.exec("UPDATE users SET role='admin'")
  const admin = await issue('admin')
  expect((await request(user, 'POST', '/index', {})).status).toBe(403)
  expect(await (await request(user, 'GET', '/quota/me')).json()).toMatchObject({
    data: { tier: 'foothill' },
  })
  expect((await request(admin, 'POST', '/index', {})).status).toBe(200)
  expect(IndexingService.prototype.reindexAll).toHaveBeenCalledTimes(1)
  expect(await (await request(admin, 'GET', '/quota/me')).json()).toMatchObject({
    data: { tier: 'admin' },
  })
})

it('匿名請求仍能搜尋、回饋及健康檢查，不能讀取個人資料', async () => {
  vi.spyOn(EmbeddingService.prototype, 'embed').mockResolvedValue([1])
  vi.spyOn(QueryService.prototype, 'search').mockResolvedValue({ results: [], count: 0 })
  sql.exec("INSERT INTO ai_query_logs(id,query) VALUES ('q','岩場')")
  expect((await request('', 'GET', '/search?q=岩場')).status).toBe(200)
  expect((await request('', 'POST', '/feedback', { query_id: 'q', score: 5 })).status).toBe(200)
  expect((await request('', 'GET', '/health')).status).toBe(200)
  expect((await request('', 'GET', '/memory')).status).toBe(401)
})

const ownerRequests: [string, string, unknown?][] = [
  ['GET', '/quota/me'],
  ['GET', '/sessions'],
  ['GET', '/sessions/s/messages'],
  ['POST', '/sessions/s/messages', { role: 'user', content: '換帳號前的私人內容' }],
  ['POST', '/sessions'],
  ['DELETE', '/sessions/s'],
  ['GET', '/memory'],
]

it.each(
  ownerRequests
)('%s %s 在 JWT 已切換時拒絕舊畫面請求，保留同帳號操作', async (method, path, body) => {
  const token = await issue('user')
  const queries = vi.spyOn(env.DB, 'prepare')
  for (const owner of ['bob', '', 'alice&expected_user_id=bob', 'bob&expected_user_id=alice']) {
    const result = await request(token, method, path + '?expected_user_id=' + owner, body)
    expect(result.status).toBe(403)
    expect(result.headers.get('Cache-Control')).toContain('no-store')
    expect(await result.json()).toMatchObject({ success: false, error: 'Account Changed' })
  }
  expect(queries.mock.calls.flat().join(' ')).not.toMatch(
    /user_ranks|chat_sessions|chat_messages|user_ai_memory/
  )
  const same = await request(token, method, path + '?expected_user_id=alice', body)
  expect(same.status).toBe(200)
  expect(await same.json()).toMatchObject({ success: true })
})

it.each([
  'GET',
  'POST',
])('%s /recommendations 不取另一帳號的推薦，不扣額度、不送交模型', async (method) => {
  const token = await issue('user')
  const queries = vi.spyOn(env.DB, 'prepare')
  const result = await request(token, method, '/recommendations?expected_user_id=bob')
  expect(result.status).toBe(403)
  expect(result.headers.get('Cache-Control')).toContain('no-store')
  expect(await result.json()).toMatchObject({ success: false, error: 'Account Changed' })
  expect(queries.mock.calls.flat().join(' ')).not.toMatch(/user_ranks|user_recommendations/)
  expect(RecommendationService.prototype.generate).not.toHaveBeenCalled()
})

function olderRecommendation() {
  // 模擬同一帳號另一個請求稍後完成。以 created_at 排序會把它誤當作本次結果。
  sql.exec(`INSERT INTO user_recommendations (id,user_id,triggered_by,status,recommendation,created_at)
    VALUES ('other','alice','manual','success','{"answer":"另一份推薦","sources":[],"context_ascents":[],"query":"推薦"}','2099-01-01')`)
}

it.each([
  'user',
  'admin',
] as const)('推薦清單讀取途中停權或降權，%s 無法取得原本私密內容', async (role) => {
  olderRecommendation()
  if (role === 'admin') sql.exec("UPDATE users SET role='admin' WHERE id='alice'")
  const { DB } = env
  const prepare = DB.prepare.bind(DB)
  DB.prepare = (q: string) => {
    if (q.includes('FROM user_recommendations')) {
      DB.prepare = prepare
      sql.exec(
        role === 'admin'
          ? "UPDATE users SET role='user' WHERE id='alice'"
          : "UPDATE users SET is_active=0 WHERE id='alice'"
      )
    }
    return prepare(q)
  }
  const result = await request(await issue(role), 'GET', '/recommendations?expected_user_id=alice')
  expect(result.status).toBe(403)
  expect(await result.text()).not.toContain('另一份推薦')
})

function saveLegacyRecommendation(data: string) {
  sql
    .prepare(
      `INSERT INTO user_recommendations (id,user_id,triggered_by,status,recommendation,created_at)
       VALUES ('legacy','alice','ascent','success',?,'2000-01-01')`
    )
    .run(data)
}

it.each([
  'answer',
  'source',
  'corrupt',
] as const)('舊推薦 %s 仍需逐筆安全檢查，不影響同頁正常結果或改寫紀錄', async (kind) => {
  olderRecommendation()
  const raw =
    kind === 'corrupt'
      ? '{incomplete'
      : JSON.stringify({
          answer: kind === 'answer' ? '舊內容標記目標體重' : '歷史回答',
          query: '私人查詢標記',
          sources: [
            {
              id: 'r1',
              type: 'route',
              title: '私人來源標記',
              score: 1,
              excerpt: kind === 'source' ? '舊內容標記目標體重' : '原摘要',
            },
          ],
          context_ascents: [
            { route_id: 'r1', route_name: '私人攀登標記', grade: '5.9', crag_name: 'A' },
          ],
        })
  saveLegacyRecommendation(raw)
  const res = await request(await issue('user'), 'GET', '/recommendations?expected_user_id=alice')
  expect(res.status).toBe(200)
  const { data, total } = await res.json()
  expect(total).toBe(2)
  expect(data[0].recommendation.answer).toBe('另一份推薦')
  expect(data[1].recommendation).toEqual({
    answer: expect.any(String),
    query: '',
    sources: [],
    context_ascents: [],
  })
  expect(data[1].recommendation.answer.length).toBeGreaterThan(0)
  expect(JSON.stringify(data)).not.toMatch(/標記|incomplete|歷史回答/)
  expect(
    sql.prepare("SELECT recommendation FROM user_recommendations WHERE id='legacy'").get()
  ).toEqual({ recommendation: raw })
  expect(QueryService.prototype.ask).not.toHaveBeenCalled()
})

it('舊推薦在成年設定撤回後重新檢查，未提供年齡也不回傳受限制內容', async () => {
  const token = await issue('user')
  saveLegacyRecommendation(
    JSON.stringify({ answer: '測試校園板項目', query: '推薦', sources: [], context_ascents: [] })
  )
  const read = async () =>
    (await (await request(token, 'GET', '/recommendations')).json()).data[0].recommendation.answer
  expect(await read()).not.toContain('校園板')
  sql.exec(
    "INSERT INTO climber_privacy_settings(id,user_id,age_band) VALUES ('privacy','alice','adult')"
  )
  expect(await read()).toBe('測試校園板項目')
  sql.exec("UPDATE climber_privacy_settings SET age_band='under_18' WHERE user_id='alice'")
  expect(await read()).not.toContain('校園板')
})

it('手動推薦在回傳時依目前年齡檢查已生成的資料', async () => {
  sql.exec(
    "INSERT INTO climber_privacy_settings(id,user_id,age_band) VALUES ('privacy','alice','adult')"
  )
  vi.mocked(RecommendationService.prototype.generate).mockImplementationOnce(async () => {
    olderRecommendation()
    sql.exec("UPDATE climber_privacy_settings SET age_band='under_18' WHERE user_id='alice'")
    sql.exec(
      `UPDATE user_recommendations SET recommendation=json_set(recommendation, '$.answer','測試校園板項目') WHERE id='other'`
    )
    return 'other'
  })
  const res = await request(await issue('user'), 'POST', '/recommendations?expected_user_id=alice')
  expect(res.status).toBe(201)
  expect((await res.json()).data.recommendation.answer).not.toContain('校園板')
})

it('無難度的完攀紀錄仍可推薦，來源及先前正常紀錄不被誤擋', async () => {
  sql.exec(`INSERT INTO crags(id,name,slug) VALUES ('c','岩場','sample');
    INSERT INTO routes(id,crag_id,name) VALUES ('r','c','無分級路線');
    INSERT INTO user_route_ascents(id,user_id,route_id,ascent_type,ascent_date)
    VALUES ('a','alice','r','repeat',date('now'));`)
  const sources = [
    {
      id: 'r2',
      type: 'route' as const,
      title: '另一條路線',
      score: 1,
      excerpt: '路線摘要',
      url: '/crag/example',
    },
  ]
  vi.mocked(RecommendationService.prototype.generate).mockRestore()
  vi.mocked(QueryService.prototype.ask).mockResolvedValueOnce({
    answer: '路線推薦如下',
    query_id: 'q',
    sources,
    suggested_questions: [],
  })
  const token = await issue('user')
  const create = await request(token, 'POST', '/recommendations')
  expect(create.status).toBe(201)
  const { data } = await create.json()
  expect(data.recommendation).toMatchObject({
    answer: '路線推薦如下',
    sources,
    context_ascents: [{ route_name: '無分級路線', grade: '' }],
  })
  const list = await request(token, 'GET', '/recommendations?limit=invalid&offset=-1')
  expect(list.status).toBe(200)
  expect((await list.json()).data).toEqual([data])
})

it('推薦生成失敗時不可回傳先前的成功結果，回補本次額度', async () => {
  olderRecommendation()
  const token = await issue('user')
  const result = await request(token, 'POST', '/recommendations?expected_user_id=alice')
  expect(result.status).toBe(500)
  expect(await result.json()).toMatchObject({ success: false })
  expect(sql.prepare("SELECT daily_ai_used FROM user_ranks WHERE user_id='alice'").get()).toEqual({
    daily_ai_used: 0,
  })
})

it('手動推薦只回傳本次產生的資料，同帳號其他結果不能覆蓋', async () => {
  olderRecommendation()
  vi.mocked(RecommendationService.prototype.generate).mockRestore()
  const result = await request(
    await issue('user'),
    'POST',
    '/recommendations?expected_user_id=alice'
  )
  expect(result.status).toBe(201)
  const data = (await result.json()).data
  expect(data.id).not.toBe('other')
  expect(data.recommendation.answer).toBe('模擬回答')
  expect(
    sql.prepare("SELECT count(*) n FROM user_recommendations WHERE status='success'").get()
  ).toEqual({ n: 2 })
})

it.each(['manual', 'ascent'] as const)('私人推薦 %s 不保存被攔截的內容', async (source) => {
  vi.mocked(RecommendationService.prototype.generate).mockRestore()
  vi.mocked(QueryService.prototype.ask).mockResolvedValue({
    answer: '測試標記目標體重',
    query_id: 'example',
    sources: [],
    suggested_questions: [],
  })
  await new RecommendationService(env).generate('alice', source)
  expect(
    sql.prepare("SELECT * FROM user_recommendations WHERE status='success'").all()
  ).toHaveLength(0)
  expect(sql.prepare('SELECT rule_id FROM agent_safety_events').all()).toEqual([
    { rule_id: 'weight_guard' },
  ])
})

it('產生推薦途中停權時不保存也不回傳舊的建議', async () => {
  olderRecommendation()
  vi.mocked(RecommendationService.prototype.generate).mockRestore()
  vi.mocked(QueryService.prototype.ask).mockImplementationOnce(async () => {
    sql.exec("UPDATE users SET is_active=0 WHERE id='alice'")
    return { answer: '模擬回答', query_id: 'example', sources: [], suggested_questions: [] }
  })
  const result = await request(
    await issue('user'),
    'POST',
    '/recommendations?expected_user_id=alice'
  )
  expect(result.status).toBe(403)
  expect(sql.prepare('SELECT id FROM user_recommendations').all()).toEqual([{ id: 'other' }])
})
