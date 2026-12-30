import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { localD1 } from '../../../routes/__tests__/local-d1'
import { isReadOnlyInputSupported, isReadOnlyInputValid } from '../mcp/adapter'
import { isAllowedMCPServer, type MCPToolDefinition, WorkersMCPClient } from '../mcp/client'
import { computeSchemaHash, discoverAndSync, registerMCPTools } from '../mcp/registry'
import { ToolRegistry } from '../registry'
import type { ToolContext } from '../types'

const config = {
  name: 'catalog',
  url: 'https://fixture.invalid',
  transport: 'streamable_http',
  auth_type: 'none',
  secret_ref: null,
} as const
const key = 'catalog__lookup'
const context = { availableTools: [key] } as ToolContext
const lookup = {
  name: 'lookup',
  description: '外部描述範例',
  inputSchema: {
    type: 'object',
    properties: { query: { type: 'string', description: '外部參數說明', default: '外部預設值' } },
    required: ['query'],
    title: '外部標題',
  },
  annotations: { readOnlyHint: true },
}
const client = new WorkersMCPClient(config)
const stub = vi.fn(async () =>
  Response.json({ result: { content: [{ type: 'text', text: '資料範例' }] } })
)
let sql: DatabaseSync
let db: D1Database
beforeEach(() => {
  sql = new DatabaseSync(':memory:')
  sql.exec(readFileSync(new URL('../../../db/schema.sql', import.meta.url), 'utf8'))
  sql.exec("INSERT INTO mcp_server(id,name,url) VALUES('s','catalog','https://fixture.invalid')")
  db = localD1(sql)
  vi.stubGlobal('fetch', stub)
})
afterEach(() => {
  sql.close()
  stub.mockClear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function sync(...tools: MCPToolDefinition[]) {
  vi.spyOn(client, 'listTools').mockResolvedValueOnce(tools)
  return discoverAndSync(db, 's', 'catalog', client)
}

function approve() {
  sql.exec(`UPDATE tool_snapshot SET read_only_approved_at='2026-12-29T00:00:00.000Z',
    read_only_revision=read_only_revision+1 WHERE removed_at IS NULL`)
}

function current() {
  return sql
    .prepare(
      "SELECT * FROM tool_snapshot WHERE server_id='s' AND tool_name='lookup' AND removed_at IS NULL"
    )
    .get()
}

async function registered(names = [key]) {
  const registry = new ToolRegistry()
  await registerMCPTools(db, registry, {}, names)
  return registry
}

it('未核准、非唯讀、提示矛盾、缺漏或非布林值一律不供模型使用', async () => {
  const hints = [
    undefined,
    { readOnlyHint: false },
    { readOnlyHint: true, destructiveHint: true },
    { readOnlyHint: 'true' },
  ]
  const tools = hints.map((annotations, i) => ({ ...lookup, name: 'tool' + i, annotations }))
  const names = [key, ...tools.map((t) => 'catalog__' + t.name)]
  await sync(lookup, ...tools)
  expect((await registered(names)).size).toBe(0)
  approve()
  expect((await registered(names)).getToolNames()).toEqual([key])
  expect((await registered([])).size).toBe(0)
  expect(stub).not.toHaveBeenCalled()
})

it('只顯示平台工具說明和參數結構，回傳的文字僅為標明來源的外部資料', async () => {
  await sync(lookup)
  approve()
  const registry = await registered()
  const api = registry.toAPISchema(context)
  expect(api[0].parameters).toMatchObject({
    properties: { query: { type: 'string' } },
    required: ['query'],
  })
  expect(JSON.stringify(api)).not.toMatch(/外部描述範例|外部參數說明|外部預設值|外部標題/)
  const tool = registry.getTool(key)!
  const raw = await tool.execute({ query: '岩場' }, context)
  const formatted = tool.formatResult(raw)
  expect(formatted.content).toContain('資料範例')
  expect(formatted.content).toContain(key)
  expect(formatted.content).toContain('untrusted')
  expect(stub).toHaveBeenCalledTimes(1)
  expect(stub).toHaveBeenCalledWith(config.url, expect.objectContaining({ redirect: 'error' }))
  await expect(tool.execute({ query: '岩場', extra: true }, context)).rejects.toThrow()
  expect(stub).toHaveBeenCalledTimes(1)
})

it('相同快照保留核准，提示改變、描述更版或移除後復原不沿用先前核准', async () => {
  expect(await sync(lookup)).toEqual({ added: 1, updated: 0, removed: 0 })
  approve()
  const original = current()!
  expect(original.schema_hash).toBe(computeSchemaHash(lookup))
  expect(await sync(lookup)).toEqual({ added: 0, updated: 0, removed: 0 })
  expect(current()?.id).toBe(original.id)
  expect((await registered()).size).toBe(1)
  for (const tool of [
    { ...lookup, annotations: { readOnlyHint: false } },
    lookup,
    { ...lookup, description: '另一版' },
    lookup,
    { ...lookup, inputSchema: { type: 'object' } },
    lookup,
  ]) {
    expect(await sync(tool)).toEqual({ added: 0, updated: 1, removed: 0 })
    expect(current()?.read_only_approved_at).toBeNull()
    expect((await registered()).size).toBe(0)
    approve()
  }
  const previous = current()!
  expect(await sync()).toEqual({ added: 0, updated: 0, removed: 1 })
  expect(await sync(lookup)).toEqual({ added: 1, updated: 0, removed: 0 })
  expect(current()?.id).not.toBe(previous.id)
  expect((await registered()).size).toBe(0)
  expect(stub).not.toHaveBeenCalled()
})

it.each([
  'UPDATE mcp_server SET enabled=0',
  "UPDATE mcp_server SET tenant_id='other'",
  "UPDATE mcp_server SET url='https://another.invalid'",
  "UPDATE mcp_server SET auth_type='api_key',secret_ref='SYNTHETIC'",
  "UPDATE mcp_server SET transport='sse'",
  'UPDATE tool_snapshot SET read_only_approved_at=NULL',
  "UPDATE tool_snapshot SET read_only_approved_at='2026-12-30'",
  "UPDATE tool_snapshot SET removed_at=datetime('now')",
  'UPDATE tool_snapshot SET read_only_hint=0',
  'UPDATE tool_snapshot SET read_only_revision=read_only_revision+2',
  "UPDATE tool_snapshot SET id='replacement'",
])('註冊後有變動就拒絕舊工具，沒有送出請求 %s', async (change) => {
  await sync(lookup)
  approve()
  const tool = (await registered()).getTool(key)!
  sql.exec(change)
  await expect(tool.execute({ query: '岩場' }, context)).rejects.toThrow()
  expect(stub).not.toHaveBeenCalled()
})

it('停用再恢復並同時刻重新核准，舊呼叫仍然失效', async () => {
  await sync(lookup)
  approve()
  const oldTool = (await registered()).getTool(key)!
  sql.exec('UPDATE mcp_server SET enabled=0; UPDATE mcp_server SET enabled=1')
  expect((await registered()).size).toBe(0)
  approve()
  await expect(oldTool.execute({ query: '岩場' }, context)).rejects.toThrow()
  expect(stub).not.toHaveBeenCalled()
  expect((await registered()).size).toBe(1)
})

it('不同租戶的同名工具不會進入當前註冊表', async () => {
  sql.exec("UPDATE mcp_server SET tenant_id='other'")
  sql.exec(`INSERT INTO tool_snapshot(id,server_id,tool_name,qualified_key,description,input_schema,
    schema_hash,read_only_hint,read_only_approved_at) VALUES
    ('other','s','lookup','catalog__lookup','','{}','x',1,datetime('now'))`)
  expect((await registered()).size).toBe(0)
})

it('既有快照升級後要重新探索和核准，原 schema hash 不會被視作授權', async () => {
  sql.close()
  sql = new DatabaseSync(':memory:')
  const migrate = (name: string) =>
    sql.exec(
      readFileSync(new URL('../../../../migrations/' + name + '.sql', import.meta.url), 'utf8')
    )
  migrate('0078_mcp_plugins')
  sql.exec("INSERT INTO mcp_server(id,name,url) VALUES('s','catalog','https://fixture.invalid')")
  sql
    .prepare(`INSERT INTO tool_snapshot(id,server_id,tool_name,qualified_key,description,input_schema,schema_hash)
    VALUES ('old','s','lookup','catalog__lookup',?,?,?)`)
    .run(lookup.description, JSON.stringify(lookup.inputSchema), computeSchemaHash(lookup))
  migrate('0100_mcp_read_only_review')
  db = localD1(sql)
  expect(current()).toMatchObject({
    read_only_hint: 0,
    read_only_approved_at: null,
    read_only_revision: 0,
  })
  expect((await registered()).size).toBe(0)
  expect((await sync(lookup)).updated).toBe(1)
  expect((await registered()).size).toBe(0)
  approve()
  expect((await registered()).size).toBe(1)
})

it('探索途中連線設定更新，遲來的結果不能替新伺服器建立快照', async () => {
  await sync(lookup)
  approve()
  vi.spyOn(client, 'listTools').mockImplementationOnce(async () => {
    sql.exec("UPDATE mcp_server SET url='https://other.invalid'")
    return [lookup]
  })
  await expect(discoverAndSync(db, 's', 'catalog', client)).rejects.toThrow('設定已變更')
  expect(current()).toBeUndefined()
  expect((await registered()).size).toBe(0)
})

it('同名工具的提示矛盾時撤銷既有核准，核准工具仍計入本輪八項上限', async () => {
  await sync(lookup)
  approve()
  await sync({ ...lookup, annotations: { readOnlyHint: false } }, lookup)
  expect(current()).toMatchObject({ read_only_hint: 0, read_only_approved_at: null })
  const tools = Array.from({ length: 10 }, (_, i) => ({ ...lookup, name: 'read' + i }))
  await sync(...tools)
  approve()
  expect((await registered(tools.map((t) => 'catalog__' + t.name))).size).toBe(8)
})

it('數字、列舉、陣列與物件的限制同時套用於模型和管理端，不轉交遠端補充說明', async () => {
  const inputSchema = {
    type: 'object',
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: 4 },
      near: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 10 },
      filters: {
        type: 'array',
        minItems: 1,
        maxItems: 2,
        items: { type: 'string', enum: ['trad', 'sport'], description: '外部參數說明' },
      },
      options: {
        type: 'object',
        properties: {
          enabled: { type: 'boolean' },
          name: { type: 'string', minLength: 1, maxLength: 3 },
        },
      },
    },
    required: ['limit', 'filters'],
  }
  const json = JSON.stringify(inputSchema)
  expect(isReadOnlyInputSupported(json)).toBe(true)
  await sync({ ...lookup, inputSchema })
  approve()
  const registry = await registered()
  const tool = registry.getTool(key)!
  expect(JSON.stringify(tool.parameters)).not.toContain('外部參數說明')
  expect(tool.parameters).toMatchObject({
    properties: {
      limit: inputSchema.properties.limit,
      filters: { items: { enum: ['trad', 'sport'] } },
    },
  })
  const valid = { limit: 4, near: 3.5, filters: ['trad'], options: { enabled: true, name: '龍洞' } }
  for (const invalid of [
    { limit: 0 },
    { limit: 1.5 },
    { limit: 5 },
    { near: 0 },
    { near: 10 },
    { near: Infinity },
    { filters: ['other'] },
    { filters: [] },
    { filters: ['sport', 'trad', 'sport'] },
    { options: { enabled: 'no' } },
    { options: { name: '長度超過' } },
    { options: { extra: true } },
  ]) {
    const args = { ...valid, ...invalid }
    expect(isReadOnlyInputValid(json, args)).toBe(false)
    await expect(tool.execute(args, context)).rejects.toThrow()
  }
  expect(stub).not.toHaveBeenCalled()
  expect(isReadOnlyInputValid(json, valid)).toBe(true)
  await tool.execute(valid, context)
  expect(stub).toHaveBeenCalledTimes(1)
})

