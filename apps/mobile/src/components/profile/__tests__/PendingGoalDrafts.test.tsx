import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { AppState } from 'react-native'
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
const apiGet = apiClient.get as jest.Mock
const get = jest.fn()
const getGoals = jest.fn()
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
const goal = {
  id: 'g',
  user_id: 'alice',
  goal_type: 'grade',
  title: '我的冬季計畫',
  target: '5.11a',
  current_value: '5.10b',
  status: 'active',
  target_date: '2027-01-30',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-02T00:00:00Z',
}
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
const originalState = AppState.currentState
beforeEach(() => {
  AppState.currentState = 'active'
  jest.resetAllMocks()
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() })
  mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false, isAuthenticated: true }
  apiGet.mockImplementation((path: string, options: unknown) =>
    path === '/goals' ? getGoals(path, options) : get(path, options)
  )
  getGoals.mockResolvedValue(ok([]))
  get.mockResolvedValueOnce(ok([row])).mockResolvedValue(ok([]))
  post.mockResolvedValueOnce(ok(card))
})
afterEach(() => {
  AppState.currentState = originalState
  jest.restoreAllMocks()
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

it.each([
  ['確認建立', 'confirm', '已建立目標'],
  ['放棄', 'discard', '已放棄這張草稿'],
  ['復原', 'undo', '已復原這次變更'],
])('同一張草稿連按%s，等待回應時只送出最先選擇的操作', async (label, action, result) => {
  const v = setup()
  await resume(v)
  await v.findByText('確認建立')
  if (action === 'undo') {
    getGoals.mockResolvedValueOnce(ok([goal]))
    post.mockResolvedValueOnce(ok({ goal_id: goal.id, undo_token: 'UNDO_PRIVATE' }))
    fireEvent.press(v.getByText('確認建立'))
    await v.findByText(goal.title)
  }

  post.mockClear()
  let finish!: () => void
  const response = action === 'confirm' ? { goal_id: goal.id, undo_token: 'UNDO_PRIVATE' } : {}
  post.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve(ok(response))
    })
  )
  const first = v.getByText(label)
  const other = action === 'undo' ? null : v.getByText(action === 'confirm' ? '放棄' : '確認建立')
  // 在 React 重繪停用按鈕前連按，涵蓋先確認再放棄與反向操作。
  act(() => {
    fireEvent.press(first)
    fireEvent.press(first)
    if (other) fireEvent.press(other)
  })
  expect(post.mock.calls.map(([path]) => path)).toEqual([`/goals/drafts/${card.id}/${action}`])
  expect(v.queryByText(result)).toBeNull()
  expect(v.queryAllByText(goal.title)).toHaveLength(action === 'undo' ? 1 : 0)

  if (action === 'confirm') getGoals.mockResolvedValueOnce(ok([goal]))
  await act(async () => finish())
  await v.findByText(result)
  if (action === 'confirm') await v.findByText(goal.title)
  else await v.findByText('還沒有攀岩目標。')
  expect(v.queryAllByText(goal.title)).toHaveLength(action === 'confirm' ? 1 : 0)
  expect(post).toHaveBeenCalledTimes(1)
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
  expect(apiGet).not.toHaveBeenCalled()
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
  expect(getGoals).toHaveBeenCalledTimes(1)
})

it('載入本人的進行中與已達成目標，清單不會送出寫入或快取額外欄位', async () => {
  getGoals.mockResolvedValue(
    ok([
      { ...goal, approval_token: 'PRIVATE' },
      { ...goal, id: 'finished', status: 'achieved', title: '已完成的挑戰', current_value: null },
    ])
  )
  const v = setup()
  expect(await v.findByText(goal.title)).toBeTruthy()
  expect(v.getByText('已完成的挑戰')).toBeTruthy()
  expect(v.getByText('進行中')).toBeTruthy()
  expect(v.getByText('已達成')).toBeTruthy()
  expect(v.getAllByText('目標：5.11a')).toHaveLength(2)
  expect(v.getByText('目前進度：5.10b')).toBeTruthy()
  expect(v.getAllByText(/2027-01-30/)).toHaveLength(2)
  expect(getGoals).toHaveBeenCalledWith('/goals', {
    params: { expected_user_id: 'alice', include_achieved: true },
    signal: expect.anything(),
  })
  expect(post).not.toHaveBeenCalled()
  expect(JSON.stringify(v.client.getQueriesData({}))).not.toContain('PRIVATE')
})

