import { Hono } from 'hono'
import { validator } from 'hono-openapi'
import { z } from 'zod'
import { requireActiveAccount } from '../middleware/active-account'
import { adminMiddleware, authMiddleware } from '../middleware/auth'
import { isReadOnlyInputSupported, isReadOnlyInputValid } from '../services/agent/mcp/adapter'
import {
  isAllowedMCPServer,
  type MCPServerConfig,
  WorkersMCPClient,
} from '../services/agent/mcp/client'
import { discoverAndSync } from '../services/agent/mcp/registry'
import type { Env } from '../types'

export const adminAiMcpRoutes = new Hono<{ Bindings: Env }>()
adminAiMcpRoutes.use('/mcp/*', authMiddleware, adminMiddleware, requireActiveAccount)

type Connection = Parameters<typeof isAllowedMCPServer>[0]

function accessToken(config: Connection, env: Env) {
  if (!config.secret_ref || !isAllowedMCPServer(config)) return undefined
  const value = (env as unknown as Record<string, unknown>)[config.secret_ref]
  return typeof value === 'string' && value.trim().length ? value : undefined
}

function connectionReady(config: Connection, env: Env) {
  return isAllowedMCPServer(config) && (!config.secret_ref || !!accessToken(config, env))
}

const invalidConnection = {
  success: false,
  error: 'Bad Request',
  message: '請使用 HTTPS 及無驗證或專用的 MCP API 金鑰名稱',
}

// GET /mcp — List all MCP servers with tool counts
adminAiMcpRoutes.get('/mcp', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT ms.*,
       (SELECT COUNT(*) FROM tool_snapshot ts WHERE ts.server_id = ms.id AND ts.removed_at IS NULL) AS tool_count
     FROM mcp_server ms WHERE ms.tenant_id='default' ORDER BY ms.name`
  ).all()
  return c.json({ success: true, data: results })
})

// POST /mcp — Add MCP server + auto-discover tools
const createMcpSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/),
  description: z.string().optional(),
  transport: z.enum(['streamable_http', 'sse']).default('streamable_http'),
  url: z.string().url(),
  auth_type: z.enum(['none', 'api_key', 'oauth']).default('none'),
  secret_ref: z.string().nullable().optional(),
})

const validateMcpCreation = validator('json', createMcpSchema, (result, c) => {
  if (!result.success)
    return c.json({ ...invalidConnection, message: '請確認伺服器名稱、網址與連線設定' }, 400)
})

adminAiMcpRoutes.post('/mcp', validateMcpCreation, async (c) => {
  const body = c.req.valid('json')
  const config = { ...body, secret_ref: body.secret_ref ?? null }
  if (!isAllowedMCPServer(config)) return c.json(invalidConnection, 400)
  const id = crypto.randomUUID()

  await c.env.DB.prepare(
    `INSERT INTO mcp_server (id, tenant_id, name, description, transport, url, auth_type, secret_ref)
     VALUES (?, 'default', ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      body.name,
      body.description ?? null,
      body.transport,
      body.url,
      body.auth_type,
      body.secret_ref ?? null
    )
    .run()

  // Auto-discover tools
  let discovery = null
  try {
    const client = new WorkersMCPClient(config, accessToken(config, c.env))
    discovery = await discoverAndSync(c.env.DB, id, body.name, client)

    await c.env.DB.prepare(
      "UPDATE mcp_server SET health_status = 'healthy', last_health_check = datetime('now') WHERE id = ?"
    )
      .bind(id)
      .run()
  } catch {
    await c.env.DB.prepare(
      "UPDATE mcp_server SET health_status = 'unhealthy', last_health_check = datetime('now') WHERE id = ?"
    )
      .bind(id)
      .run()
  }

  return c.json({ success: true, data: { id, discovery } }, 201)
})

// PUT /mcp/:id — Update server config
const revision = z.number().int().nonnegative().safe()
const invalidRevision = {
  success: false,
  error: 'Bad Request',
  message: '請重新載入以取得最新設定和版本',
}
const updateMcpSchema = z.object({
  expected_config_revision: revision,
  description: z.string().nullable().optional(),
  transport: z.enum(['streamable_http', 'sse']).optional(),
  url: z.string().url().optional(),
  auth_type: z.enum(['none', 'api_key', 'oauth']).optional(),
  secret_ref: z.string().nullable().optional(),
  enabled: z.number().int().min(0).max(1).optional(),
})