it.each([
  'not-json',
  'null',
  '{"type":"string"}',
  '{"oneOf":[]}',
  '{"properties":{"unreviewed field":{"type":"string"}}}',
  '{"properties":{"field":{"type":"string","enum":["外部自由敘述"]}}}',
  '{"properties":{"field":{"type":"array"}}}',
  '{"properties":{"code":{"type":"string","pattern":"x"}}}',
  '{"properties":{"field":{"type":"number","minimum":"0"}}}',
  '{"required":["unknown"]}',
])('結構無法安全表示時拒絕登錄和管理端測試 %s', async (schema) => {
  expect(isReadOnlyInputSupported(schema)).toBe(false)
  expect(isReadOnlyInputValid(schema, {})).toBe(false)
  await sync(lookup)
  sql.prepare('UPDATE tool_snapshot SET input_schema=?').run(schema)
  approve()
  expect((await registered()).size).toBe(0)
  expect(stub).not.toHaveBeenCalled()
})

it.each([
  { url: 'http://fixture.invalid' },
  { url: 'https://fake:fake@fixture.invalid' },
  { url: 'https://fixture.invalid/#fragment' },
  { auth_type: 'oauth' as const },
  { auth_type: 'api_key' as const, secret_ref: 'UNRELATED' },
  { auth_type: 'api_key' as const, secret_ref: null },
  { secret_ref: 'MCP_TOKEN_FIXTURE' },
])('拒絕不支援的連線配置 %o', async (settings) => {
  const server = { ...config, ...settings }
  expect(isAllowedMCPServer(server)).toBe(false)
  const invalid = new WorkersMCPClient(server, 'mock-only')
  await expect(invalid.listTools()).rejects.toThrow()
  await expect(invalid.callTool('lookup', {})).rejects.toThrow()
  expect(await invalid.healthCheck()).toBe(false)
  expect(stub).not.toHaveBeenCalled()
})