it.each([
  ok([{ ...goal, user_id: 'bob' }]),
  ok([{ ...goal, status: 'draft' }]),
  { data: { success: false, data: [] } },
  ok(null),
])('拒絕無效或不屬於本人的正式清單，不誤報空資料', async (invalid) => {
  getGoals.mockResolvedValue(invalid)
  const v = setup()
  await v.findByText(/無法載入攀岩目標/)
  expect(v.queryByText(goal.title)).toBeNull()
  expect(v.queryByText('還沒有攀岩目標。')).toBeNull()
  expect(getGoals).toHaveBeenCalledTimes(1)
  expect(post).not.toHaveBeenCalled()
})

it('目標讀取失敗可獨立重試，草稿仍可續編', async () => {
  getGoals.mockRejectedValueOnce(new Error('offline'))
  const v = setup()
  await v.findByText(/無法載入攀岩目標/)
  expect(v.queryByText('還沒有攀岩目標。')).toBeNull()
  expect(v.getByText('續編')).toBeTruthy()
  fireEvent.press(v.getByText('重新載入目標'))
  await v.findByText('還沒有攀岩目標。')
  expect(getGoals).toHaveBeenCalledTimes(2)
  expect(get).toHaveBeenCalledTimes(1)
})

it.each([401, 403])('撤權後重讀目標收到 %s，立即收起舊目標和可執行的草稿', async (status) => {
  getGoals.mockResolvedValueOnce(ok([goal])).mockRejectedValueOnce({ response: { status } })
  const v = setup()
  await v.findByText(goal.title)
  await resume(v)
  await v.findByText('確認建立')
  fireEvent.press(v.getByText('重新整理'))
  await v.findByText(/請重新確認登入狀態/)
  expect(v.queryByText(goal.title)).toBeNull()
  expect(v.queryByText('確認建立')).toBeNull()
  expect(v.queryByText('還沒有攀岩目標。')).toBeNull()
  await waitFor(() => expect(v.client.getQueriesData({ queryKey: ['goals', 'alice'] })).toEqual([]))
  fireEvent.press(v.getByText('重新載入'))
  await v.findByText('還沒有攀岩目標。')
  expect(v.queryByText('確認建立')).toBeNull()
  expect(post).toHaveBeenCalledTimes(1)
})

it('切換帳號取消原查詢，遲到的目標不顯示在新帳號', async () => {
  let finish!: () => void
  getGoals.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve(ok([goal]))
    })
  )
  const v = setup()
  await v.findByText('續編')
  mockAuth = { ...mockAuth, user: { id: 'bob' } }
  v.refresh()
  await v.findByText('還沒有攀岩目標。')
  await act(async () => finish())
  expect(getGoals.mock.calls[0][1].signal.aborted).toBe(true)
  expect(getGoals.mock.calls[1][1].params.expected_user_id).toBe('bob')
  expect(v.queryByText(goal.title)).toBeNull()
})

it('回到前景時重新核對權限，不重現舊目標', async () => {
  const event = jest.spyOn(AppState, 'addEventListener')
  getGoals.mockResolvedValueOnce(ok([goal])).mockRejectedValueOnce({ response: { status: 403 } })
  const v = setup()
  await v.findByText(goal.title)
  const change = event.mock.calls.find(([type]) => type === 'change')![1]
  act(() => change('background'))
  expect(v.queryByText(goal.title)).toBeNull()
  act(() => change('active'))
  await v.findByText(/請重新確認登入狀態/)
  expect(v.queryByText(goal.title)).toBeNull()
})

it.each([false, true])('建立與復原都重新核對正式清單，初次讀取尚未完成：%s', async (slow) => {
  let complete!: () => void
  const first = new Promise((resolve) => {
    complete = () => resolve(ok([]))
  })
  getGoals.mockResolvedValueOnce(slow ? first : ok([])).mockResolvedValueOnce(ok([goal]))
  const v = setup()
  await resume(v)
  await v.findByText('確認建立')
  expect(v.queryByText(goal.title)).toBeNull()
  post.mockResolvedValueOnce(ok({ goal_id: 'g', undo_token: 'UNDO_PRIVATE' }))
  fireEvent.press(v.getByText('確認建立'))
  await v.findByText(goal.title)
  await act(async () => complete())
  expect(v.getByText(goal.title)).toBeTruthy()
  post.mockResolvedValueOnce(ok({}))
  fireEvent.press(v.getByText('復原'))
  await v.findByText('已復原這次變更')
  await v.findByText('還沒有攀岩目標。')
  expect(v.queryByText(goal.title)).toBeNull()
  expect(getGoals).toHaveBeenCalledTimes(3)
  expect(post).toHaveBeenCalledTimes(3)
})

