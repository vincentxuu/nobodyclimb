'use client'

import {
  ChevronDown,
  ChevronRight,
  Circle,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'
import { useState } from 'react'
import {
  type AdminMCPServer,
  type ToolSnapshot,
  useAdminMCPServers,
  useCreateMCPServer,
  useDeleteMCPServer,
  useDiscoverMCPTools,
  useHealthCheckMCP,
  useMCPTools,
  useSetMCPToolReadOnly,
  useUpdateMCPServer,
} from '@/lib/api/admin-ai'

const TRANSPORT_LABELS: Record<string, string> = {
  streamable_http: 'Streamable HTTP',
  http: 'HTTP',
  sse: 'SSE',
  stdio: 'stdio',
}

const HEALTH_CONFIG: Record<string, { color: string; label: string }> = {
  healthy: { color: 'bg-emerald-50 text-emerald-700 border-emerald-200', label: '正常' },
  unhealthy: { color: 'bg-red-50 text-red-700 border-red-200', label: '異常' },
  unknown: { color: 'bg-wb-10 text-wb-60 border-wb-20', label: '未知' },
}

const AUTH_LABELS: Record<string, string> = {
  none: '無',
  api_key: 'API Key',
  oauth: 'OAuth',
  bearer: 'Bearer',
  header: 'Header',
}

const connectionNote =
  '限 HTTPS，網址不可含帳密或片段。僅支援無驗證或 API Key，請填專用環境變數名稱 MCP_TOKEN_ 加大寫英數或底線，勿貼上金鑰。'

type Connection = Pick<AdminMCPServer, 'url' | 'transport' | 'auth_type' | 'secret_ref'>

function connectionData(settings: Connection) {
  return {
    url: settings.url?.trim() ?? '',
    transport: settings.transport,
    auth_type: settings.auth_type,
    secret_ref: settings.auth_type === 'none' ? null : (settings.secret_ref?.trim() ?? null),
  }
}

function validConnection({ url, transport, auth_type, secret_ref }: Connection) {
  if (!url || !['streamable_http', 'sse'].includes(transport)) return false
  try {
    const endpoint = new URL(url)
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash)
      return false
  } catch {
    return false
  }
  if (auth_type === 'none') return secret_ref === null
  return auth_type === 'api_key' && /^MCP_TOKEN_[A-Z0-9_]+$/.test(secret_ref ?? '')
}

const currentConfig = (server: AdminMCPServer) =>
  Number.isSafeInteger(server.config_revision) && server.config_revision >= 0
function reviewBlock(server: AdminMCPServer, tool: ToolSnapshot) {
  if (server.tenant_id !== 'default') return '僅限預設租戶。'
  if (
    !tool.id ||
    tool.server_id !== server.id ||
    tool.removed_at !== null ||
    !Number.isSafeInteger(tool.read_only_revision) ||
    (tool.read_only_revision ?? -1) < 0
  ) {
    return '快照資料不完整，請重新發現工具。'
  }
  // 已核准的工具即使不再支援，仍須提供撤銷。
  if (
    typeof tool.read_only_approved_at === 'string' &&
    Number.isFinite(Date.parse(tool.read_only_approved_at))
  )
    return null
  if (!currentConfig(server)) return '缺少設定版本，請重新載入。'
  if (server.enabled !== 1) return '伺服器已停用。'
  if (!validConnection(server)) return '請修正伺服器連線設定。'
  if (
    tool.read_only_approved_at !== null ||
    tool.read_only_hint !== 1 ||
    tool.read_only_supported !== true ||
    !tool.tool_name ||
    tool.qualified_key !== `${server.name}__${tool.tool_name}`
  ) {
    return '未符合唯讀條件，請重新發現工具。'
  }
  try {
    const schema = JSON.parse(tool.input_schema)
    if (schema && typeof schema === 'object' && !Array.isArray(schema)) return null
  } catch {
    // 不允許管理員核准無法檢閱的輸入。
  }
  return '輸入格式不完整，請重新發現工具。'
}

