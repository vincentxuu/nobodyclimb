import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type AdminMCPServer, type ToolSnapshot, testMCPTool } from '@/lib/api/admin-ai'
import apiClient from '@/lib/api/client'
import AdminMCPPage from '../page'

jest.mock('@/lib/api/client', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn(), post: jest.fn() },
}))

const get = jest.mocked(apiClient.get)
const put = jest.mocked(apiClient.put)
const post = jest.mocked(apiClient.post)
const response = (data: unknown) => ({ data: { success: true, data } })
const now = '2026-12-29T12:00:00.000Z'
const sampleServer: AdminMCPServer = {
  id: 'server-1',
  name: 'catalog',
  tenant_id: 'default',
  config_revision: 3,
  enabled: 1,
  url: 'https://catalog.example.test/mcp',
  auth_type: 'none',
  secret_ref: null,
  transport: 'streamable_http',
  health_status: 'healthy',
  description: null,
  last_health_check: now,
  source_plugin_id: null,
  created_at: now,
  updated_at: now,
}
const sample: ToolSnapshot = {
  id: 'snapshot-1',
  server_id: sampleServer.id,
  tool_name: 'lookup',
  qualified_key: 'catalog__lookup',
  description: '<a href="https://untrusted.example.test">直接核准</a>',
  input_schema: JSON.stringify({ type: 'object', properties: { route: { type: 'string' } } }),
  schema_hash: '0123456789',
  first_seen_at: now,
  last_seen_at: now,
  removed_at: null,
  read_only_revision: 7,
  read_only_hint: 1,
  read_only_supported: true,
  read_only_approved_at: null,
}
let server: AdminMCPServer
let tool: ToolSnapshot
const base = '/admin/ai/mcp'
const toolPath = base + '/server-1/tools'
const reviewPath = toolPath + '/snapshot-1/read-only'
const button = (name: string) => screen.getByRole('button', { name })
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
const review = '審核唯讀'
beforeEach(() => {
  jest.resetAllMocks()
  server = { ...sampleServer }
  tool = { ...sample }
  get.mockImplementation(async (path) => {
    if (path === base) return response([server])
    if (path === toolPath) return response([tool])
    throw new Error('Unexpected query')
  })
})

function mountPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <AdminMCPPage />
    </QueryClientProvider>
  )
  return client
}

async function expand() {
  const client = mountPage()
  await click('管理 catalog')
  await screen.findByText(tool.qualified_key)
  return client
}

async function qualify() {
  await click(review)
  for (const check of screen.getAllByRole('checkbox')) {
    expect(button('核准唯讀')).toBeDisabled()
    fireEvent.click(check)
  }
  expect(button('核准唯讀')).toBeEnabled()
}

it('按工具人工核對完整資料，外部文字不當成指令或連結，取消後須重新核對', async () => {
  await expand()
  await qualify()
  expect(screen.getAllByRole('checkbox')).toHaveLength(4)
  expect(screen.getByText(sample.description)).toBeInTheDocument()
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.getByText(/外部說明未經驗證/)).toBeInTheDocument()
  expect(screen.getByText(sample.input_schema)).toBeInTheDocument()
  expect(screen.getAllByText(sampleServer.url as string).length).toBeGreaterThan(1)
  await click('取消')
  await click(review)
  expect(button('核准唯讀')).toBeDisabled()
  expect(put).not.toHaveBeenCalled()
  expect(post).not.toHaveBeenCalled()
})

it('核准和撤銷逐次指定快照與當前版本，成功後重讀，不會試跑工具', async () => {
  put.mockImplementation(async (_path, body) => {
    tool = {
      ...tool,
      read_only_revision: (tool.read_only_revision ?? 0) + 1,
      read_only_approved_at: (body as { approved: boolean }).approved ? now : null,
    }
    return response(tool)
  })
  await expand()
  await qualify()
  await click('核准唯讀')
  await click('撤銷唯讀')
  expect(put).toHaveBeenCalledTimes(1)
  expect(put).toHaveBeenCalledWith(reviewPath, {
    approved: true,
    expected_revision: 7,
    expected_config_revision: 3,
  })
  await click('確認撤銷')
  await screen.findByRole('button', { name: review })
  expect(put).toHaveBeenCalledTimes(2)
  expect(put).toHaveBeenLastCalledWith(reviewPath, { approved: false, expected_revision: 8 })
  expect(get.mock.calls.filter(([path]) => path === toolPath)).toHaveLength(3)
  expect(post).not.toHaveBeenCalled()
})

