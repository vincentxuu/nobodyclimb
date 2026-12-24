import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import app, { PreviewGolden } from '../../index'
import { generateAccessToken } from '../../middleware/auth'
import type { Env } from '../../types'

vi.mock('cloudflare:workers', () => ({
  WorkerEntrypoint: class {
    constructor(
      public ctx: ExecutionContext,
      public env: Env
    ) {}
  },
}))

const base = 'https://api-preview.nobodyclimb.cc/api/v1/ai/eval-trace'
const id = crypto.randomUUID()
let db: DatabaseSync
let env: Env
let token: string

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE users (id, role, is_active, last_active_at);
    INSERT INTO users VALUES ('eval', 'user', 1, NULL), ('other', 'user', 1, NULL);
    CREATE TABLE ai_query_logs (id, user_id, token_count, groundedness_score, auto_score, query_type, pipeline_trace);
  `)
  db.prepare("INSERT INTO ai_query_logs VALUES (?, ?, 140, 0.8, 3, 'simple', ?)").run(
    id,
    'eval',
    JSON.stringify({
      query_parsing: { tool: 'search_sql', prompt: 'private' },
      filter: { applied: { location: '龍洞', user_id: 'private' } },
      retrieval: { paths: ['private'], degraded: true, candidates_after_filter: 4 },
      cache: { type: 'kv', key: 'private' },
      user_profile: 'private',
    })
  )
  env = {
    JWT_SECRET: crypto.randomUUID(),
    JWT_ISSUER: 'test',
    PREVIEW_GOLDEN_ENABLED: 'true',
    PREVIEW_EVAL_USER_ID: 'eval',
    ACCESS_LOGS: { writeDataPoint: vi.fn() },
    DB: {
      prepare: (sql: string) => ({
        bind: (...values: string[]) => ({
          run: () => db.prepare(sql).run(...values),
          first: () => db.prepare(sql).get(...values),
        }),
      }),
    },
  } as unknown as Env
  token = await generateAccessToken(env, { sub: 'eval', role: 'user', email: 'eval@example.test' })
})
afterEach(() => db.close())

function request(url = base, method = 'GET') {
  return new Request(url, { method, headers: { authorization: 'Bearer ' + token } })
}
function send(url = base, method = 'GET') {
  return new PreviewGolden({} as ExecutionContext, env).fetch(request(url, method))
}

it('公開 HTTP 路由不提供私有驗證與日誌', async () => {
  for (const url of [base, base + '/' + id]) {
    const result = await app.fetch(request(url), env)
    expect(result.status).toBe(404)
  }
})

it('只接受指定的 Preview 來源、方法、設定與已驗證帳號', async () => {
  for (const method of ['HEAD', 'POST']) expect((await send(base, method)).status).toBe(404)
  expect((await send(base.replace('api-preview', 'api'))).status).toBe(404)
  expect((await send(base + '?x=y')).status).toBe(404)
  expect((await send(base + '/invalid')).status).toBe(400)
  expect((await send(base + '/invalid/path')).status).toBe(404)
  token = 'invalid'
  expect((await send()).status).toBe(401)
  for (const [sub, role] of [
    ['other', 'user'],
    ['eval', 'admin'],
    ['eval', 'moderator'],
  ]) {
    token = await generateAccessToken(env, { sub, role, email: 'test@example.test' })
    expect((await send()).status).toBe(403)
  }
  delete env.PREVIEW_GOLDEN_ENABLED
  expect((await send()).status).toBe(404)
  env.PREVIEW_GOLDEN_ENABLED = 'true'
  delete env.PREVIEW_EVAL_USER_ID
  expect((await send()).status).toBe(404)
})

it('只回傳本人評測摘要，日誌換到別人名下後不可讀取', async () => {
  expect(await (await send()).json()).toEqual({ success: true, data: { ready: true } })
  const result = await send(base + '/' + id)
  expect(result.headers.get('cache-control')).toBe('no-store')
  const body = await result.json()
  expect(body).toMatchObject({
    success: true,
    data: {
      token_count: 140,
      quality: { groundedness_score: 0.8, auto_score: 3, judge_expected: true },
      pipeline_trace: {
        query_parsing: { tool: 'search_sql' },
        filter: { applied: { location: '龍洞' } },
        retrieval: { paths_count: 1, degraded: true, candidates_after_filter: 4 },
        cache: { type: 'kv' },
      },
    },
  })
  expect(JSON.stringify(body)).not.toContain('private')
  db.exec("UPDATE ai_query_logs SET user_id='other'")
  expect((await send(base + '/' + id)).status).toBe(404)
})

it('已停用或已變更角色的帳號即使持有有效 JWT 仍拒絕', async () => {
  db.exec('UPDATE users SET is_active=0')
  expect((await send()).status).toBe(403)
  db.exec("UPDATE users SET is_active=1,role='admin'")
  expect((await send(base + '/' + id)).status).toBe(403)
})

it('保留向量篩選所用的運算子，不回傳其他欄位或同時存在的查詢參數', async () => {
  const applied = {
    grade_numeric: { $gte: 100, $lte: 103 },
    crag_id: { $in: ['longdong'] },
    route_type: { $eq: 'sport' },
    type: { $eq: 'route' },
  }
  db.prepare('UPDATE ai_query_logs SET pipeline_trace=?').run(
    JSON.stringify({
      query_parsing: { params: { crag_name: 'private' } },
      filter: {
        applied: {
          ...applied,
          grade_numeric: { ...applied.grade_numeric, raw: 'private' },
          user_id: 'private',
        },
      },
    })
  )
  const body = await (await send(base + '/' + id)).json()
  expect(body).toMatchObject({ data: { pipeline_trace: { filter: { applied } } } })
  expect(JSON.stringify(body)).not.toContain('private')
})

it('SQL 沒有 applied 時只保留查詢參數中與評測有關的欄位', async () => {
  const params = { crag_name: '龍洞', grade: '5.10', route_type: 'sport' }
  db.prepare('UPDATE ai_query_logs SET pipeline_trace=?').run(
    JSON.stringify({
      query_parsing: {
        tool: 'search_sql',
        params: { ...params, user_id: 'private', query: 'private' },
      },
    })
  )
  const body = await (await send(base + '/' + id)).json()
  expect(body).toMatchObject({ data: { pipeline_trace: { query_parsing: { params } } } })
  expect(JSON.stringify(body)).not.toContain('private')
  expect(JSON.stringify(body)).not.toContain('applied')
})

it.each([
  'sql',
  'general-knowledge',
  'clarification-needed',
])('免評路徑 %s 不將缺席分數記為 0', async (queryType) => {
  db.prepare('UPDATE ai_query_logs SET query_type=?,groundedness_score=NULL,auto_score=NULL').run(
    queryType
  )
  expect(await (await send(base + '/' + id)).json()).toMatchObject({
    data: { quality: { groundedness_score: null, auto_score: null, judge_expected: false } },
  })
})
