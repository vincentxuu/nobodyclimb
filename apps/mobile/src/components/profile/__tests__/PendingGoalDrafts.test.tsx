import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { apiClient } from '@/lib/api'
import Screen from '../../../../app/profile/goal-drafts'

let mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false, isAuthenticated: true }
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign(
    (selector?: (s: typeof mockAuth) => unknown) => (selector ? selector(mockAuth) : mockAuth),
    { getState: () => mockAuth }
  ),
}))
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: jest.fn(), back: jest.fn() }) }))
jest.mock('@/lib/api', () => ({
  apiClient: { get: jest.fn(), post: jest.fn() },
}))
jest.mock('@/components/shared', () => jest.requireActual('@/components/shared/ProtectedRoute'))
jest.mock('@/components/ui', () => ({
  ...jest.requireActual('@/components/ui/Text'),
  ...jest.requireActual('@/components/ui/Button'),
  ...jest.requireActual('@/components/ui/ConfirmDialog'),
  Spinner: () => null,
}))
const get = apiClient.get as jest.Mock
const post = apiClient.post as jest.Mock
const expires_at = new Date(Date.now() + 3600000).toISOString()
const row = {
  id: 'id-a',
  goal_title: '完攀',
  action: 'create',
  expires_at,
  recovery_id: 'a'.repeat(32),
}
const card = {
  id: row.id,
  module: 'goals',
  operation_id: 'op',
  expires_at,
  approval_token: 'PRIVATE',
  payload: { action: 'create', goal_type: 'grade', title: '完攀', target: '5.10a' },
}
const ok = (data: unknown) => ({ data: { success: true, data } })
function setup() {
  const client = new QueryClient()
  const tree = () => (
    <QueryClientProvider client={client}>
      <Screen />
    </QueryClientProvider>
  )
  const view = render(tree())
  return { ...view, client, refresh: () => view.rerender(tree()) }
}
async function resume(v: ReturnType<typeof setup>) {
  fireEvent.press(await v.findByText('續編'))
  fireEvent.press(v.getByText('開啟草稿'))
}
beforeEach(() => {
  jest.resetAllMocks()
  mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false, isAuthenticated: true }
  get.mockResolvedValueOnce(ok([row])).mockResolvedValue(ok([]))
  post.mockResolvedValueOnce(ok(card))
})
afterEach(() => {
  jest.useRealTimers()
})
it('清單和續編確認分離，取消時不換發票證', async () => {
  const v = setup()
  fireEvent.press(await v.findByText('續編'))
  expect(v.getByText(/舊卡片會失效/)).toBeTruthy()
  expect(v.getByText(/未確認的修改不會帶過來/)).toBeTruthy()
  fireEvent.press(v.getByText('取消'))
  expect(post).not.toHaveBeenCalled()
  expect(get).toHaveBeenCalledWith(
    '/goals/drafts',
    expect.objectContaining({ params: { expected_user_id: 'alice' } })
  )
})
it('續編後先編輯再確認並復原，票證不入查詢或變更快取', async () => {
  const v = setup()
  await resume(v)
  fireEvent.changeText(await v.findByLabelText('目標名稱'), '調整後')
  expect(post).toHaveBeenCalledTimes(1)
  expect(post).toHaveBeenCalledWith(
    '/goals/drafts/id-a/resume',
    { expected_user_id: 'alice', recovery_id: row.recovery_id },
    expect.objectContaining({ signal: expect.anything() })
  )
  post.mockResolvedValueOnce(ok({ goal_id: 'g', undo_token: 'UNDO_PRIVATE' }))
  fireEvent.press(v.getByText('確認建立'))
  expect(await v.findByText('已建立目標')).toBeTruthy()
  expect(post).toHaveBeenLastCalledWith('/goals/drafts/id-a/confirm', {
    approval_token: 'PRIVATE',
    payload: { ...card.payload, title: '調整後' },
  })
  expect(v.queryByText('續編')).toBeNull()
  expect(JSON.stringify(v.client.getQueriesData({}))).not.toContain('PRIVATE')
  expect(v.client.getMutationCache().getAll()).toHaveLength(0)
  post.mockResolvedValueOnce(ok({}))
  fireEvent.press(v.getByText('復原'))
  expect(await v.findByText('已復原這次變更')).toBeTruthy()
  expect(post).toHaveBeenLastCalledWith('/goals/drafts/id-a/undo', { undo_token: 'UNDO_PRIVATE' })
})
it('放棄後重新讀取，避免顯示已處理項目', async () => {
  const v = setup()
  await resume(v)
  post.mockResolvedValueOnce(ok({}))
  fireEvent.press(await v.findByText('放棄'))
  expect(await v.findByText('已放棄這張草稿')).toBeTruthy()
  expect(get).toHaveBeenCalledTimes(2)
  expect(v.queryByText('續編')).toBeNull()
})
it.each([404, 409, 410])('續編遇到 %s 不重試並更新清單', async (status) => {
  post.mockReset().mockRejectedValue({ response: { status } })
  const v = setup()
  await resume(v)
  expect(await v.findByText('目前沒有待確認的目標草稿。')).toBeTruthy()
  expect(v.getByText(status === 410 ? /草稿已過期/ : /已變更/)).toBeTruthy()
  expect(post).toHaveBeenCalledTimes(1)
  expect(get).toHaveBeenCalledTimes(2)
})
it('清單不接受多出的票證欄位', async () => {
  get.mockReset().mockResolvedValue(ok([{ ...row, approval_token: 'PRIVATE' }]))
  const v = setup()
  expect(await v.findByText(/無法載入草稿/)).toBeTruthy()
  expect(get).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(v.client.getQueriesData({}))).not.toContain('PRIVATE')
})
it('續編回傳不同識別碼，不顯示卡片', async () => {
  post.mockReset().mockResolvedValue(ok({ ...card, id: 'wrong' }))
  const v = setup()
  await resume(v)
  expect(await v.findByText(/無法開啟草稿/)).toBeTruthy()
  expect(v.queryByText('確認建立')).toBeNull()
})
it('帳號未就緒或登出時不載入', () => {
  mockAuth.isLoading = true
  const v = setup()
  mockAuth = { ...mockAuth, isLoading: false, status: 'signOut', isAuthenticated: false }
  v.refresh()
  expect(get).not.toHaveBeenCalled()
})
it('切換帳號立即移除舊編輯內容', async () => {
  const v = setup()
  await resume(v)
  fireEvent.changeText(await v.findByLabelText('目標名稱'), '秘密')
  mockAuth = { ...mockAuth, user: { id: 'bob' } }
  v.refresh()
  expect(v.queryByDisplayValue('秘密')).toBeNull()
  expect(await v.findByText('目前沒有待確認的目標草稿。')).toBeTruthy()
  expect(get).toHaveBeenLastCalledWith(
    '/goals/drafts',
    expect.objectContaining({ params: { expected_user_id: 'bob' } })
  )
})
it('舊帳號遲到的回應不會出現在新帳號', async () => {
  let release!: (value: unknown) => void
  post.mockReset().mockReturnValue(
    new Promise((resolve) => {
      release = resolve
    })
  )
  const v = setup()
  await resume(v)
  mockAuth = { ...mockAuth, user: { id: 'bob' } }
  v.refresh()
  expect(post.mock.calls[0][2].signal.aborted).toBe(true)
  await act(async () => {
    release(ok(card))
  })
  expect(await v.findByText('目前沒有待確認的目標草稿。')).toBeTruthy()
  expect(v.queryByText('確認建立')).toBeNull()
})
it('清單到期自動關閉待確認視窗，不送出操作', async () => {
  jest.useFakeTimers()
  get
    .mockReset()
    .mockResolvedValue(ok([{ ...row, expires_at: new Date(Date.now() + 10000).toISOString() }]))
  const v = setup()
  fireEvent.press(await v.findByText('續編'))
  await act(async () => {
    jest.advanceTimersByTime(10100)
  })
  await waitFor(() => expect(v.queryByText('開啟草稿')).toBeNull())
  expect(v.queryByText('續編')).toBeNull()
  expect(post).not.toHaveBeenCalled()
})
it('進度續編顯示原始差異，已變更時移除舊卡並重新整理', async () => {
  get
    .mockReset()
    .mockResolvedValueOnce(ok([{ ...row, action: 'progress' }]))
    .mockResolvedValue(ok([]))
  post
    .mockReset()
    .mockResolvedValueOnce(
      ok({
        ...card,
        payload: { action: 'progress', goal_id: 'g', current_value: '3' },
        preview: {
          kind: 'progress',
          target_id: 'g',
          base_version: 'a'.repeat(64),
          constraints_note: 'active_unchanged',
          rows: [{ key: 'current_value', from: '2', to: '3', reason: 'progress', default: 'keep' }],
        },
      })
    )
    .mockRejectedValueOnce({ response: { status: 409, data: { error: 'Conflict' } } })
  const v = setup()
  await resume(v)
  expect(await v.findByText('目前進度：2')).toBeTruthy()
  fireEvent.changeText(v.getByLabelText('新進度'), '4')
  expect(v.getByText('確認後：4')).toBeTruthy()
  fireEvent.press(v.getByText('確認記錄'))
  expect(await v.findByText(/目標已有變更/)).toBeTruthy()
  expect(v.queryByText('確認記錄')).toBeNull()
  expect(post).toHaveBeenCalledTimes(2)
  expect(get).toHaveBeenCalledTimes(2)
})

it.each(['確認建立', '放棄', '復原'])('切換帳號尚未重繪時，舊草稿不送出%s', async (label) => {
  const v = setup()
  await resume(v)
  await v.findByText('確認建立')
  if (label === '復原') {
    post.mockResolvedValueOnce(ok({ goal_id: 'g', undo_token: 'UNDO_PRIVATE' }))
    fireEvent.press(v.getByText('確認建立'))
    await v.findByText('復原')
  }
  post.mockClear()
  mockAuth = { ...mockAuth, user: { id: 'bob' } }
  await act(async () => {
    fireEvent.press(v.getByText(label))
  })
  expect(post).not.toHaveBeenCalled()
})
it('確認送出後切換帳號，延遲回應不能顯示復原或重新查詢舊帳號', async () => {
  const v = setup()
  await resume(v)
  let finish!: () => void
  post.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(ok({ goal_id: 'g', undo_token: 'UNDO_PRIVATE' }))
      })
  )
  fireEvent.press(await v.findByText('確認建立'))
  mockAuth = { ...mockAuth, user: { id: 'bob' } }
  await act(async () => {
    finish()
  })
  expect(v.queryByText('復原')).toBeNull()
  expect(get).toHaveBeenCalledTimes(1)
})