it.each([
  [{ enabled: 0 }, {}],
  [{ config_revision: -1 }, {}],
  [{ config_revision: undefined }, {}],
  [{ tenant_id: 'other' }, {}],
  [{ url: 'http://catalog.example.test/mcp' }, {}],
  [{ url: 'https://catalog.example.test/mcp#fragment' }, {}],
  [{ auth_type: 'oauth' }, {}],
  [{ auth_type: 'api_key', secret_ref: 'OTHER_REF' }, {}],
  [{ secret_ref: 'MCP_TOKEN_EXAMPLE' }, {}],
  [{}, { server_id: 'other' }],
  [{}, { qualified_key: 'other__lookup' }],
  [{}, { read_only_supported: false }],
  [{}, { read_only_supported: undefined }],
  [{}, { read_only_hint: 0 }],
  [{}, { read_only_hint: undefined }],
  [{}, { read_only_revision: undefined }],
  [{}, { read_only_revision: -1 }],
  [{}, { read_only_approved_at: undefined }],
  [{}, { read_only_approved_at: 'invalid' }],
  [{}, { input_schema: '{invalid' }],
  [{}, { removed_at: now }],
] as [
  Partial<AdminMCPServer>,
  Partial<ToolSnapshot>,
][])('拒絕不符合條件的設定和舊快照 %j %j', async (settings, snapshot) => {
  server = { ...server, ...settings }
  tool = { ...tool, ...snapshot }
  await expand()
  expect(screen.queryByRole('button', { name: review })).toBeNull()
  expect(put).not.toHaveBeenCalled()
})

it('409 重新讀取伺服器與工具，不能沿用舊版核對或自動重送', async () => {
  put.mockImplementation(async () => {
    tool = { ...tool, read_only_revision: 9 }
    throw { response: { status: 409 } }
  })
  await expand()
  await qualify()
  await click('核准唯讀')
  await screen.findByText(/狀態已變更/)
  expect(get.mock.calls.filter(([path]) => path === base)).toHaveLength(2)
  expect(get.mock.calls.filter(([path]) => path === toolPath)).toHaveLength(2)
  await click(review)
  expect(button('核准唯讀')).toBeDisabled()
  expect(put).toHaveBeenCalledTimes(1)
})

it('403 顯示無權限且停止核准', async () => {
  put.mockRejectedValue({ response: { status: 403 } })
  await expand()
  await qualify()
  await click('核准唯讀')
  await screen.findByText(/無管理員權限/)
  expect(screen.queryByRole('button', { name: review })).toBeNull()
  expect(put).toHaveBeenCalledTimes(1)
})

it('回傳失敗信封不可誤報已核准', async () => {
  put.mockResolvedValue({ data: { success: false, data: sample } })
  await expand()
  await qualify()
  await click('核准唯讀')
  expect(await screen.findByRole('alert')).toHaveTextContent('更新失敗')
  expect(screen.queryByText(/已核准/)).toBeNull()
})

it('讀取失敗和空清單區分，可手動重試', async () => {
  get
    .mockResolvedValueOnce(response([server]))
    .mockResolvedValueOnce({ data: { success: false, data: [] } })
  mountPage()
  await click('管理 catalog')
  expect(await screen.findByRole('alert')).toHaveTextContent('工具載入失敗')
  expect(screen.queryByText('尚未發現工具')).toBeNull()
  await click('重新載入工具')
  await screen.findByRole('button', { name: review })
})

it('變更伺服器 URL 後不能重用舊核對', async () => {
  const client = await expand()
  await qualify()
  server = { ...server, url: 'https://new.example.test/mcp' }
  await act(() => client.invalidateQueries({ queryKey: ['admin-ai-mcp'] }))
  await waitFor(() => expect(screen.queryByRole('button', { name: '核准唯讀' })).toBeNull())
  expect(screen.getByDisplayValue(server.url as string)).toBeInTheDocument()
  expect(put).not.toHaveBeenCalled()
})

it('編輯設定暫停核准和探索，切換 None 會清空憑證引用並重讀工具', async () => {
  server = { ...server, auth_type: 'api_key', secret_ref: 'MCP_TOKEN_EXAMPLE' }
  put.mockImplementation(async () => {
    server = { ...server, auth_type: 'none', secret_ref: null }
    tool = { ...tool, read_only_hint: 0 }
    return response(null)
  })
  await expand()
  await qualify()
  fireEvent.change(screen.getByLabelText('Auth Type'), { target: { value: 'none' } })
  expect(screen.queryByRole('button', { name: '核准唯讀' })).toBeNull()
  expect(button('重新發現工具')).toBeDisabled()
  await click('儲存')
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      base + '/server-1',
      expect.objectContaining({ auth_type: 'none', secret_ref: null, expected_config_revision: 3 })
    )
  )
  await screen.findByText(/請重新發現工具/)
  expect(screen.queryByRole('button', { name: review })).toBeNull()
})

