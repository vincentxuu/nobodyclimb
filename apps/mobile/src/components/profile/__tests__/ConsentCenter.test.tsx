import { CONSENT_SCOPES } from '@nobodyclimb/schemas'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { AppState } from 'react-native'
import { apiClient } from '@/lib/api'
import ConsentScreen from '../../../../app/profile/consents'

let mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false, isAuthenticated: true }
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign(
    (selector?: (s: typeof mockAuth) => unknown) => (selector ? selector(mockAuth) : mockAuth),
    { getState: () => mockAuth }
  ),
}))
const mockPush = jest.fn()
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
}))
jest.mock('@/lib/api', () => ({ apiClient: { get: jest.fn(), put: jest.fn(), delete: jest.fn() } }))
jest.mock('@/components/shared', () => jest.requireActual('@/components/shared/ProtectedRoute'))
jest.mock('@/components/ui', () => ({
  ...jest.requireActual('@/components/ui/Text'),
  ...jest.requireActual('@/components/ui/Checkbox'),
  ...jest.requireActual('@/components/ui/Button'),
  ...jest.requireActual('@/components/ui/ConfirmDialog'),
  Spinner: () => null,
}))
const get = apiClient.get as jest.Mock
const put = apiClient.put as jest.Mock
const revoke = apiClient.delete as jest.Mock
const share = {
  id: 'one',
  scope: 'location',
  recipient_id: 'bob',
  resource_type: 'trip',
  expires_at: '2099-01-01T00:00:00.000Z',
}
const result = (granted = false, shares: (typeof share)[] = []) => ({
  data: {
    success: true,
    data: {
      consents: CONSENT_SCOPES.map((scope) => ({
        scope,
        granted: scope === 'location' && granted,
        revision: scope === 'location' && granted ? 3 : 0,
        updated_at: null,
      })),
      shares,
    },
  },
})
const ok = { data: { success: true } }
function setup() {
  const client = new QueryClient()
  const tree = () => (
    <QueryClientProvider client={client}>
      <ConsentScreen />
    </QueryClientProvider>
  )
  const v = render(tree())
  return { ...v, client, reload: () => v.rerender(tree()) }
}
const originalState = AppState.currentState
beforeEach(() => {
  AppState.currentState = 'active'
  jest.resetAllMocks()
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() })
  mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false, isAuthenticated: true }
})
afterEach(() => {
  AppState.currentState = originalState
  jest.restoreAllMocks()
  jest.useRealTimers()
})

