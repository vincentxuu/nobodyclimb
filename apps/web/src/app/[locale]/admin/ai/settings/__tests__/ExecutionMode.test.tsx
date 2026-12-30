import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { askAI } from '@/lib/api/ai'
import apiClient from '@/lib/api/client'
import AgentPage from '../../agent/page'
import AdminAISettingsPage from '../page'

jest.mock('@/lib/api/client', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn() },
}))
jest.mock('@/lib/api/ai', () => ({ askAI: jest.fn() }))
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }))

const get = jest.mocked(apiClient.get)
const put = jest.mocked(apiClient.put)
const ask = jest.mocked(askAI)
const path = '/admin/ai/config'
const response = (data: unknown) => ({ data: { success: true, data } })
const button = (name: string) => screen.getByRole('button', { name })
const select = () => screen.getByRole('combobox', { name: /執行模式/ })

function mount(config: Record<string, string>, Page = AgentPage) {
  get.mockResolvedValue(response(config))
  put.mockImplementation(async (_path, patch) => {
    if (!patch || typeof patch !== 'object') throw new Error('預期設定物件')
    get.mockResolvedValue(response({ ...config, ...patch }))
    return response({})
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  jest.resetAllMocks()
})

it.each([
  [{}, 'pipeline'],
  [{ rag_strategy: 'react' }, 'agent'],
  [{ ai_mode: '', rag_strategy: 'react' }, 'agent'],
  [{ ai_mode: 'agent', rag_strategy: 'deep' }, 'agent'],
  [{ ai_mode: 'pipeline', rag_strategy: 'react' }, 'pipeline'],
  [{ ai_mode: 'other', rag_strategy: 'react' }, 'pipeline'],
] as const)('兩頁依後端優先順序顯示 %j，切換只寫入 ai_mode', async (config, mode) => {
  const settings = mount(config, AdminAISettingsPage)
  expect(await screen.findByRole('combobox', { name: '執行模式' })).toHaveValue(mode)
  expect(button('儲存設定')).toBeDisabled()
  expect(put).not.toHaveBeenCalled()
  settings.unmount()

  mount(config)
  const enable = mode === 'pipeline'
  fireEvent.click(await screen.findByRole('button', { name: enable ? '啟用 Agent' : '停用 Agent' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(path, { ai_mode: enable ? 'agent' : 'pipeline' })
  )
  expect(
    await screen.findByRole('button', { name: enable ? '停用 Agent' : '啟用 Agent' })
  ).toBeEnabled()
  expect(put).toHaveBeenCalledTimes(1)
})

it('舊設定沿用 react 時可預覽策略變更、捨棄或只儲存策略', async () => {
  mount({ rag_strategy: 'react' }, AdminAISettingsPage)
  fireEvent.click(await screen.findByRole('button', { name: /^RAG 策略/ }))
  const strategy = screen.getByRole('combobox', { name: /RAG 策略/ })
  expect(strategy).toHaveValue('react')
  expect(screen.getByRole('option', { name: /react/ })).toBeDisabled()
  fireEvent.change(strategy, { target: { value: 'deep' } })
  expect(select()).toHaveValue('pipeline')
  expect(screen.getByText(/已儲存.*Agent.*儲存後.*Pipeline/)).toBeInTheDocument()
  fireEvent.click(button('捨棄'))
  expect(select()).toHaveValue('agent')
  expect(strategy).toHaveValue('react')
  expect(put).not.toHaveBeenCalled()

  fireEvent.change(strategy, { target: { value: 'fast' } })
  fireEvent.click(button('儲存設定'))
  await waitFor(() => expect(put).toHaveBeenCalledWith(path, { rag_strategy: 'fast' }))
  await waitFor(() => expect(screen.getByText('已儲存')).toBeInTheDocument())
  expect(select()).toHaveValue('pipeline')
  expect(strategy).toHaveValue('fast')
})

it('缺少模式與策略時顯示真正預設，儲存失敗仍可捨棄草稿', async () => {
  mount({}, AdminAISettingsPage)
  fireEvent.click(await screen.findByRole('button', { name: /^RAG 策略/ }))
  expect(screen.getByRole('combobox', { name: /RAG 策略/ })).toHaveValue('baseline')
  expect(screen.queryByRole('option', { name: /react/ })).not.toBeInTheDocument()
  fireEvent.change(select(), { target: { value: 'agent' } })
  expect(put).not.toHaveBeenCalled()
  put.mockRejectedValueOnce(new Error('儲存測試失敗'))
  fireEvent.click(button('儲存設定'))
  expect(await screen.findByText('儲存測試失敗')).toBeInTheDocument()
  expect(put).toHaveBeenCalledWith(path, { ai_mode: 'agent' })
  expect(select()).toHaveValue('agent')
  fireEvent.click(button('捨棄'))
  expect(select()).toHaveValue('pipeline')
})

it.each([
  AgentPage,
  AdminAISettingsPage,
])('設定讀取失敗不提供修改按鈕，可重新載入', async (Page) => {
  get.mockRejectedValueOnce(new Error('offline'))
  mount({}, Page)
  expect(await screen.findByRole('alert')).toHaveTextContent('無法讀取 AI 設定')
  expect(
    screen.queryByRole('button', { name: /啟用 Agent|停用 Agent|儲存設定/ })
  ).not.toBeInTheDocument()
  fireEvent.click(button('重新載入'))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /啟用 Agent|儲存設定/ })).toBeInTheDocument()
  )
  expect(put).not.toHaveBeenCalled()
})