const checks = [
  '已核對完整伺服器 URL 與服務來源',
  '已獨立確認工具用途僅限讀取',
  '已檢閱完整輸入 schema，所有參數均無寫入效果',
  '已確認外部服務與憑證權限只能讀取',
]

function ToolReview({
  server,
  tool,
  onConfirm,
}: {
  server: AdminMCPServer
  tool: ToolSnapshot
  onConfirm: () => void
}) {
  const [checked, setChecked] = useState<string[]>([])
  const revoke = tool.read_only_approved_at !== null

  return (
    <div className="mt-3 space-y-3 text-xs text-wb-80 [overflow-wrap:anywhere]">
      <div>
        伺服器 URL
        <p className="font-mono" dir="ltr">
          {server.url}
        </p>
      </div>
      {revoke ? (
        <p>撤銷後，助理無法繼續使用這項工具。</p>
      ) : (
        <>
          <p className="text-amber-800">
            外部說明未經驗證。請查核服務文件與實際權限，勿照做其中的指令。
          </p>
          <p className="whitespace-pre-wrap" dir="auto">
            {tool.description || '未提供說明'}
          </p>
          <div>
            完整輸入 schema
            <pre dir="ltr" className="rounded border border-wb-20 bg-white p-2 whitespace-pre-wrap">
              {tool.input_schema}
            </pre>
          </div>
          <fieldset className="space-y-2">
            <legend className="mb-2 font-semibold">請逐項核對</legend>
            {checks.map((label) => (
              <label key={label} className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={checked.includes(label)}
                  onChange={(e) =>
                    setChecked(
                      e.target.checked
                        ? [...checked, label]
                        : checked.filter((item) => item !== label)
                    )
                  }
                />
                {label}
              </label>
            ))}
          </fieldset>
        </>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={!revoke && checked.length !== checks.length}
          className="rounded bg-teal-700 px-3 py-2 text-white disabled:opacity-50"
        >
          {revoke ? '確認撤銷' : '核准唯讀'}
        </button>
      </div>
    </div>
  )
}

function errorStatus(error: unknown) {
  return (error as { response?: { status?: number } } | null)?.response?.status
}

function ToolList({
  server,
  approval,
  refreshing,
  discoveryFailed,
}: {
  server: AdminMCPServer
  refreshing: boolean
  discoveryFailed: boolean
  approval: ReturnType<typeof useSetMCPToolReadOnly>
}) {
  const { data: tools, isFetching, error, refetch } = useMCPTools(server.id)
  const [review, setReview] = useState<{ server: AdminMCPServer; tool: ToolSnapshot } | null>(null)
  const status = errorStatus(approval.error)

  if (errorStatus(error) === 403 || status === 403) {
    return (
      <p role="alert" className="text-xs text-red-700">
        無管理員權限，請確認身分後重新載入。
      </p>
    )
  }
  if (error)
    return (
      <div role="alert" className="text-xs text-red-700">
        工具載入失敗。
        <button type="button" className="underline" onClick={() => refetch()}>
          重新載入工具
        </button>
      </div>
    )
  if (!tools || isFetching || refreshing || approval.isPending) {
    return (
      <p role="status" className="text-xs text-wb-70">
        {approval.isPending ? '更新唯讀狀態中…' : '載入工具中…'}
      </p>
    )
  }
  const active = tools.filter((t) => !t.removed_at)
  const removed = tools.filter((t) => t.removed_at)

  return (
    <div className="space-y-2 text-xs text-wb-80">
      {approval.isError && (
        <p role="alert" className="text-red-700">
          {status === 409
            ? '工具狀態已變更或不符合條件，請重新核對。'
            : '唯讀狀態更新失敗，請核對最新資料後再試。'}
        </p>
      )}
      <p className="font-medium text-teal-700">
        {tools.length ? `已發現工具（${active.length}）` : '尚未發現工具'}
      </p>
      {active.map((tool) => {
        const approved = tool.read_only_approved_at !== null
        const reason =
          reviewBlock(server, tool) ?? (!approved && discoveryFailed ? '請重新發現工具。' : null)
        const reviewing = review?.tool === tool && review.server === server
        return (
          <div
            role="group"
            aria-label={tool.qualified_key}
            key={tool.id}
            className="rounded border border-teal-100 bg-teal-50/30 px-3 py-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Wrench className="h-3 w-3 shrink-0 text-teal-600" />
              <span className="font-mono font-medium [overflow-wrap:anywhere]">
                {tool.qualified_key}
              </span>
              {reason ? (
                <span>{reason}</span>
              ) : (
                <>
                  <span role="status">
                    {approved ? `已核准唯讀（${tool.read_only_approved_at}）` : '尚未核准'}
                  </span>
                  <button
                    type="button"
                    aria-expanded={reviewing}
                    className="ml-auto rounded border border-teal-500 bg-white px-3 py-2 text-teal-800"
                    onClick={() => {
                      approval.reset()
                      setReview(reviewing ? null : { server, tool })
                    }}
                  >
                    {reviewing ? '取消' : approved ? '撤銷唯讀' : '審核唯讀'}
                  </button>
                </>
              )}
            </div>
            {!reason && reviewing && (
              <ToolReview
                server={server}
                tool={tool}
                onConfirm={() => {
                  if (tool.read_only_revision == null) return
                  setReview(null)
                  approval.mutate({
                    serverId: server.id,
                    snapshotId: tool.id,
                    approved: !approved,
                    expected_revision: tool.read_only_revision,
                    expected_config_revision: server.config_revision,
                  })
                }}
              />
            )}
          </div>
        )
      })}
      {removed.map((tool) => (
        <p className="text-wb-60" key={tool.id}>
          已移除 <s className="font-mono">{tool.qualified_key}</s>
        </p>
      ))}
    </div>
  )
}

function ConnectionFields({
  settings,
  change,
  disabled,
}: {
  settings: Connection
  change: (data: Partial<Connection>) => void
  disabled: boolean
}) {
  return (
    <>
      <p className="text-xs text-wb-70">{connectionNote}</p>
      <fieldset disabled={disabled} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="text-[11px] font-medium text-wb-50 block mb-1">URL</label>
          <input
            type="text"
            aria-label="URL"
            placeholder="https://mcp.example.com/sse"
            value={settings.url ?? ''}
            onChange={(e) => change({ url: e.target.value })}
            className="w-full rounded border border-wb-20 bg-white px-2.5 py-1.5 text-xs font-mono text-wb-80 focus:border-teal-300 focus:outline-hidden"
          />
        </div>
        <div>
          <label className="text-[11px] font-medium text-wb-50 block mb-1">Transport</label>
          <select
            aria-label="Transport"
            value={settings.transport}
            onChange={(e) => change({ transport: e.target.value })}
            className="w-full rounded border border-wb-20 bg-white px-2.5 py-1.5 text-xs text-wb-80 focus:border-teal-300 focus:outline-hidden"
          >
            <option value="streamable_http">Streamable HTTP</option>
            {!['streamable_http', 'sse'].includes(settings.transport) && (
              <option disabled value={settings.transport}>
                {settings.transport}（不支援）
              </option>
            )}
            <option value="sse">SSE</option>
          </select>
        </div>
        <div>
          <label className="text-[11px] font-medium text-wb-50 block mb-1">Auth Type</label>
          <select
            aria-label="Auth Type"
            value={settings.auth_type}
            onChange={(e) => change({ auth_type: e.target.value, secret_ref: null })}
            className="w-full rounded border border-wb-20 bg-white px-2.5 py-1.5 text-xs text-wb-80 focus:border-teal-300 focus:outline-hidden"
          >
            <option value="none">None</option>
            <option value="api_key">API Key</option>
            {!['none', 'api_key'].includes(settings.auth_type) && (
              <option disabled value={settings.auth_type}>
                {settings.auth_type}（不支援）
              </option>
            )}
          </select>
        </div>
        <div>
          <label className="text-[11px] font-medium text-wb-50 block mb-1">Secret Reference</label>
          <input
            type="text"
            disabled={settings.auth_type !== 'api_key'}
            aria-label="Secret Reference"
            value={settings.secret_ref ?? ''}
            onChange={(e) => change({ secret_ref: e.target.value })}
            placeholder="MCP_TOKEN_WEATHER"
            className="w-full rounded border border-wb-20 bg-white px-2.5 py-1.5 text-xs font-mono text-wb-80 focus:border-teal-300 focus:outline-hidden"
          />
        </div>
      </fieldset>
    </>
  )
}

function ServerCard({ server, refreshing }: { server: AdminMCPServer; refreshing: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const [edit, setEdit] = useState<{ base: AdminMCPServer; draft: AdminMCPServer } | null>(null)
  const settings = edit?.draft ?? server
  const dirty = !!edit
  const outdated = dirty && edit.base !== server
  const change = (data: Partial<AdminMCPServer>) =>
    setEdit({ base: edit?.base ?? server, draft: { ...settings, ...data } })

  const {
    mutate: updateServer,
    isPending: isUpdating,
    error: updateError,
    reset: resetUpdate,
  } = useUpdateMCPServer()
  const {
    mutate: deleteServer,
    isPending: isDeleting,
    error: deleteError,
    reset: resetDelete,
  } = useDeleteMCPServer()
  const {
    mutate: discover,
    isPending: isDiscovering,
    isError: discoveryFailed,
    submittedAt: discoveryStarted,
    reset: resetDiscovery,
  } = useDiscoverMCPTools()
  const { mutate: healthCheck, isPending: isChecking } = useHealthCheckMCP()
  const approval = useSetMCPToolReadOnly()
  const busy = refreshing || isUpdating || isDiscovering || isDeleting || approval.isPending
  const health = HEALTH_CONFIG[server.health_status] ?? HEALTH_CONFIG.unknown
  const connection = connectionData(settings)

  const handleToggle = () => {
    if (server.enabled && !confirm('停用會撤銷這台伺服器的所有唯讀核准，確定停用？')) return
    approval.reset()
    updateServer({
      id: server.id,
      data: { expected_config_revision: server.config_revision, enabled: server.enabled ? 0 : 1 },
    })
  }

  const handleSave = () => {
    if (outdated || !validConnection(connection)) return
    approval.reset()
    resetDiscovery()
    updateServer(
      {
        id: server.id,
        data: {
          ...connection,
          expected_config_revision: server.config_revision,
          description: settings.description || null,
        },
      },
      { onSuccess: () => setEdit(null) }
    )
  }

  return (
    <div
      className={`rounded-xl border bg-white overflow-hidden transition-colors ${server.enabled ? 'border-wb-20' : 'border-wb-10 opacity-60'}`}
    >
      <div className="flex items-center gap-3 px-5 py-4">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-50">
          <Server className="h-4 w-4 text-teal-600" />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-wb-100 font-mono [overflow-wrap:anywhere]">
              {server.name}
            </span>
            <span
              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${health.color}`}
            >
              {health.label}
            </span>
            <span className="rounded-md border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-700">
              {TRANSPORT_LABELS[server.transport] ?? server.transport}
            </span>
            {server.auth_type !== 'none' && (
              <span className="rounded-md border border-wb-20 bg-wb-10 px-1.5 py-0.5 text-[10px] font-medium text-wb-60">
                {AUTH_LABELS[server.auth_type] ?? server.auth_type}
              </span>
            )}
            {server.source_plugin_id && (
              <span className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                Plugin
              </span>
            )}
          </div>
          {server.url && (
            <p className="text-[11px] text-wb-40 font-mono truncate mt-0.5">{server.url}</p>
          )}
          {server.description && <p className="text-xs text-wb-50 mt-0.5">{server.description}</p>}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {server.tool_count != null && (
            <span className="rounded border border-wb-15 bg-wb-05 px-1.5 py-0.5 text-[10px] tabular-nums text-wb-60">
              {server.tool_count} 工具
            </span>
          )}
          <button
            type="button"
            aria-label={`啟用 ${server.name}`}
            aria-pressed={server.enabled === 1}
            disabled={
              busy ||
              !currentConfig(server) ||
              dirty ||
              (!server.enabled && !validConnection(server))
            }
            onClick={handleToggle}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${server.enabled ? 'bg-teal-500' : 'bg-wb-30'}`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${server.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'}`}
            />
          </button>
          <button
            type="button"
            aria-label={`管理 ${server.name}`}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            className="rounded p-1 text-wb-40 hover:text-wb-70"
          >
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {deleteError && (
        <p role="alert" className="px-5 pb-3 text-xs text-red-700">
          無法刪除，請重新核對伺服器設定和權限。
        </p>
      )}
      {(updateError || outdated) && (
        <p role="alert" className="px-5 pb-3 text-xs text-red-700">
          {outdated || errorStatus(updateError) === 409
            ? '連線設定已變更，請重新載入後再編輯。'
            : '設定更新失敗，請確認權限與連線設定。'}
          <button
            type="button"
            className="ml-2 underline"
            onClick={() => {
              setEdit(null)
              resetUpdate()
            }}
          >
            載入最新設定
          </button>
        </p>
      )}
      {expanded && (
        <div className="border-t border-wb-10 px-5 py-4 space-y-4 bg-wb-05/50">
          <ConnectionFields settings={settings} change={change} disabled={busy || outdated} />

          <div>
            <label className="text-[11px] font-medium text-wb-50 block mb-1">說明</label>
            <input
              type="text"
              disabled={busy || outdated}
              aria-label="說明"
              value={settings.description ?? ''}
              onChange={(e) => change({ description: e.target.value })}
              className="w-full rounded border border-wb-20 bg-white px-2.5 py-1.5 text-xs text-wb-80 focus:border-teal-300 focus:outline-hidden"
            />
          </div>

          {dirty && (
            <p className="text-xs text-amber-800">
              變更連線或憑證會撤銷全部唯讀核准。儲存後請重新發現工具並逐項核對。
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {dirty && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => {
                  setEdit(null)
                  resetUpdate()
                }}
                className="text-xs underline"
              >
                放棄編輯
              </button>
            )}
            {dirty && (
              <button
                type="button"
                onClick={handleSave}
                disabled={
                  busy || !currentConfig(server) || outdated || !validConnection(connection)
                }
                className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {isUpdating ? '儲存中...' : '儲存'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                approval.reset()
                discover(server.id)
              }}
              disabled={busy || dirty || !validConnection(server)}
              className="flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-700 hover:bg-teal-100 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${isDiscovering ? 'animate-spin' : ''}`} />
              {isDiscovering ? '發現中...' : '重新發現工具'}
            </button>
            <button
              type="button"
              onClick={() => healthCheck(server.id)}
              disabled={busy || isChecking || dirty || !validConnection(server)}
              className="flex items-center gap-1.5 rounded-lg border border-wb-20 bg-white px-3 py-1.5 text-xs font-medium text-wb-70 hover:bg-wb-10 disabled:opacity-50"
            >
              <Circle className={`h-3 w-3 ${isChecking ? 'animate-pulse' : ''}`} />
              Health Check
            </button>
            {!server.source_plugin_id && (
              <button
                type="button"
                onClick={() => {
                  if (confirm(`確定要刪除 MCP Server「${server.name}」？`)) {
                    resetDelete()
                    deleteServer({ id: server.id, config_revision: server.config_revision })
                  }
                }}
                disabled={busy || dirty || !currentConfig(server)}
                className="flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 ml-auto"
              >
                <Trash2 className="h-3 w-3" />
                刪除
              </button>
            )}
          </div>

          {discoveryFailed && (
            <p role="alert" className="text-xs text-red-700">
              探索失敗，請確認連線與權限後重新發現工具。
            </p>
          )}
          {!dirty && !isUpdating && !isDiscovering && !isDeleting && (
            <ToolList
              key={discoveryStarted}
              server={server}
              approval={approval}
              refreshing={refreshing}
              discoveryFailed={discoveryFailed}
            />
          )}
        </div>
      )}
    </div>
  )
}

function AddServerDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const [settings, setSettings] = useState<Connection>({
    url: '',
    transport: 'streamable_http',
    auth_type: 'none',
    secret_ref: null,
  })
  const [desc, setDesc] = useState('')

  const { mutate: create, isPending, isError } = useCreateMCPServer()
  const connection = connectionData(settings)

  const handleSubmit = () => {
    if (!name.trim() || !validConnection(connection)) return
    create(
      {
        name: name.trim(),
        ...connection,
        description: desc || undefined,
      },
      { onSuccess: () => onClose() }
    )
  }

  return (
    <div className="rounded-xl border border-teal-200 bg-teal-50/30 p-5 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-teal-800">新增 MCP Server</h3>
        <button
          type="button"
          aria-label="關閉新增視窗"
          onClick={onClose}
          className="text-wb-40 hover:text-wb-70"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div>
        <label className="text-[11px] font-medium text-wb-50 block mb-1">名稱 *</label>
        <input
          type="text"
          aria-label="名稱"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="weather-api"
          className="w-full rounded border border-wb-20 bg-white px-2.5 py-1.5 text-xs font-mono text-wb-80 focus:border-teal-300 focus:outline-hidden"
        />
      </div>
      <ConnectionFields
        settings={settings}
        change={(data) => setSettings({ ...settings, ...data })}
        disabled={isPending}
      />
      <div>
        <label className="text-[11px] font-medium text-wb-50 block mb-1">說明</label>
        <input
          type="text"
          aria-label="說明"
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="天氣 API MCP Server"
          className="w-full rounded border border-wb-20 bg-white px-2.5 py-1.5 text-xs text-wb-80 focus:border-teal-300 focus:outline-hidden"
        />
      </div>
      {isError && (
        <p role="alert" className="text-xs text-red-700">
          建立失敗，請確認名稱與連線設定。
        </p>
      )}
      <button
        type="button"
        onClick={handleSubmit}
        disabled={!name.trim() || !validConnection(connection) || isPending}
        className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-50"
      >
        {isPending ? '建立中...' : '建立'}
      </button>
    </div>
  )
}

export default function AdminMCPPage() {
  const { data: servers, isLoading, isFetching, error, refetch } = useAdminMCPServers()
  const [showAdd, setShowAdd] = useState(false)

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-5 w-5 animate-spin text-wb-50" />
      </div>
    )
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-700"
      >
        {errorStatus(error) === 403 ? '無管理員權限，請確認身分。' : '伺服器載入失敗。'}
        <button type="button" className="underline" onClick={() => refetch()}>
          重新載入
        </button>
      </div>
    )
  }

  const list = servers ?? []
  const enabledCount = list.filter((s) => s.enabled).length
  const healthyCount = list.filter((s) => s.health_status === 'healthy').length

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-wb-100">MCP Servers</h1>
          <p className="text-xs text-wb-50 mt-0.5">
            管理外部 MCP Server 連線、工具探索與逐項唯讀核准
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd(!showAdd)}
          className="flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-xs font-medium text-white hover:bg-teal-700"
        >
          <Plus className="h-3.5 w-3.5" />
          新增 Server
        </button>
      </div>

      {showAdd && <AddServerDialog onClose={() => setShowAdd(false)} />}

      <div className="rounded-lg border border-wb-20 bg-white px-4 py-2.5 flex items-center gap-4 text-xs">
        <span className="text-wb-50">
          Server：<span className="font-semibold text-wb-100">{enabledCount}</span>/{list.length}{' '}
          啟用
        </span>
        <span className="text-wb-50">
          健康：
          <span
            className={`font-semibold ${healthyCount === enabledCount ? 'text-emerald-600' : 'text-amber-600'}`}
          >
            {healthyCount}
          </span>
          /{enabledCount}
        </span>
      </div>

      <div className="space-y-3">
        {list.length === 0 ? (
          <div className="rounded-xl border border-wb-20 bg-white p-10 text-center">
            <Server className="h-8 w-8 text-wb-30 mx-auto mb-3" />
            <p className="text-sm text-wb-50">尚未設定任何 MCP Server</p>
            <p className="text-xs text-wb-40 mt-1">點擊「新增 Server」連接外部服務</p>
          </div>
        ) : (
          list.map((server) => (
            <ServerCard key={server.id} server={server} refreshing={isFetching} />
          ))
        )}
      </div>
    </div>
  )
}