it('認證狀態未決或已登出時不發送請求', () => {
  mockAuth.isLoading = true
  const v = setup()
  expect(v.getByText('載入中…')).toBeTruthy()
  mockAuth = { ...mockAuth, isLoading: false, status: 'signOut', isAuthenticated: false }
  v.reload()
  expect(get).not.toHaveBeenCalled()
})
it('載入中不顯示權限，失敗後可重試，預設四項都未同意', async () => {
  get.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(result())
  const v = setup()
  expect(v.getByText('載入中…')).toBeTruthy()
  expect(v.queryByText('未同意')).toBeNull()
  fireEvent.press(await v.findByText('重新載入'))
  expect(await v.findAllByText('未同意')).toHaveLength(4)
  fireEvent.press(v.getByText('查看或刪除 AI 記憶'))
  expect(mockPush).toHaveBeenCalledWith('/profile/ai-memory')
  expect(apiClient.delete).not.toHaveBeenCalled()
  expect(get).toHaveBeenCalledWith(
    '/consents',
    expect.objectContaining({ params: { expected_user_id: 'alice' } })
  )
  expect(put).not.toHaveBeenCalled()
})
it('確認才變更單一範圍，撤回會更新有效分享清單', async () => {
  get
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result(true, [share]))
    .mockResolvedValueOnce(result())
  put.mockResolvedValue(ok)
  const v = setup()
  fireEvent.press(await v.findByLabelText('同意 · 位置回報'))
  fireEvent.press(v.getByText('取消'))
  expect(put).not.toHaveBeenCalled()
  fireEvent.press(v.getByLabelText('同意 · 位置回報'))
  fireEvent.press(v.getByText('確認'))
  await v.findByText('已更新設定。')
  expect(put).toHaveBeenCalledWith(
    '/consents/location',
    { granted: true, revision: 0 },
    { params: { expected_user_id: 'alice' } }
  )
  await v.findByText('接收帳號 bob')
  fireEvent.press(v.getByLabelText('撤回同意 · 位置回報'))
  fireEvent.press(v.getByText('確認'))
  await v.findByText('目前沒有有效的分享連結。')
  expect(put).toHaveBeenLastCalledWith(
    '/consents/location',
    { granted: false, revision: 3 },
    { params: { expected_user_id: 'alice' } }
  )
  expect(revoke).not.toHaveBeenCalled()
})
it('單筆停止分享不修改同意，保留其他接收人並略過過期資料', async () => {
  const other = { ...share, id: 'two', recipient_id: 'carol' }
  const expired = {
    ...share,
    id: 'three',
    recipient_id: 'dave',
    expires_at: '2000-01-01T00:00:00.000Z',
  }
  get
    .mockResolvedValueOnce(result(true, [share, other, expired]))
    .mockResolvedValueOnce(result(true, [other]))
  revoke.mockResolvedValue(ok)
  const v = setup()
  fireEvent.press(await v.findByLabelText('停止與 bob 分享行程'))
  expect(revoke).not.toHaveBeenCalled()
  fireEvent.press(v.getByText('確認'))
  await v.findByText('已更新設定。')
  expect(revoke).toHaveBeenCalledWith('/consents/shares/one', {
    params: { expected_user_id: 'alice' },
  })
  expect(v.queryByText('接收帳號 bob')).toBeNull()
  expect(v.queryByText('接收帳號 dave')).toBeNull()
  expect(v.getByText('接收帳號 carol')).toBeTruthy()
  expect(put).not.toHaveBeenCalled()
})
it('其他裝置已變更時重新讀取，不重送舊版決定', async () => {
  get.mockResolvedValueOnce(result()).mockResolvedValueOnce(result(true))
  put.mockRejectedValueOnce({ response: { status: 409 } })
  const v = setup()
  fireEvent.press(await v.findByLabelText('同意 · 位置回報'))
  fireEvent.press(v.getByText('確認'))
  await v.findByText(/其他裝置/)
  expect(v.getByText('已同意')).toBeTruthy()
  expect(put).toHaveBeenCalledTimes(1)
})
it('切換帳號立即移除確認視窗、過往快取和接收人', async () => {
  get.mockResolvedValueOnce(result(true, [share])).mockResolvedValueOnce(result())
  const v = setup()
  fireEvent.press(await v.findByLabelText('停止與 bob 分享行程'))
  mockAuth = { ...mockAuth, user: { id: 'carol' } }
  v.reload()
  expect(v.queryByText('確認')).toBeNull()
  expect(v.queryByText('接收帳號 bob')).toBeNull()
  await v.findByText('目前沒有有效的分享連結。')
  await waitFor(() => expect(v.client.getQueryData(['consents', 'alice'])).toBeUndefined())
  expect(get).toHaveBeenLastCalledWith(
    '/consents',
    expect.objectContaining({ params: { expected_user_id: 'carol' } })
  )
  expect(revoke).not.toHaveBeenCalled()
})
it('切換後遲到的回應不得顯示給新帳號', async () => {
  let finish!: (r: ReturnType<typeof result>) => void
  get
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    .mockResolvedValueOnce(result())
  const v = setup()
  mockAuth = { ...mockAuth, user: { id: 'carol' } }
  v.reload()
  await v.findByText('目前沒有有效的分享連結。')
  expect(get.mock.calls[0][1].signal.aborted).toBe(true)
  await act(async () => finish(result(true, [share])))
  expect(v.queryByText('接收帳號 bob')).toBeNull()
  expect(v.getAllByText('未同意')).toHaveLength(4)
})
it('送出前已換帳號不使用舊畫面的決定', async () => {
  get.mockResolvedValue(result())
  const v = setup()
  fireEvent.press(await v.findByLabelText('同意 · 位置回報'))
  mockAuth = { ...mockAuth, user: { id: 'carol' } }
  fireEvent.press(v.getByText('確認'))
  await v.findByText(/無法確認變更結果/)
  expect(put).not.toHaveBeenCalled()
})
it('切至背景清除待確認，回前景重新讀取', async () => {
  const sub = jest.spyOn(AppState, 'addEventListener')
  get.mockResolvedValueOnce(result(true, [share])).mockResolvedValueOnce(result())
  const v = setup()
  fireEvent.press(await v.findByLabelText('停止與 bob 分享行程'))
  const change = sub.mock.calls.find(([event]) => event === 'change')![1]
  act(() => change('background'))
  expect(v.queryByText('接收帳號 bob')).toBeNull()
  act(() => change('active'))
  await v.findByText('目前沒有有效的分享連結。')
  expect(v.queryByText('確認')).toBeNull()
  expect(revoke).not.toHaveBeenCalled()
})