it('切換失敗保留原模式並提供回饋', async () => {
  mount({ ai_mode: 'pipeline' })
  put.mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(await screen.findByRole('button', { name: '啟用 Agent' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('切換失敗')
  expect(button('啟用 Agent')).toBeEnabled()
  expect(screen.queryByText('已套用')).not.toBeInTheDocument()
})

it('更新後等待重新讀取，避免重複切換', async () => {
  mount({ ai_mode: 'pipeline' })
  const toggle = await screen.findByRole('button', { name: '啟用 Agent' })
  let release!: () => void
  const refreshed = new Promise<void>((resolve) => {
    release = resolve
  })
  get.mockImplementationOnce(async () => {
    await refreshed
    return response({ ai_mode: 'agent' })
  })
  fireEvent.click(toggle)
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  expect(toggle).toBeDisabled()
  fireEvent.click(toggle)
  expect(put).toHaveBeenCalledTimes(1)
  release()
  expect(await screen.findByRole('button', { name: '停用 Agent' })).toBeEnabled()
})

it('設定已送出但重讀失敗，重試只重新載入，不重複寫入', async () => {
  mount({ ai_mode: 'pipeline' }, AdminAISettingsPage)
  const mode = await screen.findByRole('combobox', { name: '執行模式' })
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  get.mockImplementationOnce(async () => {
    await ready
    throw new Error('offline')
  })
  fireEvent.change(mode, { target: { value: 'agent' } })
  fireEvent.click(button('儲存設定'))
  await waitFor(() => expect(mode).toBeDisabled())
  expect(button('儲存設定')).toBeDisabled()
  expect(button('捨棄')).toBeDisabled()
  release()
  expect(await screen.findByRole('alert')).toHaveTextContent('無法讀取 AI 設定')
  expect(screen.queryByText('已儲存')).not.toBeInTheDocument()
  fireEvent.click(button('重新載入'))
  expect(await screen.findByRole('combobox', { name: '執行模式' })).toHaveValue('agent')
  expect(button('儲存設定')).toBeDisabled()
  expect(put).toHaveBeenCalledTimes(1)
})

it('後台問答只提供本人待確認清單入口，沒有卡片內容與操作票證', async () => {
  mount({ ai_mode: 'agent' })
  await screen.findByText('Agent 狀態')
  ask.mockResolvedValueOnce({
    answer: '已起草',
    query_id: '',
    sources: [],
    suggested_questions: [],
    drafts: [
      {
        id: 'd1',
        module: 'goals',
        operation_id: 'op1',
        approval_token: 'fixture-token',
        payload: { action: 'create', goal_type: 'grade', title: '測試草稿名稱', target: '5.11b' },
        expires_at: new Date(Date.now() + 60000).toISOString(),
      },
    ],
  })
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '起草' } })
  fireEvent.click(button('執行查詢'))
  expect(await screen.findByRole('link', { name: /目標草稿/ })).toHaveAttribute(
    'href',
    '/profile/goals'
  )
  expect(document.body.innerHTML).not.toMatch(/測試草稿名稱|fixture-token/)
  expect(put).not.toHaveBeenCalled()
})