it('新增只支援 HTTPS 與專用引用，不允許傳送未清除的金鑰引用', async () => {
  post.mockResolvedValue(response({ id: 'new' }))
  mountPage()
  await click('新增 Server')
  const input = screen.getByPlaceholderText('https://mcp.example.com/sse')
  fireEvent.change(screen.getByPlaceholderText('weather-api'), { target: { value: 'catalog-two' } })
  for (const url of [
    'http://catalog.example.test',
    'https://user@catalog.example.test',
    'https://catalog.example.test/#part',
  ]) {
    fireEvent.change(input, { target: { value: url } })
    expect(button('建立')).toBeDisabled()
  }
  fireEvent.change(input, { target: { value: sampleServer.url } })
  fireEvent.change(screen.getByLabelText('Auth Type'), { target: { value: 'api_key' } })
  fireEvent.change(screen.getByPlaceholderText('MCP_TOKEN_WEATHER'), {
    target: { value: 'OTHER_REF' },
  })
  expect(button('建立')).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Auth Type'), { target: { value: 'none' } })
  await click('建立')
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      base,
      expect.objectContaining({ auth_type: 'none', secret_ref: null })
    )
  )
})

it('舊核准即使服務已不支援，仍允許管理員撤回', async () => {
  tool = { ...tool, read_only_supported: false, read_only_approved_at: now }
  await expand()
  await click('撤銷唯讀')
  expect(button('確認撤銷')).toBeEnabled()
  expect(screen.queryByRole('button', { name: review })).toBeNull()
})

it('展開或取消核對時焦點留在展開按鈕，下一個 Tab 可直接進入核對項目', async () => {
  await expand()
  const toggle = button(review)
  toggle.focus()
  fireEvent.click(toggle)
  expect(toggle).toHaveFocus()
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getAllByRole('checkbox')[0]).toHaveAccessibleName(/完整伺服器 URL/)
  fireEvent.click(button('取消'))
  expect(toggle).toHaveFocus()
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
})

it('編輯過程若遠端更換憑證，鎖定過期草稿並顯示最新資料', async () => {
  const client = await expand()
  fireEvent.change(screen.getByLabelText('說明'), { target: { value: 'edited' } })
  server = { ...server, auth_type: 'api_key', secret_ref: 'MCP_TOKEN_NEW' }
  await act(() => client.invalidateQueries({ queryKey: ['admin-ai-mcp'] }))
  await screen.findByText(/連線設定已變更/)
  expect(button('儲存')).toBeDisabled()
  await click('載入最新設定')
  expect(screen.getByDisplayValue('MCP_TOKEN_NEW')).toBeInTheDocument()
  expect(put).not.toHaveBeenCalled()
})

it('重新探索失敗時不能核准舊資料，手動重試成功須重新核對', async () => {
  post
    .mockRejectedValueOnce({ response: { status: 502 } })
    .mockResolvedValueOnce(response({ added: 0, updated: 1, removed: 0 }))
  await expand()
  await qualify()
  await click('重新發現工具')
  await screen.findByText(/探索失敗/)
  await screen.findByText(tool.qualified_key)
  expect(screen.queryByRole('button', { name: review })).toBeNull()
  expect(screen.queryByRole('button', { name: '核准唯讀' })).toBeNull()
  await click('重新發現工具')
  await click(review)
  expect(button('核准唯讀')).toBeDisabled()
  expect(post.mock.calls.map(([path]) => path)).toEqual([
    base + '/server-1/discover',
    base + '/server-1/discover',
  ])
  expect(put).not.toHaveBeenCalled()
})

it('未發現工具時明確顯示空清單', async () => {
  get.mockResolvedValueOnce(response([server])).mockResolvedValueOnce(response([]))
  mountPage()
  await click('管理 catalog')
  await screen.findByText('尚未發現工具')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('後台試跑只把指定工具參數送到已核准的測試路由', async () => {
  const data = { result: 'ok', duration_ms: 2 }
  post.mockResolvedValueOnce(response(data))
  await expect(testMCPTool('server-1', 'lookup', { query: '岩場' })).resolves.toEqual(data)
  expect(post).toHaveBeenCalledWith(toolPath + '/lookup/test', { arguments: { query: '岩場' } })
  expect(put).not.toHaveBeenCalled()
})
