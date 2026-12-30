import type { GoalDraftCard, PendingGoalDraft } from '@nobodyclimb/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import apiClient from '@/lib/api/client'
import GoalsPage from '../page'

let mockUser: string | null
jest.mock('@/store/authStore', () => {
  const getState = () => ({
    status: mockUser ? 'signIn' : 'signOut',
    user: mockUser ? { id: mockUser } : null,
    isLoading: false,
  })
  return {
    useAuthStore: Object.assign(
      (selector: (s: ReturnType<typeof getState>) => unknown) => selector(getState()),
      { getState }
    ),
  }
})
jest.mock('@/lib/api/client', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}))
jest.mock(
  '@/components/profile/layout/ProfilePageLayout',
  () =>
    ({ children }: { children: React.ReactNode }) =>
      children
)
jest.mock('@/components/profile/ProfilePageTitle', () => () => null)
jest.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }))

// 此組驗證整合非串流回應；串流事件由 useChatSession.test.ts 覆蓋。
process.env.NEXT_PUBLIC_ENABLE_AI_STREAMING = 'false'
const { useChatSession } =
  require('@/hooks/useChatSession') as typeof import('@/hooks/useChatSession')

const row: PendingGoalDraft = {
  id: 'd1',
  recovery_id: 'a'.repeat(32),
  action: 'create',
  goal_title: '冬季計畫',
  expires_at: new Date(Date.now() + 60000).toISOString(),
}
const card: GoalDraftCard = {
  id: row.id,
  module: 'goals',
  operation_id: 'op',
  payload: { action: 'create', goal_type: 'grade', title: row.goal_title, target: '5.11' },
  approval_token: 'PRIVATE_APPROVAL',
  expires_at: row.expires_at,
}
const get = jest.mocked(apiClient.get)
const post = jest.mocked(apiClient.post)
const response = (data: unknown) => ({ data: { success: true, data } })
let rows: PendingGoalDraft[]
function setup(staleTime = 0) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime } } })
  const element = () => (
    <QueryClientProvider client={client}>
      <GoalsPage />
    </QueryClientProvider>
  )
  const view = render(element())
  return {
    client,
    switchTo: (owner: string | null) => {
      mockUser = owner
      view.rerender(element())
    },
  }
}
beforeEach(() => {
  jest.resetAllMocks()
  mockUser = 'alice'
  rows = [row]
  get.mockImplementation(async (path) =>
    response(path === '/goals/drafts' && mockUser === 'alice' ? rows : [])
  )
})
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))

