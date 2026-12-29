import type { GoalDraftCard, PendingGoalDraft } from '@nobodyclimb/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
function setup() {
  const client = new QueryClient()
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

it.each(['新增', '標記達成', '刪除'])('手動%s成功只使本人教練分析失效', async (action) => {
  const goal = {
    id: 'g1',
    status: 'active',
    title: '挑戰',
    target: '5.12a',
    goal_type: 'grade',
    created_at: new Date().toISOString(),
  }
  get.mockImplementation(async (path) => response(path === '/goals' ? [goal] : []))
  post.mockResolvedValue(response(goal))
  jest.mocked(apiClient.delete).mockResolvedValue(response({}))
  const { client } = setup()
  const alice = ['coaching-analysis', 'alice']
  const bob = ['coaching-analysis', 'bob']
  client.setQueryData(alice, {})
  client.setQueryData(bob, {})
  if (action === '新增') {
    await click('新增目標')
    fireEvent.change(screen.getByPlaceholderText('如：挑戰 5.12a'), { target: { value: '攀岩' } })
    fireEvent.change(screen.getByPlaceholderText('如：5.12a'), { target: { value: '5.13a' } })
    await click('建立目標')
  } else {
    fireEvent.click(await screen.findByTitle(action))
    fireEvent.click(await screen.findByText(action === '刪除' ? '刪除' : '達成'))
  }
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