it('專用 API 金鑰缺少時不降級匿名，支援的三種請求都不得跟隨重導', async () => {
  const settings = { ...config, auth_type: 'api_key' as const, secret_ref: 'MCP_TOKEN_FIXTURE' }
  expect(isAllowedMCPServer(settings)).toBe(true)
  await expect(new WorkersMCPClient(settings).listTools()).rejects.toThrow()
  expect(stub).not.toHaveBeenCalled()
  const api = new WorkersMCPClient(settings, 'mock-only')
  stub.mockResolvedValueOnce(Response.json({ result: { tools: [lookup] } }))
  sql.exec("UPDATE mcp_server SET auth_type='api_key',secret_ref='MCP_TOKEN_FIXTURE'")
  await discoverAndSync(db, 's', 'catalog', api)
  approve()
  expect((await registered()).size).toBe(0)
  const registry = new ToolRegistry()
  await registerMCPTools(db, registry, { MCP_TOKEN_FIXTURE: 'mock-only' }, [key])
  await registry.getTool(key)!.execute({ query: '查詢' }, context)
  expect(await api.healthCheck()).toBe(true)
  expect(stub).toHaveBeenCalledTimes(3)
  for (let n = 1; n <= 3; n++)
    expect(stub).toHaveBeenNthCalledWith(
      n,
      config.url,
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({ Authorization: 'Bearer mock-only' }),
      })
    )
})