it('清單只讀，明確續編後可修改、確認和復原，快取中沒有票證', async () => {
  const { client } = setup()
  await screen.findByText(/冬季計畫/)
  expect(get).toHaveBeenCalledWith('/goals', {
    params: { expected_user_id: 'alice', include_achieved: true },
  })
  expect(get).toHaveBeenCalledWith('/goals/drafts', {
    params: { expected_user_id: 'alice' },
    signal: expect.anything(),
  })
  expect(post).not.toHaveBeenCalled()
  expect(screen.getByText(/原本的卡片會失效/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '繼續編輯' })).toHaveAccessibleDescription(
    /未確認的修改不會帶過來/
  )
  post.mockResolvedValueOnce(response(card))
  await click('繼續編輯')
  const field = await screen.findByDisplayValue('5.11')
  expect(post).toHaveBeenCalledWith('/goals/drafts/d1/resume', {
    expected_user_id: 'alice',
    recovery_id: row.recovery_id,
  })
  fireEvent.change(field, { target: { value: '5.12' } })
  rows = []
  post.mockResolvedValueOnce(response({ goal_id: 'g1', undo_token: 'PRIVATE_UNDO' }))
  await click('確認')
  await screen.findByRole('button', { name: '復原' })
  expect(post).toHaveBeenCalledWith('/goals/drafts/d1/confirm', {
    approval_token: 'PRIVATE_APPROVAL',
    payload: { ...card.payload, target: '5.12' },
  })
  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.state)
    )
  ).not.toMatch(/PRIVATE/)
  expect(
    JSON.stringify(
      client
        .getMutationCache()
        .getAll()
        .map((q) => q.state)
    )
  ).not.toMatch(/PRIVATE/)
  post.mockResolvedValueOnce(response({}))
  await click('復原')
  await screen.findByText('已復原')
  expect(post).toHaveBeenCalledWith('/goals/drafts/d1/undo', { undo_token: 'PRIVATE_UNDO' })
})
it('放棄後重新整理清單且切換帳號後不顯示已開啟卡片', async () => {
  const { switchTo } = setup()
  post.mockResolvedValueOnce(response(card))
  await click('繼續編輯')
  await screen.findByDisplayValue('5.11')
  await waitFor(() =>
    expect(get.mock.calls.filter(([path]) => path === '/goals/drafts')).toHaveLength(2)
  )
  rows = []
  post.mockResolvedValueOnce(response({}))
  await click('放棄')
  await screen.findByText('已放棄')
  await waitFor(() =>
    expect(get.mock.calls.filter(([path]) => path === '/goals/drafts')).toHaveLength(3)
  )
  switchTo('bob')
  expect(screen.queryByDisplayValue('5.11')).toBeNull()
  expect(screen.queryByText('已放棄')).toBeNull()
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/goals/drafts', {
      params: { expected_user_id: 'bob' },
      signal: expect.anything(),
    })
  )
  switchTo(null)
  expect(screen.queryByText('新增目標')).toBeNull()
})
it('等待續編回應時換帳號，舊請求不可把卡片帶到新畫面', async () => {
  const { switchTo, client } = setup()
  let resolve!: (x: unknown) => void
  post.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r
      })
  )
  await click('繼續編輯')
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  switchTo('bob')
  await act(async () => resolve(response(card)))
  expect(screen.queryByDisplayValue('5.11')).toBeNull()
  expect(screen.queryByText(/冬季計畫/)).toBeNull()
  expect(client.getQueryState(['goals', 'bob'])).toBeDefined()
})
it.each([404, 409, 410])('續編衝突 %s 更新清單，不自動重送', async (status) => {
  setup()
  await screen.findByText(/冬季計畫/)
  rows = []
  post.mockRejectedValueOnce({ response: { status } })
  await click('繼續編輯')
  expect(await screen.findByRole('alert')).toHaveTextContent('這份草稿已過期或有變更')
  expect(screen.queryByText(/冬季計畫/)).toBeNull()
  expect(post).toHaveBeenCalledTimes(1)
})
it('不顯示到期項目，不接受識別碼不一致的票證', async () => {
  rows.push({
    ...row,
    id: 'expired',
    goal_title: '過期的卡片',
    expires_at: '2020-01-01T00:00:00.000Z',
  })
  setup()
  await screen.findByText(/冬季計畫/)
  expect(screen.queryByText(/過期的卡片/)).toBeNull()
  post.mockResolvedValueOnce(response({ ...card, id: 'other' }))
  await click('繼續編輯')
  expect(await screen.findByRole('alert')).toHaveTextContent('無法開啟草稿')
  expect(screen.queryByDisplayValue('5.11')).toBeNull()
})

async function submitManualGoal(action: string) {
  if (action === '新增') {
    await click('新增目標')
    fireEvent.change(screen.getByPlaceholderText('如：挑戰 5.12a'), { target: { value: '攀岩' } })
    fireEvent.change(screen.getByPlaceholderText('如：5.12a'), { target: { value: '5.13a' } })
    await click('建立目標')
  } else {
    fireEvent.click(await screen.findByTitle(action))
    fireEvent.click(await screen.findByText(action === '刪除' ? '刪除' : '達成'))
  }
}

