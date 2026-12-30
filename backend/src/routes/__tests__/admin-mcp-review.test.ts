import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Env } from '../../types'
import { adminAiMcpRoutes } from '../admin-ai-mcp'
import { localD1 } from './local-d1'

const secret = crypto.randomUUID()
let sql: DatabaseSync
const send = vi.fn(async () =>
  Response.json({ result: { content: [{ type: 'text', text: 'ok' }] } })
)

beforeEach(() => {
  vi.stubGlobal('fetch', send)
  sql = new DatabaseSync(':memory:')
  sql.exec(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'))
  sql.exec(`
    INSERT INTO users (id, username, email, role) VALUES ('admin', 'tester', 'tester@example.invalid', 'admin');
    INSERT INTO mcp_server(id, name, url) VALUES ('s1', 'catalog', 'https://example.invalid/mcp');
    INSERT INTO tool_snapshot (id, server_id, tool_name, qualified_key, description, input_schema, schema_hash, read_only_hint)
    VALUES ('a', 's1', 'lookup', 'catalog__lookup', 'lookup', '{"type":"object","properties":{}}', 'a001' ,1),
           ('b', 's1', 'legacy', 'catalog__legacy', 'legacy', '{}', 'b002',0);`)
})
afterEach(() => {
  send.mockClear()
  vi.unstubAllGlobals()
  sql.close()
})

async function call(path: string, data: unknown, role = 'admin', method?: string) {
  const token = await new SignJWT({ sub: 'admin', role })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('test')
    .sign(new TextEncoder().encode(secret))
  return adminAiMcpRoutes.request(
    path ? '/mcp/' + path : '/mcp',
    {
      method: method ?? (data === undefined ? 'GET' : path.endsWith('/test') ? 'POST' : 'PUT'),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    },
    { DB: localD1(sql), JWT_SECRET: secret, JWT_ISSUER: 'test' } as Env
  )
}

const approve = { approved: true, expected_revision: 0, expected_config_revision: 0 }
const review = (id = 'a', data: unknown = approve) => call('s1/tools/' + id + '/read-only', data)
const testCall = () => call('s1/tools/lookup/test', { arguments: {} })

it('核准只改動授權，僅允許已審查工具執行，撤銷後舊分頁無法重新啟用', async () => {
  expect((await testCall()).status).toBe(403)
  expect((await review('b')).status).toBe(409)
  const first = await review()
  expect(first.status).toBe(200)
  expect(first.headers.get('cache-control')).toContain('no-store')
  expect(await first.json()).toMatchObject({
    success: true,
    data: { id: 'a', read_only_revision: 1, read_only_approved_at: expect.any(String) },
  })
  expect(send).not.toHaveBeenCalled()
  expect((await testCall()).status).toBe(200)
  expect((await review('a', { approved: false, expected_revision: 1 })).status).toBe(200)
  expect((await review()).status).toBe(409)
  expect((await testCall()).status).toBe(403)
  expect(send).toHaveBeenCalledTimes(1)
  expect(
    sql.prepare("SELECT read_only_approved_at FROM tool_snapshot WHERE id='a'").get()
      ?.read_only_approved_at
  ).toBeNull()
})

it('拒絕錯誤伺服器、格式不符、越權與降權後的舊權杖', async () => {
  expect((await call('s2/tools/a/read-only', approve)).status).toBe(409)
  expect((await call('s1/tools/a/read-only', { ...approve, read_only_hint: 1 })).status).toBe(400)
  expect((await call('s1/tools/a/read-only', approve, 'user')).status).toBe(403)
  sql.exec("UPDATE users SET role='user' WHERE id='admin'")
  expect((await review()).status).toBe(403)
  expect(send).not.toHaveBeenCalled()
})

it.each([
  "UPDATE mcp_server SET url='https://new.invalid/mcp'",
  "UPDATE mcp_server SET tenant_id='other'",
  "UPDATE mcp_server SET secret_ref='OTHER'",
  'UPDATE mcp_server SET enabled=0',
  "UPDATE tool_snapshot SET description='changed' WHERE id='a'",
  "UPDATE tool_snapshot SET input_schema='{} ' WHERE id='a'",
  "UPDATE tool_snapshot SET read_only_hint=0 WHERE id='a'",
  "UPDATE tool_snapshot SET removed_at=datetime('now') WHERE id='a'",
])('核准後設定改變應立即作廢 %s', async (change) => {
  expect((await review()).status).toBe(200)
  sql.exec("UPDATE tool_snapshot SET last_seen_at='2030-01-01' WHERE id='a'")
  expect(
    sql.prepare("SELECT read_only_approved_at FROM tool_snapshot WHERE id='a'").get()
      ?.read_only_approved_at
  ).toBeTruthy()
  sql.exec(change)
  sql.exec('UPDATE mcp_server SET enabled=1')
  expect(
    sql.prepare("SELECT read_only_approved_at FROM tool_snapshot WHERE id='a'").get()
      ?.read_only_approved_at
  ).toBeNull()
  expect((await testCall()).status).toBe(403)
  expect((await review()).status).toBe(409)
  expect(send).not.toHaveBeenCalled()
})

it('設定 API 僅接受專用憑證，支援更新 transport 及切換回無憑證', async () => {
  expect(
    (
      await call('s1', {
        expected_config_revision: 0,
        auth_type: 'api_key',
        secret_ref: 'OTHER_SETTING',
      })
    ).status
  ).toBe(400)
  expect(
    (await call('s1', { expected_config_revision: 0, url: 'http://example.invalid' })).status
  ).toBe(400)
  expect((await call('s1', { expected_config_revision: 0, auth_type: 'oauth' })).status).toBe(400)
  expect(
    (
      await call('s1', {
        expected_config_revision: 0,
        auth_type: 'api_key',
        secret_ref: 'MCP_TOKEN_CATALOG',
        transport: 'sse',
      })
    ).status
  ).toBe(200)
  expect(sql.prepare("SELECT transport,secret_ref FROM mcp_server WHERE id='s1'").get()).toEqual({
    transport: 'sse',
    secret_ref: 'MCP_TOKEN_CATALOG',
  })
  expect(
    (await call('s1', { expected_config_revision: 1, auth_type: 'none', secret_ref: null })).status
  ).toBe(200)
  expect(
    sql.prepare("SELECT secret_ref FROM mcp_server WHERE id='s1'").get()?.secret_ref
  ).toBeNull()
  expect(send).not.toHaveBeenCalled()
})

it('伺服器缺少專用憑證或輸入不支援，不核准、不執行', async () => {
  sql.exec(`UPDATE tool_snapshot SET input_schema='broken' WHERE id='a'`)
  expect((await review('a', { ...approve, expected_revision: 1 })).status).toBe(409)
  sql.exec(`UPDATE mcp_server SET auth_type='api_key',secret_ref='MCP_TOKEN_CATALOG';
    INSERT INTO tool_snapshot (id, server_id, tool_name, qualified_key, description, input_schema, schema_hash, read_only_hint)
    VALUES ('c', 's1', 'lookup', 'catalog__lookup', 'lookup', '{"type":"object","properties":{}}', 'c003',1);`)
  expect((await review('c')).status).toBe(409)
  expect((await testCall()).status).toBe(403)
  expect(send).not.toHaveBeenCalled()
})

it('工具清單反映連線與規格，管理員停權後不再提供連線資訊', async () => {
  const list = await call('s1/tools', undefined)
  expect(list.status).toBe(200)
  expect(await list.json()).toMatchObject({
    data: expect.arrayContaining([
      expect.objectContaining({ id: 'a', read_only_supported: true }),
      expect.objectContaining({ id: 'b', read_only_supported: false }),
    ]),
  })
  sql.exec("UPDATE users SET is_active=0 WHERE id='admin'")
  expect((await call('s1/tools', undefined)).status).toBe(403)
  expect(
    (await call('s1', { expected_config_revision: 0, url: 'https://changed.invalid' })).status
  ).toBe(403)
  expect(send).not.toHaveBeenCalled()
})

it('同名的有效快照有多份時拒絕核准與執行，允許撤銷', async () => {
  expect((await review()).status).toBe(200)
  sql.exec(`INSERT INTO tool_snapshot (id, server_id, tool_name, qualified_key, description, input_schema, schema_hash, read_only_hint)
    VALUES ('c', 's1', 'lookup', 'catalog__lookup', 'lookup', '{"type":"object","properties":{}}', 'c003',1)`)
  expect((await review('c')).status).toBe(409)
  expect((await testCall()).status).toBe(403)
  expect((await review('a', { approved: false, expected_revision: 1 })).status).toBe(200)
  expect(send).not.toHaveBeenCalled()
})

it('空白核准時間視為未核准，管理員測試同樣擋下多餘參數', async () => {
  sql.exec("UPDATE tool_snapshot SET read_only_approved_at=' ' WHERE id='a'")
  expect((await testCall()).status).toBe(403)
  sql.exec("UPDATE tool_snapshot SET read_only_approved_at=NULL WHERE id='a'")
  expect((await review()).status).toBe(200)
  expect((await call('s1/tools/lookup/test', { arguments: { extra: true } })).status).toBe(400)
  expect(send).not.toHaveBeenCalled()
})

it('舊分頁不能把對 A 的核准套給重掃後的 B，也不得覆寫或刪除新設定', async () => {
  const update = { expected_config_revision: 0, url: 'https://new.invalid' }
  expect((await call('s1', update)).status).toBe(200)
  sql.exec(`INSERT INTO tool_snapshot(id,server_id,tool_name,qualified_key,description,input_schema,schema_hash,read_only_hint)
    VALUES('c','s1','lookup','catalog__lookup','lookup','{}','c003',1)`)
  expect(
    (await call('s1/tools/c/read-only', { approved: true, expected_revision: 0 })).status
  ).toBe(400)
  expect((await review('c')).status).toBe(409)
  expect(
    (await call('s1', { ...update, url: 'https://example.invalid/mcp', description: '改名' }))
      .status
  ).toBe(409)
  expect((await call('s1', { ...update, enabled: 0 })).status).toBe(409)
  expect((await call('s1?expected_config_revision=0', undefined, 'admin', 'DELETE')).status).toBe(
    409
  )
  expect((await testCall()).status).toBe(403)
  sql.exec("UPDATE mcp_server SET health_status='healthy', last_health_check=datetime('now')")
  expect(sql.prepare('SELECT url,enabled,config_revision FROM mcp_server').get()).toEqual({
    url: 'https://new.invalid',
    enabled: 1,
    config_revision: 1,
  })
  expect((await review('c', { ...approve, expected_config_revision: 1 })).status).toBe(200)
  expect((await review('c', { approved: false, expected_revision: 1 })).status).toBe(200)
  expect((await call('s1?expected_config_revision=1', undefined, 'admin', 'DELETE')).status).toBe(
    200
  )
  expect(send).not.toHaveBeenCalled()
})

it('單純更改說明需要最新設定版本，保留既有工具核准', async () => {
  expect((await review()).status).toBe(200)
  expect((await call('s1', { description: '新說明' })).status).toBe(400)
  expect((await call('s1', { description: '新說明', expected_config_revision: 0 })).status).toBe(
    200
  )
  expect((await call('s1', { description: '舊說明', expected_config_revision: 0 })).status).toBe(
    409
  )
  expect((await testCall()).status).toBe(200)
  expect(send).toHaveBeenCalledTimes(1)
})

it.each(["role='user'", 'is_active=0'])('舊管理員憑證不能讀取或新增伺服器 %s', async (state) => {
  sql.exec('UPDATE users SET ' + state)
  const list = await call('', undefined)
  expect(list.status).toBe(403)
  expect(list.headers.get('cache-control')).toContain('no-store')
  const add = await call(
    '',
    { name: 'catalog-two', url: 'https://example.invalid' },
    'admin',
    'POST'
  )
  expect(add.status).toBe(403)
  expect(send).not.toHaveBeenCalled()
})
it('錯誤的連線與工具參數格式一律回傳錯誤信封，不把未識別欄位當成空參數呼叫', async () => {
  expect((await review()).status).toBe(200)
  for (const [path, body] of [
    ['', { name: 'my catalog', url: 'wrong' }],
    ['s1/tools/lookup/test', { arguments: [] }],
    ['s1/tools/lookup/test', { input: { query: 'text' } }],
  ] as const) {
    const result = await call(path, body, 'admin', 'POST')
    expect(result.status).toBe(400)
    expect(await result.json()).toMatchObject({
      success: false,
      error: 'Bad Request',
      message: expect.any(String),
    })
  }
  expect(send).not.toHaveBeenCalled()
})