adminAiMcpRoutes.put(
  '/mcp/:id',
  validator('json', updateMcpSchema, (result, c) => {
    if (!result.success) return c.json(invalidRevision, 400)
  }),
  async (c) => {
    const id = c.req.param('id')
    const body = c.req.valid('json')

    const current = await c.env.DB.prepare(
      "SELECT url,auth_type,secret_ref FROM mcp_server WHERE id=? AND tenant_id='default'"
    )
      .bind(id)
      .first<Connection>()
    if (!current) return c.json({ success: false, error: 'NotFound' }, 404)
    if (body.auth_type === 'none' && body.secret_ref === undefined) body.secret_ref = null
    if (
      (body.url !== undefined ||
        body.transport !== undefined ||
        body.auth_type !== undefined ||
        body.secret_ref !== undefined ||
        body.enabled === 1) &&
      !isAllowedMCPServer({ ...current, ...body })
    )
      return c.json(invalidConnection, 400)
    const sets: string[] = []
    const values: unknown[] = []

    if (body.description !== undefined) {
      sets.push('description = ?')
      values.push(body.description)
    }
    if (body.url !== undefined) {
      sets.push('url = ?')
      values.push(body.url)
    }
    if (body.transport !== undefined) {
      sets.push('transport = ?')
      values.push(body.transport)
    }
    if (body.auth_type !== undefined) {
      sets.push('auth_type = ?')
      values.push(body.auth_type)
    }
    if (body.secret_ref !== undefined) {
      sets.push('secret_ref = ?')
      values.push(body.secret_ref)
    }
    if (body.enabled !== undefined) {
      sets.push('enabled = ?')
      values.push(body.enabled)
    }

    if (sets.length === 0) return c.json({ success: false, error: 'NoChanges' }, 400)

    sets.push("updated_at = datetime('now')")
    const result = await c.env.DB.prepare(`UPDATE mcp_server SET ${sets.join(', ')}
      WHERE id=? AND tenant_id='default' AND config_revision=?`)
      .bind(...values, id, body.expected_config_revision)
      .run()

    if (result.meta.changes === 0)
      return c.json({ success: false, error: 'Conflict', message: '連線已變更，請重新載入' }, 409)
    return c.json({ success: true })
  }
)

// DELETE /mcp/:id
adminAiMcpRoutes.delete(
  '/mcp/:id',
  validator(
    'query',
    z.object({
      expected_config_revision: z.string().regex(/^\d+$/).transform(Number).pipe(revision),
    }),
    (result, c) => {
      if (!result.success) return c.json(invalidRevision, 400)
    }
  ),
  async (c) => {
    const id = c.req.param('id')
    const { expected_config_revision } = c.req.valid('query')
    const result = await c.env.DB.prepare(
      "DELETE FROM mcp_server WHERE id=? AND tenant_id='default' AND config_revision=? AND source_plugin_id IS NULL"
    )
      .bind(id, expected_config_revision)
      .run()
    if (!result.meta.changes)
      return c.json(
        { success: false, error: 'Conflict', message: '伺服器設定已變更或由外掛管理，請重新載入' },
        409
      )
    return c.json({ success: true })
  }
)

// POST /mcp/:id/discover — Re-discover tools from server
adminAiMcpRoutes.post('/mcp/:id/discover', async (c) => {
  const id = c.req.param('id')
  const server = await c.env.DB.prepare(
    "SELECT name,url,transport,auth_type,secret_ref FROM mcp_server WHERE id = ? AND tenant_id='default'"
  )
    .bind(id)
    .first<MCPServerConfig>()

  if (!server) return c.json({ success: false, error: 'NotFound' }, 404)
  if (!connectionReady(server, c.env)) return c.json(invalidConnection, 400)

  const client = new WorkersMCPClient(server, accessToken(server, c.env))

  try {
    const result = await discoverAndSync(c.env.DB, id, server.name, client)
    await c.env.DB.prepare(
      "UPDATE mcp_server SET health_status = 'healthy', last_health_check = datetime('now') WHERE id = ?"
    )
      .bind(id)
      .run()
    return c.json({ success: true, data: result })
  } catch {
    await c.env.DB.prepare(
      "UPDATE mcp_server SET health_status = 'unhealthy', last_health_check = datetime('now') WHERE id = ?"
    )
      .bind(id)
      .run()
    return c.json(
      {
        success: false,
        error: 'DiscoveryFailed',
        message: '無法完成外部工具要求，請確認伺服器與連線設定',
      },
      502
    )
  }
})

