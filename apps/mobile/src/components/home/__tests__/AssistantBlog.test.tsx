import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react-native'
import BlogListScreen from '../../../../app/blog/index'

let mockCategory: string
const mockGet = jest.fn()
jest.mock('@/lib/api', () => ({ apiClient: { get: (...args: unknown[]) => mockGet(...args) } }))
jest.mock('@/lib/hooks', () => jest.requireActual('@/lib/hooks/usePosts'))
jest.mock('@/store/authStore', () => ({ useAuthStore: () => ({ isAuthenticated: false }) }))
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ category: mockCategory }),
  useRouter: () => ({ setParams: jest.fn() }),
}))
jest.mock('react-native-reanimated', () => ({
  ...jest.requireActual('react-native-reanimated'),
  __esModule: true,
  FadeInDown: { duration: () => ({ delay: jest.fn() }) },
}))
jest.mock('expo-image', () => ({ Image: jest.requireActual('react-native').Image }))

beforeEach(() => {
  mockCategory = 'injury'
  mockGet.mockReset()
})

it('傷害防護捷徑使用伺服器分類，換分類與清除時不混用文章快取', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false, staleTime: Infinity } },
  })
  mockGet.mockImplementation(async (_path, { params: { category } }) => ({
    data: {
      data: [
        {
          id: '1',
          title: category ? category + ' 文章' : '一般文章',
          category: category ?? 'travel',
          created_at: '2026-12-20',
        },
      ],
    },
  }))
  render(
    <QueryClientProvider client={client}>
      <BlogListScreen />
    </QueryClientProvider>
  )
  expect(await screen.findByText('injury 文章')).toBeTruthy()
  expect(mockGet).toHaveBeenCalledWith('/posts', {
    params: { page: 1, limit: 9, category: 'injury' },
  })
  fireEvent.press(screen.getByText('裝備分享'))
  expect(await screen.findByText('gear 文章')).toBeTruthy()
  expect(screen.queryByText('injury 文章')).toBeNull()
  fireEvent.press(screen.getByText('清除'))
  expect(await screen.findByText('一般文章')).toBeTruthy()
  expect(screen.queryByText('gear 文章')).toBeNull()
  fireEvent.press(screen.getByText('傷害防護'))
  expect(await screen.findByText('injury 文章')).toBeTruthy()
  expect(mockGet).toHaveBeenCalledTimes(3)
})

it('載入第二頁後由首頁深連結切換分類，從新分類第一頁開始', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  })
  mockGet.mockImplementation(async (_path, { params: { category, page } }) => ({
    data: {
      data: [
        {
          id: category + page,
          title: category + ' 第' + page + '頁',
          category,
          created_at: '2026-12-20',
        },
      ],
      pagination: { page, total_pages: 2 },
    },
  }))
  const list = () => (
    <QueryClientProvider client={client}>
      <BlogListScreen />
    </QueryClientProvider>
  )
  const { rerender } = render(list())
  fireEvent.press(await screen.findByText('載入更多'))
  expect(await screen.findByText('injury 第2頁')).toBeTruthy()

  mockCategory = 'gear'
  rerender(list())
  expect(mockGet).toHaveBeenLastCalledWith('/posts', {
    params: { page: 1, limit: 9, category: 'gear' },
  })
  expect(await screen.findByText('gear 第1頁')).toBeTruthy()
  expect(screen.queryByText('injury 第2頁')).toBeNull()
})