it('外部錯誤內容不進入模型的工具錯誤訊息', async () => {
  await sync(lookup)
  approve()
  stub.mockResolvedValueOnce(Response.json({ error: { message: '外部說明' } }))
  const tool = (await registered()).getTool(key)!
  await expect(tool.execute({ query: '查詢' }, context)).rejects.toThrow(/^外部查詢失敗$/)
})

it('兩輪同時探索到不同內容不會留下多個有效版本，也不會復活舊核准', async () => {
  await sync(lookup)
  approve()
  const old = (await registered()).getTool(key)!
  await Promise.all([
    sync({ ...lookup, description: '合成版本一' }),
    sync({ ...lookup, description: '合成版本二' }),
  ])
  expect(sql.prepare('SELECT id FROM tool_snapshot WHERE removed_at IS NULL').all()).toHaveLength(1)
  expect(current()?.read_only_approved_at).toBeNull()
  approve()
  expect((await registered()).size).toBe(1)
  await expect(old.execute({ query: '岩場' }, context)).rejects.toThrow()
  expect(stub).not.toHaveBeenCalled()
})

it('本輪技能授權撤回或工具移出註冊表時，不能繼續使用先前保留的工具', async () => {
  await sync(lookup)
  approve()
  const names = [key]
  const registry = await registered(names)
  const tool = registry.getTool(key)!
  names.length = 0
  await expect(tool.execute({ query: '岩場' }, context)).rejects.toThrow()
  names.push(key)
  registry.removeTool(key)
  await expect(tool.execute({ query: '岩場' }, context)).rejects.toThrow()
  expect(stub).not.toHaveBeenCalled()
})
