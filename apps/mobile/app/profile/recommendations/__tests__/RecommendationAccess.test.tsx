import { keepPreviousData, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { FlatList } from 'react-native'
import { apiClient } from '@/lib/api'
import RecommendationsScreen from '../index'

let mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: (auth: typeof mockAuth) => unknown) => select(mockAuth), {
    getState: () => mockAuth,
  }),
}))
jest.mock('@/lib/api', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }))
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn() }) }))
jest.mock('@/components/ui/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }))

const get = jest.mocked(apiClient.get)
const post = jest.mocked(apiClient.post)
const row = (answer: string) => ({
  id: answer,
  created_at: '2026-01-01',
  status: 'success',
  triggered_by: 'ascent',
  recommendation: { answer, sources: [], context_ascents: [] },
})
const page = (answer: string, total = 1) => ({
  data: { success: true, data: [row(answer)], total },
})
const alice = { expected_user_id: 'alice' }
function open() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, placeholderData: keepPreviousData, gcTime: 0 } },
  })
  const view = render(<RecommendationsScreen />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  return { ...view, client }
}
beforeEach(() => {
  mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
  get.mockReset().mockResolvedValue(page('A 的推薦'))
  post.mockReset()
})
it('讀取正式 API 的 data 陣列與 total，切換帳號或登出立即清理舊資料', async () => {
  const { rerender } = open()
  expect(await screen.findByText('A 的推薦')).toBeTruthy()
  get.mockResolvedValue(page('B 的推薦'))
  mockAuth.user.id = 'bob'
  rerender(<RecommendationsScreen />)
  expect(screen.queryByText('A 的推薦')).toBeNull()
  expect(await screen.findByText('B 的推薦')).toBeTruthy()
  expect(get).toHaveBeenLastCalledWith('/ai/recommendations', {
    params: { expected_user_id: 'bob', offset: 0, limit: 10 },
    signal: expect.anything(),
  })
  mockAuth.status = 'signOut'
  rerender(<RecommendationsScreen />)
  expect(screen.queryByText('B 的推薦')).toBeNull()
})
it('離開即取消查詢，驗證中不發請求', () => {
  get.mockReturnValueOnce(new Promise(() => {}))
  const { rerender } = open()
  const signal = get.mock.calls[0][1]?.signal
  mockAuth.isLoading = true
  rerender(<RecommendationsScreen />)
  expect(signal?.aborted).toBe(true)
  expect(get).toHaveBeenCalledTimes(1)
})
it.each(['重讀', '分頁', '生成'])('%s收到 401 清除所有私人推薦，重試從頭讀', async (mode) => {
  get.mockResolvedValueOnce(page('A 的推薦', 2))
  const { client } = open()
  expect(await screen.findByText('A 的推薦')).toBeTruthy()
  const denied = { response: { status: 401 } }
  if (mode === '生成') {
    post.mockRejectedValueOnce(denied)
    fireEvent.press(screen.getByLabelText('重新推薦'))
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/ai/recommendations',
        undefined,
        expect.objectContaining({ params: alice })
      )
    )
  } else {
    get.mockRejectedValueOnce(denied)
    if (mode === '分頁') fireEvent(screen.UNSAFE_getByType(FlatList), 'onEndReached')
    else
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['recommendations'] })
      })
  }
  expect(await screen.findByText('重新載入')).toBeTruthy()
  expect(screen.queryByText('A 的推薦')).toBeNull()
  expect(client.getQueriesData({ queryKey: ['recommendations', 'alice'] })).toEqual([])
  get.mockResolvedValue(page('恢復後推薦'))
  fireEvent.press(screen.getByText('重新載入'))
  expect(await screen.findByText('恢復後推薦')).toBeTruthy()
})
it('同一頁重複觸底只要求一次，503 保留清單，下次從同一位移重試', async () => {
  get
    .mockResolvedValueOnce(page('A 的推薦', 2))
    .mockRejectedValueOnce({ response: { status: 503 } })
    .mockResolvedValueOnce(page('第二頁', 2))
  open()
  await screen.findByText('A 的推薦')
  const end = () => fireEvent(screen.UNSAFE_getByType(FlatList), 'onEndReached')
  await act(async () => {
    end()
    end()
  })
  expect(get).toHaveBeenCalledTimes(2)
  expect(screen.getByText('A 的推薦')).toBeTruthy()
  await act(async () => {
    end()
  })
  await waitFor(() => expect(screen.getAllByText('完攀後推薦')).toHaveLength(2))
  expect(get.mock.calls[1][1]?.params).toEqual({ ...alice, offset: 1, limit: 10 })
  expect(get.mock.calls[2][1]?.params).toEqual({ ...alice, offset: 1, limit: 10 })
})

it('重新推薦成功後即使讀取清單暫時失敗，仍顯示剛取得的回答', async () => {
  open()
  await screen.findByText('A 的推薦')
  post.mockResolvedValueOnce({ data: { success: true, data: row('新推薦') } })
  get.mockRejectedValueOnce({ response: { status: 503 } })
  fireEvent.press(screen.getByLabelText('重新推薦'))
  expect(await screen.findByText('新推薦')).toBeTruthy()
  expect(get).toHaveBeenCalledTimes(2)
})
it.each([
  '分頁',
  '生成',
])('切換帳號後捨棄尚未完成的%s請求，回到原帳號時重取第一頁', async (mode) => {
  get.mockResolvedValueOnce(page('A 的推薦', 2))
  const { rerender } = open()
  await screen.findByText('A 的推薦')
  let finish!: () => void
  if (mode === '分頁') {
    get.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve(page('舊分頁', 2))
      })
    )
    fireEvent(screen.UNSAFE_getByType(FlatList), 'onEndReached')
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  } else {
    post.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        finish = () => reject({ response: { status: 403 } })
      })
    )
    fireEvent.press(screen.getByLabelText('重新推薦'))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  }
  get.mockResolvedValue(page('B 的推薦'))
  mockAuth.user.id = 'bob'
  rerender(<RecommendationsScreen />)
  await screen.findByText('B 的推薦')
  await act(async () => {
    finish()
  })
  expect(screen.getByText('B 的推薦')).toBeTruthy()
  expect(screen.queryByText('舊分頁')).toBeNull()
  expect(screen.queryByText('重新載入')).toBeNull()
  get.mockResolvedValue(page('A 新資料'))
  mockAuth.user.id = 'alice'
  rerender(<RecommendationsScreen />)
  expect(screen.queryByText('B 的推薦')).toBeNull()
  expect(await screen.findByText('A 新資料')).toBeTruthy()
  expect(get.mock.calls.at(-1)?.[1]?.params).toEqual({ ...alice, offset: 0, limit: 10 })
})
