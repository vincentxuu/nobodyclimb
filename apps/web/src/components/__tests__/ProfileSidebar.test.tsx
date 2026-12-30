import { keepPreviousData, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import apiClient from '@/lib/api/client'
import ProfileSidebar from '../ProfileSidebar'

let mockAuth = {
  status: 'signIn',
  isLoading: false,
  user: { id: 'alice', username: 'Alice', email: 'alice@example.test' },
}
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: (auth: typeof mockAuth) => unknown) => select(mockAuth), {
    getState: () => mockAuth,
  }),
}))
jest.mock('@/lib/api/client', () => ({ get: jest.fn() }))
jest.mock('@/components/rank/RankBadge', () => ({
  RankBadge: ({ tier }: { tier: string }) => <span>{tier}</span>,
}))
jest.mock('@/components/ui/avatar-with-fallback', () => ({ AvatarWithFallback: () => null }))
jest.mock('framer-motion', () => ({ motion: { div: 'div' } }))
jest.mock('next/navigation', () => ({
  usePathname: () => '/profile',
  useRouter: () => ({ push: jest.fn() }),
}))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))

const get = jest.mocked(apiClient.get)
const quota = (tier: string) => ({ data: { data: { tier } } })
const bob = { id: 'bob', username: 'Bob', email: 'bob@example.test' }
function open() {
  const client = new QueryClient({
    defaultOptions: { queries: { placeholderData: keepPreviousData } },
  })
  const view = render(<ProfileSidebar />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  return { ...view, client }
}
beforeEach(() => {
  mockAuth = {
    status: 'signIn',
    isLoading: false,
    user: { id: 'alice', username: 'Alice', email: 'alice@example.test' },
  }
  get.mockReset().mockResolvedValue(quota('foothill'))
})

it('切換帳號不能沿用前一人的等級，暫時顯示空白直到收到本人的額度', async () => {
  const { rerender } = open()
  expect(await screen.findByText('foothill')).toBeVisible()
  get.mockResolvedValue(quota('summit'))
  mockAuth.user = bob
  rerender(<ProfileSidebar />)
  expect(screen.queryByText('foothill')).toBeNull()
  expect(await screen.findByText('summit')).toBeVisible()
  expect(get).toHaveBeenCalledTimes(2)
  for (const [index, owner] of ['alice', 'bob'].entries())
    expect(get).toHaveBeenNthCalledWith(index + 1, '/ai/quota/me', {
      signal: expect.anything(),
      params: { expected_user_id: owner },
    })
})
it.each(['驗證中', '登出'])('%s時，即使保留 user 也不能顯示或讀取私人資料', async (mode) => {
  mockAuth.isLoading = mode === '驗證中'
  if (mode === '登出') mockAuth.status = 'signOut'
  open()
  expect(screen.queryByText('Alice')).toBeNull()
  expect(screen.queryByText('alice@example.test')).toBeNull()
  expect(get).not.toHaveBeenCalled()
})
it.each([401, 403, 503])('重新讀取遇到 %d 時只清除無權限的額度', async (status) => {
  const { client } = open()
  expect(await screen.findByText('foothill')).toBeVisible()
  get.mockRejectedValueOnce({ response: { status } })
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['ai-quota-me'] })
  })
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  if (status === 503) expect(screen.getByText('foothill')).toBeVisible()
  else await waitFor(() => expect(screen.queryByText('foothill')).toBeNull())
})
it('舊帳號額度較晚到達仍顯示新帳號的等級', async () => {
  let finish!: () => void
  get
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve(quota('foothill'))
      })
    )
    .mockResolvedValue(quota('summit'))
  const { rerender } = open()
  mockAuth.user = bob
  rerender(<ProfileSidebar />)
  await act(async () => {
    finish()
  })
  expect(await screen.findByText('summit')).toBeVisible()
  expect(screen.queryByText('foothill')).toBeNull()
})