it.each(['新增', '標記達成', '刪除'])('手動%s成功只使本人教練分析失效', async (action) => {
  const goal = {
    id: 'g1',
    user_id: 'alice',
    status: 'active',
    title: '挑戰',
    target: '5.12a',
    goal_type: 'grade',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  get.mockImplementation(async (path) => response(path === '/goals' ? [goal] : []))
  post.mockResolvedValue(response(goal))
  jest.mocked(apiClient.delete).mockResolvedValue(response({}))
  const { client } = setup()
  const alice = ['coaching-analysis', 'alice']
  const bob = ['coaching-analysis', 'bob']
  client.setQueryData(alice, {})
  client.setQueryData(bob, {})
  await submitManualGoal(action)
  await waitFor(() => expect(client.getQueryState(alice)?.isInvalidated).toBe(true))
  expect(client.getQueryState(bob)?.isInvalidated).toBe(false)
})

it('另一分頁換票後可在原頁重新續編，不會重送舊確認', async () => {
  setup()
  post.mockResolvedValueOnce(response(card))
  await click('繼續編輯')
  await screen.findByDisplayValue('5.11')
  rows = [{ ...row, recovery_id: 'b'.repeat(32) }]
  post.mockRejectedValueOnce({ response: { status: 404 } })
  await click('確認')
  const retry = await screen.findByRole('button', { name: '繼續編輯' })
  await waitFor(() => expect(retry).toBeEnabled())
  expect(screen.queryByDisplayValue('5.11')).toBeNull()
  expect(post).toHaveBeenCalledTimes(2)
  post.mockResolvedValueOnce(response({ ...card, approval_token: 'NEW_APPROVAL' }))
  fireEvent.click(retry)
  await screen.findByDisplayValue('5.11')
  expect(post).toHaveBeenLastCalledWith('/goals/drafts/d1/resume', {
    expected_user_id: 'alice',
    recovery_id: rows[0].recovery_id,
  })
  rows = []
  post.mockResolvedValueOnce(response({ goal_id: 'g1', undo_token: 'PRIVATE_UNDO' }))
  await click('確認')
  await screen.findByRole('button', { name: '復原' })
  expect(post).toHaveBeenLastCalledWith('/goals/drafts/d1/confirm', {
    approval_token: 'NEW_APPROVAL',
    payload: card.payload,
  })
})

it('正式目標讀取失敗時可獨立重試，不誤報空清單或影響草稿', async () => {
  let failed = true
  get.mockImplementation(async (path) => {
    if (path === '/goals/drafts') return response(rows)
    if (failed) throw new Error('HTTP 503')
    return response([])
  })
  setup()
  expect(await screen.findByRole('alert')).toHaveTextContent('無法載入攀岩目標')
  expect(screen.queryByText('還沒設定目標')).toBeNull()
  expect(await screen.findByRole('button', { name: '繼續編輯' })).toBeEnabled()
  failed = false
  await click('重新載入')
  await screen.findByText('還沒設定目標')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(get.mock.calls.filter(([path]) => path === '/goals')).toHaveLength(2)
  expect(get.mock.calls.filter(([path]) => path === '/goals/drafts')).toHaveLength(1)
})

it.each([
  false,
  true,
])('同頁聊天起草後即更新本人的待確認清單，舊讀取仍在進行中：%s', async (inFlight) => {
  let finishFirst!: () => void
  const firstRead = new Promise<void>((resolve) => {
    finishFirst = resolve
  })
  let initial = true
  get.mockImplementation(async (path) => {
    if (path !== '/goals/drafts') return response([])
    if (!initial) return response(rows)
    initial = false
    if (inFlight) await firstRead
    return response([])
  })
  const { client } = setup()
  const other = ['goals', 'bob', 'pending']
  client.setQueryData(other, [])
  await screen.findByText('還沒設定目標')
  expect(screen.queryByText(/冬季計畫/)).toBeNull()
  post
    .mockResolvedValueOnce(response({ id: 's1' }))
    .mockResolvedValueOnce(
      response({ answer: '請確認', sources: [], query_id: 'q1', drafts: [card] })
    )
  const chat = renderHook(() => useChatSession({ locale: 'zh', enabled: false }), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  act(() => chat.result.current.send('建立冬季計畫'))
  await screen.findByText(/冬季計畫/)
  await act(async () => finishFirst())
  expect(screen.getByRole('button', { name: '繼續編輯' })).toBeEnabled()
  expect(get.mock.calls.filter(([path]) => path === '/goals')).toHaveLength(1)
  expect(get.mock.calls.filter(([path]) => path === '/goals/drafts')).toHaveLength(2)
  expect(client.getQueryState(other)?.isInvalidated).toBe(false)
  expect(JSON.stringify(client.getQueriesData({}))).not.toContain('PRIVATE_APPROVAL')
})

it('拒絕混入其他帳號的正式目標，不在畫面或查詢快取留下內容', async () => {
  const other = {
    id: 'g-other',
    user_id: 'bob',
    goal_type: 'custom',
    title: '另一個帳號的私人目標',
    target: '另一個帳號的訓練內容',
    status: 'active',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
  get.mockImplementation(async (path) => response(path === '/goals' ? [other] : []))
  const { client } = setup()
  await waitFor(() => expect(client.getQueryState(['goals', 'alice'])?.fetchStatus).toBe('idle'))
  expect(screen.queryByText(other.title)).toBeNull()
  expect(client.getQueryData(['goals', 'alice'])).toBeUndefined()
  expect(await screen.findByRole('alert')).toHaveTextContent('無法載入攀岩目標')
})

// 比照頁面 QueryClient 的五分鐘預設快取，測試切回分頁時的重新驗證。
const privateGoal = {
  id: 'alice-goal',
  user_id: 'alice',
  goal_type: 'custom',
  title: '個人訓練目標',
  target: '每週三次',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

it('長名稱與目標值可在卡內換行，保留全文和操作', async () => {
  const title = 'LongDongClimbingProject'.repeat(3)
  const target = 'Redpoint'.repeat(6)
  get.mockImplementation(async (url) =>
    response(url === '/goals' ? [{ ...privateGoal, title, target }] : [])
  )
  setup()
  const goal = await screen.findByRole('listitem')
  expect(goal).toHaveTextContent(title)
  expect(goal).toHaveTextContent(target)
  expect(goal).toHaveClass('[overflow-wrap:anywhere]')
  expect(screen.getByText('自訂目標')).not.toHaveClass('hover:bg-primary/80')
  expect(screen.getByRole('button', { name: '標記達成' })).toBeEnabled()
  expect(screen.getByRole('button', { name: '刪除' })).toBeEnabled()
})

it('已達成的長目標保留類型與達成標記，不套用按鈕的懸停底色', async () => {
  const achieved = {
    ...privateGoal,
    title: 'LongDongClimbingProject'.repeat(3),
    status: 'achieved',
    achieved_at: privateGoal.updated_at,
  }
  get.mockImplementation(async (url) => response(url === '/goals' ? [achieved] : []))
  setup()
  await click('已達成（1）')
  expect(screen.getByRole('listitem')).toHaveTextContent(achieved.title)
  expect(screen.getByText('自訂目標')).toBeVisible()
  expect(screen.getByText('已達成')).not.toHaveClass('hover:bg-primary/80')
  expect(screen.queryByRole('button', { name: '標記達成' })).toBeNull()
  expect(screen.getByRole('button', { name: '刪除' })).toBeEnabled()
})

it('沒有正式目標時，標題與設定提示使用可讀的文字色', async () => {
  rows = []
  setup()
  expect(await screen.findByText('還沒設定目標')).toHaveClass('text-text-main')
  expect(screen.getByText(/試試告訴 AI 助理/)).toHaveClass('text-text-subtle')
})

async function revalidateList(path: string, status: number) {
  let fail = false
  get.mockImplementation(async (url) => {
    if (fail && path === url) throw { response: { status } }
    return response(url === '/goals' ? [privateGoal] : rows)
  })
  const { client } = setup(5 * 60 * 1000)
  await screen.findByText(privateGoal.title)
  post.mockResolvedValueOnce(response(card))
  await click('繼續編輯')
  const field = await screen.findByDisplayValue('5.11')
  fireEvent.change(field, { target: { value: '5.13' } })
  await waitFor(() => expect(client.isFetching()).toBe(0))
  fail = true
  await act(async () => {
    window.dispatchEvent(new Event('visibilitychange'))
  })
  await screen.findByRole('alert')
  return {
    client,
    recover: () => {
      fail = false
    },
  }
}

it.each([
  ['/goals', 401],
  ['/goals', 403],
  ['/goals/drafts', 401],
  ['/goals/drafts', 403],
] as const)('切回分頁重驗 %s 收到 %i 時，清除兩份私人清單與續編卡，重試不復活舊票證', async (path, status) => {
  const { client, recover } = await revalidateList(path, status)
  expect(screen.queryByDisplayValue('5.13')).toBeNull()
  expect(screen.queryByText(privateGoal.title)).toBeNull()
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull()
  expect(screen.queryByRole('button', { name: '繼續編輯' })).toBeNull()
  await waitFor(() => {
    expect(client.getQueryData(['goals', 'alice'])).toBeUndefined()
    expect(client.getQueryData(['goals', 'alice', 'pending'])).toBeUndefined()
  })
  recover()
  await click('重新載入')
  await screen.findByText(privateGoal.title)
  await screen.findByRole('button', { name: '繼續編輯' })
  expect(screen.queryByDisplayValue('5.13')).toBeNull()
  expect(post).toHaveBeenCalledTimes(1)
  post.mockResolvedValueOnce(response({ ...card, approval_token: 'NEW_APPROVAL' }))
  await click('繼續編輯')
  await screen.findByDisplayValue('5.11')
  expect(post).toHaveBeenCalledTimes(2)
})

it.each([
  '/goals',
  '/goals/drafts',
])('切回分頁重驗 %s 暫時 503，保留續編內容，重試不重新換票', async (path) => {
  const { recover } = await revalidateList(path, 503)
  expect(screen.getByDisplayValue('5.13')).toBeInTheDocument()
  recover()
  await click('重新載入')
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(screen.getByDisplayValue('5.13')).toBeInTheDocument()
  expect(post).toHaveBeenCalledTimes(1)
})

it('重驗被拒時仍在等待的續編回應，即使在重試後才回來也不能顯示舊卡', async () => {
  const { client } = setup(5 * 60 * 1000)
  let finish!: (x: unknown) => void
  post.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  await click('繼續編輯')
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  let denied = true
  get.mockImplementation(async (url) => {
    if (denied && url === '/goals') throw { response: { status: 403 } }
    return response(url === '/goals' ? [privateGoal] : rows)
  })
  await act(async () => {
    window.dispatchEvent(new Event('visibilitychange'))
  })
  await screen.findByRole('alert')
  denied = false
  await click('重新載入')
  await screen.findByText(privateGoal.title)
  await act(async () => finish(response(card)))
  await waitFor(() => expect(client.isMutating()).toBe(0))
  expect(screen.queryByDisplayValue('5.11')).toBeNull()
  expect(screen.getByRole('button', { name: '繼續編輯' })).toBeEnabled()
  expect(post).toHaveBeenCalledTimes(1)
})

it.each([401, 403])('續編請求收到 %s 立即關閉兩份清單，不另行讀取私人資料', async (status) => {
  get.mockImplementation(async (url) => response(url === '/goals' ? [privateGoal] : rows))
  setup()
  await screen.findByText(privateGoal.title)
  post.mockRejectedValueOnce({ response: { status } })
  await click('繼續編輯')
  await screen.findByRole('alert')
  expect(screen.queryByText(privateGoal.title)).toBeNull()
  expect(screen.queryByRole('button', { name: '繼續編輯' })).toBeNull()
  expect(get.mock.calls.filter(([path]) => path === '/goals/drafts')).toHaveLength(1)
})

it.each(['確認', '放棄', '復原'])('%s 被拒後兩份清單一同收起，重試不會重送', async (action) => {
  get.mockImplementation(async (path) => response(path === '/goals' ? [privateGoal] : rows))
  setup()
  await screen.findByText(privateGoal.title)
  post.mockResolvedValueOnce(response(card))
  await click('繼續編輯')
  await screen.findByDisplayValue('5.11')
  if (action === '復原') {
    post.mockResolvedValueOnce(response({ goal_id: 'goal', undo_token: 'UNDO_PRIVATE' }))
    await click('確認')
    await screen.findByRole('button', { name: '復原' })
  }
  post.mockRejectedValueOnce({ response: { status: 403 } })
  await click(action)
  await screen.findByRole('alert')
  expect(screen.queryByText(privateGoal.title)).toBeNull()
  expect(screen.queryByDisplayValue('5.11')).toBeNull()
  expect(screen.queryByRole('button', { name: action })).toBeNull()
  const count = post.mock.calls.length
  await click('重新載入')
  await screen.findByRole('button', { name: '繼續編輯' })
  expect(post).toHaveBeenCalledTimes(count)
})

it.each([401, 403])('斷線後核對結果被拒 %s，錯誤不帶出擁有者、票證或後端訊息', async (status) => {
  const { checkGoalDraftOutcome } = await import('@/lib/api/ai')
  get.mockRejectedValueOnce({
    config: { params: { expected_user_id: 'PRIVATE_OWNER' } },
    response: { status, data: { message: 'PRIVATE_TOKEN' } },
  })
  const error = await checkGoalDraftOutcome(
    'PRIVATE_OWNER',
    'PRIVATE_ID',
    'discard',
    new Error('network')
  ).catch((e: unknown) => e)
  expect(error).toEqual(expect.objectContaining({ response: { status } }))
  expect(JSON.stringify(error)).not.toContain('PRIVATE')
  expect(String(error)).not.toContain('PRIVATE')
})

it.each([
  ['繼續編輯', ''],
  ['確認', '已確認'],
  ['放棄', '已放棄'],
  ['復原', '已復原'],
])('%s 暫時 503 且無法核對結果，保留手動重試，不自動重送', async (action, done) => {
  get.mockImplementation(async (path) => {
    if (path.endsWith('/outcome')) throw { response: { status: 503 } }
    return response(path === '/goals/drafts' ? rows : [])
  })
  setup()
  if (action !== '繼續編輯') {
    post.mockResolvedValueOnce(response(card))
    await click('繼續編輯')
    await screen.findByDisplayValue('5.11')
    if (action === '復原') {
      post.mockResolvedValueOnce(response({ goal_id: 'g', undo_token: 'UNDO_PRIVATE' }))
      await click('確認')
      await screen.findByRole('button', { name: '復原' })
    }
  }
  const before = post.mock.calls.length
  post.mockRejectedValueOnce({ response: { status: 503 } })
  await click(action)
  await screen.findByRole('alert')
  const retry = screen.getByRole('button', { name: action })
  await waitFor(() => expect(retry).toBeEnabled())
  expect(post).toHaveBeenCalledTimes(before + 1)
  post.mockResolvedValueOnce(
    response(action === '繼續編輯' ? card : { goal_id: 'g', undo_token: 'UNDO_PRIVATE' })
  )
  fireEvent.click(retry)
  if (done) await screen.findByText(done)
  else await screen.findByDisplayValue('5.11')
  expect(post).toHaveBeenCalledTimes(before + 2)
})

describe.each(['新增', '標記達成', '刪除'])('手動%s回應失敗', (action) => {
  it.each([401, 403, 503])('收到 %i 時只在權限失效後清除本人資料與續編卡', async (status) => {
    get.mockImplementation(async (path) => response(path === '/goals' ? [privateGoal] : rows))
    const { client } = setup()
    await screen.findByText(privateGoal.title)
    post.mockResolvedValueOnce(response(card))
    await click('繼續編輯')
    await screen.findByDisplayValue('5.11')
    await waitFor(() => expect(client.isFetching()).toBe(0))
    const failure = { response: { status } }
    if (action === '刪除') jest.mocked(apiClient.delete).mockRejectedValueOnce(failure)
    else post.mockRejectedValueOnce(failure)
    await submitManualGoal(action)
    if (status === 503) {
      await waitFor(() =>
        expect(
          client
            .getMutationCache()
            .getAll()
            .some((m) => m.state.status === 'error')
        ).toBe(true)
      )
      expect(screen.getByDisplayValue('5.11')).toBeInTheDocument()
      expect(screen.getByText(privateGoal.title)).toBeInTheDocument()
      return
    }
    await screen.findByRole('alert')
    expect(screen.queryByDisplayValue('5.11')).toBeNull()
    expect(screen.queryByText(privateGoal.title)).toBeNull()
    await waitFor(() => {
      expect(client.getQueryData(['goals', 'alice'])).toBeUndefined()
      expect(client.getQueryData(['goals', 'alice', 'pending'])).toBeUndefined()
    })
  })
})