// POST /mcp/:id/health — Health check
adminAiMcpRoutes.post('/mcp/:id/health', async (c) => {
  const id = c.req.param('id')
  const server = await c.env.DB.prepare(
    "SELECT name,url,transport,auth_type,secret_ref FROM mcp_server WHERE id = ? AND tenant_id='default'"
  )
    .bind(id)
    .first<MCPServerConfig>()

  if (!server) return c.json({ success: false, error: 'NotFound' }, 404)
  if (!connectionReady(server, c.env)) return c.json(invalidConnection, 400)

  const client = new WorkersMCPClient(server, accessToken(server, c.env))

  const healthy = await client.healthCheck()
  const status = healthy ? 'healthy' : 'unhealthy'
  await c.env.DB.prepare(
    "UPDATE mcp_server SET health_status = ?, last_health_check = datetime('now') WHERE id = ?"
  )
    .bind(status, id)
    .run()

  return c.json({ success: true, data: { status } })
})

// GET /mcp/:id/tools — List tool snapshots for a server
adminAiMcpRoutes.get('/mcp/:id/tools', async (c) => {
  const id = c.req.param('id')
  const includeRemoved = c.req.query('include_removed') === 'true'

  const query = includeRemoved
    ? 'SELECT * FROM tool_snapshot WHERE server_id = ? ORDER BY tool_name'
    : 'SELECT * FROM tool_snapshot WHERE server_id = ? AND removed_at IS NULL ORDER BY tool_name'

  const server = await c.env.DB.prepare(
    "SELECT url,auth_type,secret_ref FROM mcp_server WHERE id=? AND tenant_id='default'"
  )
    .bind(id)
    .first<Connection>()
  if (!server) return c.json({ success: false, error: 'NotFound' }, 404)
  const ready = connectionReady(server, c.env)
  const { results } = await c.env.DB.prepare(query).bind(id).all<{
    input_schema: string
    tool_name: string
    read_only_hint: number
    removed_at: string | null
  }>()
  const counts = new Map<string, number>()
  for (const row of results)
    if (!row.removed_at) counts.set(row.tool_name, (counts.get(row.tool_name) ?? 0) + 1)
  return c.json({
    success: true,
    data: results.map((row) => ({
      ...row,
      read_only_supported:
        ready &&
        !row.removed_at &&
        row.read_only_hint === 1 &&
        counts.get(row.tool_name) === 1 &&
        /^[a-zA-Z0-9_.-]+$/.test(row.tool_name) &&
        isReadOnlyInputSupported(row.input_schema),
    })),
  })
})

// 核准僅適用畫面上的快照。重新探索或撤銷後，不接受舊分頁再送來的核准。
adminAiMcpRoutes.put(
  '/mcp/:id/tools/:snapshotId/read-only',
  validator('param', z.object({ id: z.string().min(1), snapshotId: z.string().min(1) })),
  validator(
    'json',
    z.discriminatedUnion('approved', [
      z
        .object({
          approved: z.literal(true),
          expected_revision: revision,
          expected_config_revision: revision,
        })
        .strict(),
      z.object({ approved: z.literal(false), expected_revision: revision }).strict(),
    ]),
    (result, c) => {
      if (!result.success)
        return c.json(
          { success: false, error: 'Bad Request', message: '請確認核准狀態及版本' },
          400
        )
    }
  ),
  async (c) => {
    const { id, snapshotId } = c.req.valid('param')
    const review = c.req.valid('json')
    const { approved, expected_revision } = review
    const admin = c.get('userId')
    if (approved) {
      const tool =
        await c.env.DB.prepare(`SELECT ms.url,ms.auth_type,ms.secret_ref,ts.input_schema,ts.tool_name,ms.name
        FROM tool_snapshot ts JOIN mcp_server ms ON ms.id=ts.server_id
        WHERE ts.id=? AND ms.id=? AND ts.removed_at IS NULL AND ts.read_only_revision=?`)
          .bind(snapshotId, id, expected_revision)
          .first<Connection & { input_schema: string; tool_name: string; name: string }>()
      if (
        !tool ||
        !/^[a-zA-Z0-9_.-]+$/.test(tool.tool_name) ||
        !/^[a-z0-9-]+$/.test(tool.name) ||
        !connectionReady(tool, c.env) ||
        !isReadOnlyInputSupported(tool.input_schema)
      )
        return c.json(
          {
            success: false,
            error: 'Conflict',
            message: '請確認連線設定與唯讀工具規格，再重新載入',
          },
          409
        )
    }
    const updated = await c.env.DB.prepare(`
      UPDATE tool_snapshot
      SET read_only_approved_at=?,read_only_revision=read_only_revision+1
      WHERE id=? AND server_id=? AND removed_at IS NULL AND read_only_revision=?
        AND (read_only_approved_at IS NULL)=?
        AND EXISTS (SELECT 1 FROM users WHERE id=? AND role='admin' AND is_active=1)
        AND EXISTS (SELECT 1 FROM mcp_server ms
          WHERE ms.id=tool_snapshot.server_id AND ms.tenant_id='default'
            AND (?=0 OR (ms.enabled=1 AND ms.config_revision=? AND tool_snapshot.read_only_hint=1
             AND tool_snapshot.qualified_key=ms.name||'__'||tool_snapshot.tool_name
             AND NOT EXISTS (SELECT 1 FROM tool_snapshot other
               WHERE other.server_id=tool_snapshot.server_id AND other.tool_name=tool_snapshot.tool_name
               AND other.removed_at IS NULL AND other.id<>tool_snapshot.id))))
      RETURNING id,read_only_approved_at,read_only_revision`)
      .bind(
        approved ? new Date().toISOString() : null,
        snapshotId,
        id,
        expected_revision,
        Number(approved),
        admin,
        Number(approved),
        approved ? review.expected_config_revision : null
      )
      .first()
    if (!updated) {
      const active = await c.env.DB.prepare(
        "SELECT 1 FROM users WHERE id=? AND role='admin' AND is_active=1"
      )
        .bind(admin)
        .first()
      if (!active)
        return c.json({ success: false, error: 'Forbidden', message: '需要有效的管理員權限' }, 403)
      return c.json(
        {
          success: false,
          error: 'Conflict',
          message: '工具狀態已變更或不符合唯讀條件，請重新載入',
        },
        409
      )
    }
    return c.json({ success: true, data: updated })
  }
)

