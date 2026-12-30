import type { ToolRegistry } from '../registry'
import { MAX_AGENT_TOOLS } from '../skills/tool-limits'
import { adaptMCPTool } from './adapter'
import {
  isAllowedMCPServer,
  type MCPServerConfig,
  type MCPToolDefinition,
  WorkersMCPClient,
} from './client'

interface ApprovedSnapshot extends MCPServerConfig {
  id: string
  server_id: string
  tool_name: string
  qualified_key: string
  description: string
  input_schema: string
  schema_hash: string
  read_only_approved_at: string
  read_only_revision: number
}

// 同一名稱若有多個有效版本，拒絕猜測哪一份才是管理員審查的工具。
const approved = `SELECT ts.id, ts.server_id, ts.tool_name, ts.qualified_key, ts.description,
    ts.input_schema, ts.schema_hash, ts.read_only_approved_at, ts.read_only_revision,
    ms.name, ms.url, ms.transport, ms.auth_type, ms.secret_ref
  FROM tool_snapshot ts JOIN mcp_server ms ON ts.server_id = ms.id
  WHERE ms.tenant_id = 'default' AND ms.enabled = 1 AND ts.removed_at IS NULL
    AND ts.read_only_hint = 1 AND trim(ts.read_only_approved_at) <> ''
    AND ts.qualified_key = ms.name || '__' || ts.tool_name
    AND NOT EXISTS (SELECT 1 FROM tool_snapshot other
      WHERE other.server_id = ts.server_id AND other.tool_name = ts.tool_name
      AND other.removed_at IS NULL AND other.id <> ts.id)`

export async function registerMCPTools(
  db: D1Database,
  registry: ToolRegistry,
  env: Record<string, unknown>,
  requiredTools: string[]
): Promise<void> {
  const allowed = requiredTools.filter((name) => name.includes('__'))
  if (!allowed.length || registry.size >= MAX_AGENT_TOOLS) return
  const { results } = await db
    .prepare(
      approved +
        ' AND ts.qualified_key IN (SELECT value FROM json_each(?)) ORDER BY ms.name, ts.tool_name'
    )
    .bind(JSON.stringify(allowed))
    .all<ApprovedSnapshot>()

  for (const row of results) {
    if (registry.size >= MAX_AGENT_TOOLS) break
    if (
      !row.read_only_approved_at?.trim() ||
      !isAllowedMCPServer(row) ||
      registry.getTool(row.qualified_key) ||
      !/^[a-z0-9-]+$/.test(row.name) ||
      !/^[a-zA-Z0-9_.-]+$/.test(row.tool_name)
    )
      continue
    const token = row.secret_ref ? env[row.secret_ref] : undefined
    if (row.auth_type === 'api_key' && (typeof token !== 'string' || !token.trim())) continue
    let inputSchema: Record<string, unknown>
    try {
      inputSchema = JSON.parse(row.input_schema)
    } catch {
      continue
    }
    const tool = adaptMCPTool(
      { name: row.tool_name, description: row.description, inputSchema },
      new WorkersMCPClient(row, typeof token === 'string' ? token : undefined),
      row.name,
      async () => {
        // 列舉工具與實際呼叫之間可能已經撤銷、重新核准或改接其他伺服器。
        if (
          !requiredTools.includes(row.qualified_key) ||
          registry.getTool(row.qualified_key) !== tool ||
          (row.secret_ref && env[row.secret_ref] !== token)
        )
          return false
        const current = await db
          .prepare(approved + ' AND ts.id = ?')
          .bind(row.id)
          .first<ApprovedSnapshot>()
        return (
          !!current &&
          (Object.keys(row) as (keyof ApprovedSnapshot)[]).every((key) => current[key] === row[key])
        )
      }
    )
    if (tool) registry.registerTool(tool)
  }
}