it('停留畫面時分享自然到期，連同確認視窗移除', async () => {
  jest.useFakeTimers()
  get.mockResolvedValueOnce(
    result(true, [{ ...share, expires_at: new Date(Date.now() + 5000).toISOString() }])
  )
  const v = setup()
  fireEvent.press(await v.findByLabelText('停止與 bob 分享行程'))
  expect(v.getByText('確認')).toBeTruthy()
  act(() => jest.advanceTimersByTime(5001))
  expect(v.queryByText('接收帳號 bob')).toBeNull()
  expect(v.queryByText('確認')).toBeNull()
  expect(revoke).not.toHaveBeenCalled()
})
it('撤銷回應失敗時重新核對，不預先顯示已停止', async () => {
  get.mockResolvedValue(result(true, [share]))
  revoke.mockResolvedValueOnce({ data: { success: false } })
  const v = setup()
  fireEvent.press(await v.findByLabelText('停止與 bob 分享行程'))
  fireEvent.press(v.getByText('確認'))
  await v.findByText(/無法確認變更結果/)
  expect(get).toHaveBeenCalledTimes(2)
  expect(revoke).toHaveBeenCalledTimes(1)
  expect(v.getByText('接收帳號 bob')).toBeTruthy()
})

function ptResult(revision: number, pt_resources: string[]) {
  const response = result()
  const pt = response.data.data.consents.find((item) => item.scope === 'pt')!
  Object.assign(pt, { granted: pt_resources.length > 0, revision, pt_resources })
  return response
}
describe('物理治療師逐項分享', () => {
  it('預設不選，只有確認後送出勾選的項目，取消勾選只移除該項', async () => {
    get
      .mockResolvedValueOnce(result())
      .mockResolvedValueOnce(ptResult(1, ['pain_log', 'ascent']))
      .mockResolvedValueOnce(ptResult(2, ['ascent']))
    put.mockResolvedValue(ok)
    const v = setup()
    const boxes = await v.findAllByRole('checkbox')
    expect(boxes).toHaveLength(4)
    for (const box of boxes) expect(box).not.toBeChecked()
    expect(v.getByText('儲存分享範圍')).toBeDisabled()
    fireEvent.press(v.getByLabelText('攀登紀錄'))
    fireEvent.press(v.getByLabelText('疼痛回報'))
    fireEvent.press(v.getByText('儲存分享範圍'))
    expect(v.getByText(/疼痛回報、攀登紀錄。儲存後不會自動分享/)).toBeTruthy()
    fireEvent.press(v.getByText('取消'))
    expect(put).not.toHaveBeenCalled()
    fireEvent.press(v.getByText('儲存分享範圍'))
    fireEvent.press(v.getByText('確認'))
    await v.findByText('已更新設定。')
    expect(put).toHaveBeenCalledWith(
      '/consents/pt',
      { revision: 0, granted: true, pt_resources: ['pain_log', 'ascent'] },
      { params: { expected_user_id: 'alice' } }
    )
    expect(v.getByLabelText('攀登紀錄')).toBeChecked()
    expect(v.getByText('儲存分享範圍')).toBeDisabled()
    fireEvent.press(v.getByLabelText('疼痛回報'))
    fireEvent.press(v.getByText('儲存分享範圍'))
    expect(v.getByText(/連結會立即失效：疼痛回報/)).toBeTruthy()
    fireEvent.press(v.getByText('確認'))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
    expect(put).toHaveBeenLastCalledWith(
      '/consents/pt',
      { revision: 1, granted: true, pt_resources: ['ascent'] },
      { params: { expected_user_id: 'alice' } }
    )
    await waitFor(() => expect(v.getByLabelText('疼痛回報')).not.toBeChecked())
    expect(revoke).not.toHaveBeenCalled()
  })
  it.each(['撤回', '清空'])('%s範圍不送出殘留的選項', async (method) => {
    get.mockResolvedValueOnce(ptResult(2, ['rehab_log'])).mockResolvedValueOnce(ptResult(3, []))
    put.mockResolvedValue(ok)
    const v = setup()
    expect(await v.findByLabelText('復健紀錄')).toBeChecked()
    if (method === '撤回') fireEvent.press(v.getByLabelText('撤回同意 · 物理治療師分享'))
    else {
      fireEvent.press(v.getByLabelText('復健紀錄'))
      fireEvent.press(v.getByText('儲存分享範圍'))
    }
    fireEvent.press(v.getByText('確認'))
    await v.findByText('已更新設定。')
    expect(put).toHaveBeenCalledWith(
      '/consents/pt',
      { revision: 2, granted: false },
      { params: { expected_user_id: 'alice' } }
    )
    expect(v.getByLabelText('復健紀錄')).not.toBeChecked()
  })
  it('切換帳號清除尚未儲存的選項和確認畫面', async () => {
    get.mockResolvedValue(result())
    const v = setup()
    fireEvent.press(await v.findByLabelText('疼痛回報'))
    fireEvent.press(v.getByText('儲存分享範圍'))
    mockAuth = { ...mockAuth, user: { id: 'bob' } }
    v.reload()
    expect(v.queryByText('確認')).toBeNull()
    expect(await v.findByLabelText('疼痛回報')).not.toBeChecked()
    expect(put).not.toHaveBeenCalled()
  })
  it('版本衝突只顯示重新讀取的選取範圍', async () => {
    get.mockResolvedValueOnce(result()).mockResolvedValueOnce(ptResult(2, ['ascent']))
    put.mockRejectedValueOnce({ response: { status: 409 } })
    const v = setup()
    fireEvent.press(await v.findByLabelText('就醫摘要'))
    fireEvent.press(v.getByText('儲存分享範圍'))
    fireEvent.press(v.getByText('確認'))
    await v.findByText(/其他裝置/)
    expect(v.getByLabelText('就醫摘要')).not.toBeChecked()
    expect(v.getByLabelText('攀登紀錄')).toBeChecked()
    expect(v.getByText('儲存分享範圍')).toBeDisabled()
    expect(put).toHaveBeenCalledTimes(1)
  })
  it('重新讀取相同版本後不保留舊草稿與待確認項目', async () => {
    get.mockResolvedValue(result())
    const v = setup()
    fireEvent.press(await v.findByLabelText('就醫摘要'))
    fireEvent.press(v.getByText('儲存分享範圍'))
    await act(async () => {
      await v.client.invalidateQueries({ queryKey: ['consents', 'alice'] })
    })
    await waitFor(() => expect(v.queryByText('確認')).toBeNull())
    expect(v.getByLabelText('就醫摘要')).not.toBeChecked()
    expect(put).not.toHaveBeenCalled()
  })
})