it.each([
  'agent',
  'react',
  'baseline',
] as const)('查詢明細依該筆 %s 顯示，與設定頁當前模式無關', async (strategy) => {
  mount({ ai_mode: strategy === 'baseline' ? 'agent' : 'pipeline' })
  await screen.findByText('Agent 狀態')
  const usage = {
    agent: {
      cost_usd: 0.01,
      per_model_stats: [{ provider: 'local', model: 'demo', inputTokens: 21, outputTokens: 3 }],
    },
    react: {
      per_model_stats: [
        {
          provider: 'local',
          model: 'demo',
          prompt_tokens: 21,
          completion_tokens: 3,
          cost_twd: 0.32,
        },
      ],
    },
    baseline: {},
  }
  get.mockResolvedValueOnce(
    response({
      pipeline_trace: { strategy, turn_count: 2, tool_call_count: 1, ...usage[strategy] },
    })
  )
  ask.mockResolvedValueOnce({
    answer: '測試',
    query_id: 'query-1',
    suggested_questions: [],
    sources: [],
  })
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '測試問題' } })
  fireEvent.click(button('執行查詢'))
  await screen.findByText('執行 Trace')
  expect(get).toHaveBeenCalledWith('/admin/ai/logs/query-1')
  const link = screen.getByRole('link', { name: '完整日誌' })
  expect(link).toHaveAttribute('href', '/admin/ai/logs/query-1')
  expect(link.closest('button')).toBeNull()
  expect(screen.queryByRole('link', { name: /目標草稿/ })).not.toBeInTheDocument()
  if (strategy === 'baseline') {
    expect(screen.getByText('查詢類型')).toBeInTheDocument()
    expect(screen.queryByText('Tool 呼叫')).not.toBeInTheDocument()
  } else {
    expect(screen.getByText('工具執行次數').parentElement).toHaveTextContent('Tool 呼叫1')
    expect(
      screen.getByText(strategy === 'agent' ? '$0.010000 USD' : 'NT$0.3200')
    ).toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: /執行 Trace/ })
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('工具執行次數')).not.toBeInTheDocument()
  }
})

it('更新失敗後直接選回原值，清除原先錯誤', async () => {
  mount({ ai_mode: 'pipeline' }, AdminAISettingsPage)
  const mode = await screen.findByRole('combobox', { name: '執行模式' })
  fireEvent.change(mode, { target: { value: 'agent' } })
  put.mockRejectedValueOnce(new Error('本次更新失敗'))
  fireEvent.click(button('儲存設定'))
  await screen.findByText('本次更新失敗')
  fireEvent.change(mode, { target: { value: 'pipeline' } })
  expect(screen.queryByText('本次更新失敗')).not.toBeInTheDocument()
  expect(button('儲存設定')).toBeDisabled()
})

const fallback = '@cf/zai-org/glm-4.7-flash'
const oldModel = JSON.stringify({ orchestrator: { model: 'custom-model' } })
it.each([
  [{ react_models: 'null' }, fallback],
  [{ react_models: oldModel }, 'custom-model'],
  [{ agent_models: '{}', react_models: oldModel }, fallback],
  [
    { react_models: JSON.stringify({ orchestrator: { provider: 'github', model: 'retired' } }) },
    fallback,
  ],
  [
    {
      agent_models: JSON.stringify({
        orchestrator: { provider: 'opencode-go', model: 'judge-only' },
      }),
    },
    fallback,
  ],
] as const)('狀態與展開的編排模型遵循相同預設 %j', async (config, model) => {
  mount(config)
  await screen.findByText('Agent 狀態')
  expect(screen.getByTitle(model)).toHaveTextContent(model.split('/').pop()!)
  fireEvent.click(screen.getByRole('button', { name: /^模型設定/ }))
  expect(screen.getByRole('combobox', { name: 'Orchestrator 模型' })).toHaveValue(model)
  expect(put).not.toHaveBeenCalled()
})

it('輪次與預算採用後端實際數字並保留 Judge 專用預設', async () => {
  mount({
    agent_max_turns: '',
    react_max_turns: '9',
    react_token_budget: '0',
    agent_models: JSON.stringify({ judge: { provider: 'opencode-go' } }),
  })
  expect((await screen.findByText('最大 Turn 數')).parentElement).toHaveTextContent('最大 Turn 數3')
  expect(screen.getByText('Token 預算').parentElement).toHaveTextContent('Token 預算8000')
  fireEvent.click(screen.getByRole('button', { name: /^模型設定/ }))
  expect(screen.getByRole('textbox', { name: /Judge 模型 ID/ })).toHaveValue('jev-1.14')
})
