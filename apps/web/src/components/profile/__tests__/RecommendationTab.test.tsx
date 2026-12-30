import { keepPreviousData, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import apiClient from '@/lib/api/client'
import RecommendationTab from '../RecommendationTab'

let mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: (auth: typeof mockAuth) => unknown) => select(mockAuth), {
    getState: () => mockAuth,
  }),
}))
jest.mock('@/lib/api/client', () => ({ get: jest.fn(), post: jest.fn() }))
jest.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }))
jest.mock('@/components/ai/ChatMessage', () => ({
  MarkdownContent: ({ text }: { text: string }) => <span>{text}</span>,
}))
jest.mock('@/components/ai/SourceCard', () => ({ SourceCard: () => null }))
jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'zh',
}))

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
  const view = render(<RecommendationTab />, {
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

it('切換帳號不沿用舊推薦，登出時卸載', async () => {
  const { rerender } = open()
  expect(await screen.findByText('A 的推薦')).toBeVisible()
  get.mockResolvedValue(page('B 的推薦'))
  mockAuth.user.id = 'bob'
  rerender(<RecommendationTab />)
  expect(screen.queryByText('A 的推薦')).toBeNull()
  expect(await screen.findByText('B 的推薦')).toBeVisible()
  expect(get).toHaveBeenLastCalledWith('/ai/recommendations', {
    params: { expected_user_id: 'bob', offset: 0, limit: 10 },
    signal: expect.anything(),
  })
  mockAuth.status = 'signOut'
  rerender(<RecommendationTab />)
  expect(screen.queryByText('B 的推薦')).toBeNull()
})

it('離開時取消讀取，驗證中不發送新的請求', async () => {
  get.mockReturnValueOnce(new Promise(() => {}))
  const { rerender, unmount } = open()
  const signal = get.mock.calls[0][1]?.signal
  mockAuth.isLoading = true
  rerender(<RecommendationTab />)
  expect(signal?.aborted).toBe(true)
  expect(get).toHaveBeenCalledTimes(1)
  unmount()
})

it.each(['重讀', '分頁', '生成'])('%s收到 403 清除本人所有頁面與快取，重試從頭讀', async (mode) => {
  get.mockResolvedValueOnce(page('A 的推薦', 2))
  const { client } = open()
  expect(await screen.findByText('A 的推薦')).toBeVisible()
  const denied = { response: { status: 403 } }
  if (mode === '生成') {
    post.mockRejectedValueOnce(denied)
    fireEvent.click(screen.getByText('reRecommend'))
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/ai/recommendations', undefined, {
        params: alice,
        timeout: 60000,
      })
    )
  } else {
    get.mockRejectedValueOnce(denied)
    if (mode === '分頁') fireEvent.click(screen.getByText('loadMore'))
    else
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['ai-recommendations'] })
      })
  }
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.queryByText('A 的推薦')).toBeNull()
  expect(client.getQueriesData({ queryKey: ['ai-recommendations', 'alice'] })).toEqual([])
  get.mockResolvedValue(page('恢復後推薦'))
  fireEvent.click(screen.getByText('retry'))
  expect(await screen.findByText('恢復後推薦')).toBeVisible()
})

it('分頁發生 503 保留前頁，相同位移重試且不重複', async () => {
  get
    .mockResolvedValueOnce(page('A 的推薦', 2))
    .mockRejectedValueOnce({ response: { status: 503 } })
    .mockResolvedValueOnce(page('第二頁', 2))
  open()
  await screen.findByText('A 的推薦')
  fireEvent.click(screen.getByText('loadMore'))
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  expect(screen.getByText('A 的推薦')).toBeVisible()
  await waitFor(() => expect(screen.getByText('loadMore')).toBeEnabled())
  fireEvent.click(screen.getByText('loadMore'))
  await waitFor(() => expect(screen.getAllByText('triggeredByAscent')).toHaveLength(2))
  expect(get.mock.calls[1][1]?.params).toEqual({ ...alice, offset: 1, limit: 10 })
  expect(get.mock.calls[2][1]?.params).toEqual({ ...alice, offset: 1, limit: 10 })
  expect(screen.queryByText('loadMore')).toBeNull()
})

it('重新推薦成功後即使讀取清單暫時失敗，仍顯示剛取得的回答', async () => {
  open()
  await screen.findByText('A 的推薦')
  post.mockResolvedValueOnce({ data: { success: true, data: row('新推薦') } })
  get.mockRejectedValueOnce({ response: { status: 503 } })
  fireEvent.click(screen.getByText('reRecommend'))
  expect(await screen.findByText('新推薦')).toBeVisible()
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
    fireEvent.click(screen.getByText('loadMore'))
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  } else {
    post.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        finish = () => reject({ response: { status: 403 } })
      })
    )
    fireEvent.click(screen.getByText('reRecommend'))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  }
  get.mockResolvedValue(page('B 的推薦'))
  mockAuth.user.id = 'bob'
  rerender(<RecommendationTab />)
  await screen.findByText('B 的推薦')
  await act(async () => {
    finish()
  })
  expect(screen.getByText('B 的推薦')).toBeVisible()
  expect(screen.queryByText('舊分頁')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  get.mockResolvedValue(page('A 新資料'))
  mockAuth.user.id = 'alice'
  rerender(<RecommendationTab />)
  expect(screen.queryByText('B 的推薦')).toBeNull()
  expect(await screen.findByText('A 新資料')).toBeVisible()
  expect(get.mock.calls.at(-1)?.[1]?.params).toEqual({ ...alice, offset: 0, limit: 10 })
})