it.each([
  '治療師',
  '一般同意',
  '分享連結',
])('重讀時間與資料相同仍清除%s的確認視窗', async (kind) => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.now())
  get.mockResolvedValue(result(true, [share]))
  const v = setup()
  if (kind === '治療師') {
    fireEvent.press(await v.findByLabelText('就醫摘要'))
    fireEvent.press(v.getByText('儲存分享範圍'))
  } else {
    fireEvent.press(
      await v.findByLabelText(kind === '一般同意' ? '撤回同意 · 位置回報' : '停止與 bob 分享行程')
    )
  }
  expect(v.getByText('確認')).toBeTruthy()
  await act(async () => {
    await v.client.invalidateQueries({ queryKey: ['consents', 'alice'] })
  })
  expect(get).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(v.queryByText('確認')).toBeNull())
  expect(v.getByLabelText('就醫摘要')).not.toBeChecked()
  expect(put).not.toHaveBeenCalled()
  expect(revoke).not.toHaveBeenCalled()
})

it.each([
  '同意 · 位置回報',
  '停止與 bob 分享行程',
])('已知離線時不傳送「%s」，復連只重讀', async (action) => {
  const withShare = action.startsWith('停止')
  get.mockResolvedValue(result(withShare, withShare ? [share] : []))
  put.mockResolvedValue(ok)
  revoke.mockResolvedValue(ok)
  const v = setup()
  fireEvent.press(await v.findByLabelText(action))
  try {
    act(() => onlineManager.setOnline(false))
    fireEvent.press(v.getByText('確認'))
    await v.findByText(/目前離線，變更尚未送出/)
    expect(v.queryByText('已更新設定。')).toBeNull()
    expect(put).not.toHaveBeenCalled()
    expect(revoke).not.toHaveBeenCalled()
  } finally {
    act(() => onlineManager.setOnline(true))
  }
  await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(1))
  expect(put).not.toHaveBeenCalled()
  expect(revoke).not.toHaveBeenCalled()
})
