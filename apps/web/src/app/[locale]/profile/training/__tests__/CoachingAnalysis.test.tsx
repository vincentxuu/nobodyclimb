import { keepPreviousData, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import apiClient from '@/lib/api/client'
import TrainingPage from '../page'

let mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: (auth: typeof mockAuth) => unknown) => select(mockAuth), {
    getState: () => mockAuth,
  }),
}))
jest.mock('@/lib/api/client', () => ({ get: jest.fn() }))
jest.mock(
  '@/components/profile/layout/ProfilePageLayout',
  () =>
    ({ children }: { children: ReactNode }) =>
      children
)
jest.mock('@/components/profile/ProfilePageTitle', () => () => null)

const get = jest.mocked(apiClient.get)
const reply = (level: string) => ({
  data: {
    success: true,
    data: { level, goals: [], weaknesses: [], totalAscents: 2, uniqueCrags: 1 },
  },
})
function openTraining() {
  const client = new QueryClient({
    defaultOptions: { queries: { placeholderData: keepPreviousData } },
  })
  const result = render(<TrainingPage />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  return { ...result, client }
}

beforeEach(() => {
  get.mockReset()
  mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
})

it('登出及登入資訊載入時不查詢，即使仍有舊帳號 ID', () => {
  mockAuth.status = 'signOut'
  const { rerender } = openTraining()
  mockAuth = { ...mockAuth, status: 'signIn', isLoading: true }
  rerender(<TrainingPage />)
  expect(get).not.toHaveBeenCalled()
})

it('依帳號查詢，不沿用上一帳號的畫面，目標異動可透過前綴刷新分析', async () => {
  get.mockResolvedValueOnce(reply('Alice')).mockResolvedValueOnce(reply('Bob'))
  const { client, rerender } = openTraining()
  await screen.findByText('Alice')
  expect(get).toHaveBeenCalledWith(
    '/coaching/analysis',
    expect.objectContaining({ params: { expected_user_id: 'alice' } })
  )
  mockAuth.user = { id: 'bob' }
  rerender(<TrainingPage />)
  expect(screen.queryByText('Alice')).toBeNull()
  await screen.findByText('Bob')
  expect(get).toHaveBeenLastCalledWith(
    '/coaching/analysis',
    expect.objectContaining({ params: { expected_user_id: 'bob' } })
  )
  get.mockResolvedValueOnce(reply('Bob updated'))
  await act(() => client.invalidateQueries({ queryKey: ['coaching-analysis'] }))
  await screen.findByText('Bob updated')
  expect(client.getQueryData(['coaching-analysis', 'bob'])).toMatchObject({ level: 'Bob updated' })
  mockAuth.status = 'signOut'
  rerender(<TrainingPage />)
  expect(screen.queryByText('Bob updated')).toBeNull()
  expect(get).toHaveBeenCalledTimes(3)
})

it('切換帳號中止舊請求，忽略晚回資料', async () => {
  let finish!: (value: ReturnType<typeof reply>) => void
  get
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    .mockResolvedValueOnce(reply('Bob'))
  const { client, rerender } = openTraining()
  const signal = get.mock.calls[0][1]?.signal
  mockAuth.user = { id: 'bob' }
  rerender(<TrainingPage />)
  await screen.findByText('Bob')
  expect(signal?.aborted).toBe(true)
  await act(async () => finish(reply('Alice')))
  expect(screen.queryByText('Alice')).toBeNull()
  expect(client.getQueryData(['coaching-analysis', 'alice'])).toBeUndefined()
  expect(client.getQueryData(['coaching-analysis', 'bob'])).toMatchObject({ level: 'Bob' })
})