// POST /mcp/:id/tools/:toolName/test — Test call an MCP tool
const testToolSchema = z
  .object({
    arguments: z.record(z.unknown()).default({}),
  })
  .strict()

adminAiMcpRoutes.post(
  '/mcp/:id/tools/:toolName/test',
  validator('json', testToolSchema, (result, c) => {
    if (!result.success)
      return c.json({ success: false, error: 'Bad Request', message: '請確認測試參數的格式' }, 400)
  }),
  async (c) => {
    const id = c.req.param('id')
    const toolName = c.req.param('toolName')
    const { arguments: args } = c.req.valid('json')

    // 後台測試也會實際呼叫外部工具，遵守和助理相同的唯讀限制。
    const server = await c.env.DB.prepare(`SELECT ms.*,ts.input_schema FROM mcp_server ms
      JOIN tool_snapshot ts ON ts.server_id=ms.id
      WHERE ms.id=? AND ms.enabled=1 AND ms.tenant_id='default'
        AND ts.tool_name=? AND ts.qualified_key=ms.name||'__'||ts.tool_name
        AND ts.removed_at IS NULL AND ts.read_only_hint=1 AND trim(ts.read_only_approved_at)<>''
        AND NOT EXISTS (SELECT 1 FROM tool_snapshot other
          WHERE other.server_id=ts.server_id AND other.tool_name=ts.tool_name
          AND other.removed_at IS NULL AND other.id<>ts.id)
        AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='admin' AND is_active=1)`)
      .bind(id, toolName, c.get('userId'))
      .first<MCPServerConfig & { input_schema: string }>()

    if (
      !server ||
      !/^[a-zA-Z0-9_.-]+$/.test(toolName) ||
      !/^[a-z0-9-]+$/.test(server.name) ||
      !connectionReady(server, c.env) ||
      !isReadOnlyInputSupported(server.input_schema)
    )
      return c.json({ success: false, error: 'Forbidden', message: '此工具尚未通過唯讀核准' }, 403)
    if (!isReadOnlyInputValid(server.input_schema, args))
      return c.json(
        { success: false, error: 'Bad Request', message: '測試參數不符合核准的工具規格' },
        400
      )

    const client = new WorkersMCPClient(server, accessToken(server, c.env))

    try {
      const startMs = Date.now()
      const result = await client.callTool(toolName, args)
      const durationMs = Date.now() - startMs
      return c.json({ success: true, data: { result, duration_ms: durationMs } })
    } catch {
      return c.json(
        {
          success: false,
          error: 'ToolCallFailed',
          message: '無法完成外部工具要求，請確認伺服器與連線設定',
        },
        502
      )
    }
  }
)