it.each(['progress', 'achieve'])('正式清單顯示 %s 確認及復原前後的最新資料', async (action) => {
  const progress = action === 'progress'
  const next = progress ? { ...goal, current_value: '5.10d' } : { ...goal, status: 'achieved' }
  getGoals
    .mockResolvedValueOnce(ok([goal]))
    .mockResolvedValueOnce(ok([next]))
    .mockResolvedValueOnce(ok([goal]))
  get
    .mockReset()
    .mockResolvedValueOnce(ok([{ ...row, action }]))
    .mockResolvedValue(ok([]))
  const payload = progress
    ? { action, goal_id: goal.id, current_value: next.current_value }
    : { action, goal_id: goal.id }
  const preview = {
    kind: action,
    target_id: goal.id,
    base_version: '1'.repeat(64),
    constraints_note: 'active_unchanged',
    rows: [
      {
        key: progress ? 'current_value' : 'status',
        from: progress ? goal.current_value : 'active',
        to: progress ? next.current_value : 'achieved',
        reason: action,
        default: 'keep',
      },
    ],
  }
  post
    .mockReset()
    .mockResolvedValueOnce(ok({ ...card, goal_title: goal.title, payload, preview }))
    .mockResolvedValueOnce(ok({ goal_id: goal.id, undo_token: 'UNDO_PRIVATE' }))
    .mockResolvedValueOnce(ok({}))
  const v = setup()
  const before = progress ? '目前進度：5.10b' : '進行中'
  const after = progress ? '目前進度：5.10d' : '已達成'
  await v.findByText(before)
  await resume(v)
  const confirm = await v.findByText(progress ? '確認記錄' : '確認完成')
  expect(getGoals).toHaveBeenCalledTimes(1)
  expect(v.queryByText(after)).toBeNull()
  fireEvent.press(confirm)
  await v.findByText(after)
  expect(v.queryByText(before)).toBeNull()
  fireEvent.press(v.getByText('復原'))
  await v.findByText(before)
  expect(v.queryByText(after)).toBeNull()
  expect(post.mock.calls.map(([path]) => path)).toEqual([
    '/goals/drafts/id-a/resume',
    '/goals/drafts/id-a/confirm',
    '/goals/drafts/id-a/undo',
  ])
})

it.each([
  '續編',
  '確認建立',
  '放棄',
  '復原',
])('%s 收到 403，收起正式目標、草稿與復原操作，重試只讀清單', async (label) => {
  getGoals.mockResolvedValue(ok([goal]))
  const v = setup()
  await v.findByText(goal.title)
  if (label === '續編') {
    post.mockReset().mockRejectedValueOnce({ response: { status: 403 } })
    await resume(v)
  } else {
    await resume(v)
    await v.findByLabelText('目標名稱')
    if (label === '復原') {
      post.mockResolvedValueOnce(ok({ goal_id: 'g', undo_token: 'UNDO_PRIVATE' }))
      fireEvent.press(v.getByText('確認建立'))
      await v.findByText('復原')
    }
    post.mockRejectedValueOnce({ response: { status: 403 } })
    fireEvent.press(v.getByText(label))
  }
  await v.findByText(/無法查看這個帳號的目標/)
  expect(v.queryByText(goal.title)).toBeNull()
  expect(v.queryByText('復原')).toBeNull()
  expect(v.queryByLabelText('目標名稱')).toBeNull()
  const count = post.mock.calls.length
  get.mockResolvedValueOnce(ok([row]))
  fireEvent.press(v.getByText('重新載入'))
  await v.findByText(goal.title)
  await v.findByText('續編')
  expect(post).toHaveBeenCalledTimes(count)
})

it('續編暫時 503，重讀後仍可由本人手動續編', async () => {
  get.mockResolvedValueOnce(ok([row]))
  post
    .mockReset()
    .mockRejectedValueOnce({ response: { status: 503 } })
    .mockResolvedValueOnce(ok(card))
  const v = setup()
  await resume(v)
  await v.findByText(/無法開啟草稿/)
  expect(post).toHaveBeenCalledTimes(1)
  await resume(v)
  await v.findByLabelText('目標名稱')
  expect(post).toHaveBeenCalledTimes(2)
})
