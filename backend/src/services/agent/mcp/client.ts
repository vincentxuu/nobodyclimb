export interface MCPServerConfig {
  name: string
  url: string
  transport: 'streamable_http' | 'sse'
  auth_type: 'none' | 'api_key' | 'oauth'
  secret_ref: string | null
}

// 管理介面與實際送出前共用檢查，第三方服務只能引用專用的 MCP 憑證。
export function isAllowedMCPServer(config: {
  url: string | null
  auth_type: string | null
  secret_ref: string | null
}): boolean {
  if (!config.url) return false
  try {
    const url = new URL(config.url)
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return false
  } catch {
    return false
  }
  if (config.auth_type === 'none') return config.secret_ref === null
  return config.auth_type === 'api_key' && /^MCP_TOKEN_[A-Z0-9_]+$/.test(config.secret_ref ?? '')
}

export interface MCPToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint?: unknown; destructiveHint?: unknown }
}

export interface MCPToolResult {
  content: Array<{ type: string; text?: string; [k: string]: unknown }>
  isError?: boolean
}

export class WorkersMCPClient {
  constructor(
    readonly config: Readonly<MCPServerConfig>,
    private authToken?: string
  ) {}

  async listTools(): Promise<MCPToolDefinition[]> {
    const response = await fetch(this.config.url, {
      method: 'POST',
      redirect: 'error',
      headers: this.buildHeaders(),
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'tools/list',
        id: crypto.randomUUID(),
      }),
    })
    if (!response.ok) throw new Error(`MCP listTools failed: ${response.status}`)
    const json = (await response.json()) as {
      result?: { tools?: MCPToolDefinition[] }
      error?: unknown
    }
    if (json.error || !Array.isArray(json.result?.tools)) throw new Error('無法探索外部工具')
    return json.result.tools
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<MCPToolResult> {
    const response = await fetch(this.config.url, {
      method: 'POST',
      redirect: 'error',
      headers: this.buildHeaders(),
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { name, arguments: args },
        id: crypto.randomUUID(),
      }),
    })
    if (!response.ok) throw new Error(`MCP callTool failed: ${response.status}`)
    const json = (await response.json()) as { result?: MCPToolResult; error?: unknown }
    if (json.error || !Array.isArray(json.result?.content)) throw new Error('無法取得外部工具結果')
    return json.result
  }

  async healthCheck(): Promise<boolean> {
    try {
      const response = await fetch(this.config.url, {
        method: 'POST',
        redirect: 'error',
        headers: this.buildHeaders(),
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'nobodyclimb', version: '1.0' },
          },
          id: crypto.randomUUID(),
        }),
      })
      return response.ok
    } catch {
      return false
    }
  }

  private buildHeaders(): Record<string, string> {
    if (!isAllowedMCPServer(this.config)) throw new Error('不支援此外部工具連線設定')
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.config.auth_type === 'api_key') {
      if (typeof this.authToken !== 'string' || !this.authToken.trim())
        throw new Error('外部工具缺少專用憑證')
      headers['Authorization'] = `Bearer ${this.authToken}`
    }
    return headers
  }
}