export function computeSchemaHash(tool: MCPToolDefinition): string {
  const content = JSON.stringify({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
  })
  let hash = 0x811c9dc5
  for (let i = 0; i < content.length; i++) {
    hash ^= content.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export async function discoverAndSync(
  db: D1Database,
  serverId: string,
  serverName: string,
  client: WorkersMCPClient
): Promise<{ added: number; updated: number; removed: number }> {
  const { config } = client
  if (config.name !== serverName || !isAllowedMCPServer(config))
    throw new Error('外部工具設定已變更')
  const tools = await client.listTools()
  const now = new Date().toISOString()
  const discovered = new Map<string, MCPToolDefinition>()
  for (const tool of tools) {
    if (typeof tool?.name !== 'string' || !tool.name) continue
    // 上游回傳重複名稱時，不能挑選宣稱唯讀的那一份來授權。
    discovered.set(
      tool.name,
      discovered.has(tool.name) ? { ...tool, annotations: undefined } : tool
    )
  }
  const inventory = JSON.stringify(
    Array.from(discovered.values(), (tool) => ({
      id: crypto.randomUUID(),
      name: tool.name,
      qualified: serverName + '__' + tool.name,
      description: typeof tool.description === 'string' ? tool.description : '',
      schema: JSON.stringify(tool.inputSchema ?? null),
      hash: computeSchemaHash(tool),
      hint:
        tool.annotations?.readOnlyHint === true && tool.annotations.destructiveHint !== true
          ? 1
          : 0,
    }))
  )

  // 在同一筆交易核對連線、淘汰舊版本、更新不變的快照和加入新版本。
  // 不能先在 JS 讀舊版本再撤回，否則同時探索可能讓同一個工具留下兩個有效版本。
  const server = `EXISTS (SELECT 1 FROM mcp_server WHERE id=? AND tenant_id='default' AND name=?
    AND url=? AND transport=? AND auth_type=? AND secret_ref IS ?)`
  const binding = [
    serverId,
    serverName,
    config.url,
    config.transport,
    config.auth_type,
    config.secret_ref,
  ]
  const [status, retired, , inserted] = await db.batch<{ tool_name: string }>([
    db.prepare('SELECT 1 WHERE ' + server).bind(...binding),
    // 除了既有 hash，也核對原始內容和唯讀提示。同名工具從上游消失時立即失效。
    db
      .prepare(`UPDATE tool_snapshot SET removed_at=?, read_only_approved_at=NULL
      WHERE server_id=? AND removed_at IS NULL AND ${server}
        AND (tool_name,qualified_key,description,input_schema,schema_hash,read_only_hint) NOT IN (
          SELECT value->>'name',value->>'qualified',value->>'description',value->>'schema',value->>'hash',value->>'hint'
          FROM json_each(?)
        ) RETURNING tool_name`)
      .bind(now, serverId, ...binding, inventory),
    db
      .prepare(
        'UPDATE tool_snapshot SET last_seen_at=? WHERE server_id=? AND removed_at IS NULL AND ' +
          server
      )
      .bind(now, serverId, ...binding),
    // 唯一鍵包含 schema_hash。工具回到舊內容也必須換新快照，不能沿用上次的核准。
    db
      .prepare(`INSERT INTO tool_snapshot
      (id,server_id,tool_name,qualified_key,description,input_schema,schema_hash,read_only_hint,first_seen_at,last_seen_at)
      SELECT value->>'id',?,value->>'name',value->>'qualified',value->>'description',
        value->>'schema',value->>'hash',value->>'hint',?,?
      FROM json_each(?) WHERE ${server} AND NOT EXISTS (
        SELECT 1 FROM tool_snapshot WHERE server_id=? AND tool_name=json_each.value->>'name' AND removed_at IS NULL
      )
      ON CONFLICT(server_id,tool_name,schema_hash) DO UPDATE SET
        id=excluded.id, qualified_key=excluded.qualified_key, description=excluded.description,
        input_schema=excluded.input_schema, read_only_hint=excluded.read_only_hint, read_only_approved_at=NULL,
        first_seen_at=excluded.first_seen_at,last_seen_at=excluded.last_seen_at,removed_at=NULL
      RETURNING tool_name`)
      .bind(serverId, now, now, inventory, ...binding, serverId),
  ])
  if (!status.results.length) throw new Error('外部工具設定已變更')
  const removed = new Set(retired.results.map((row) => row.tool_name))
  const updated = inserted.results.filter((row) => removed.delete(row.tool_name)).length
  return { added: inserted.results.length - updated, updated, removed: removed.size }
}
