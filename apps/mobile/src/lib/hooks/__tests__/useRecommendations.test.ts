import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import { createElement } from 'react'
import { apiClient } from '@/lib/api'
import { useRecommendations, useTriggerRecommendation } from '../useRecommendations'

jest.mock('@/lib/api', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }))
jest.mock('@/store/authStore', () => ({
  useAuthStore: { getState: () => ({ user: { id: 'alice' }, status: 'signIn', isLoading: false }) },
}))
const mockedApiClient = apiClient as jest.Mocked<typeof apiClient>

// React Query 在不同事件迴圈通知訂閱者，將每次通知包進測試的 act。
beforeAll(() => notifyManager.setNotifyFunction((notify) => act(notify)))
afterAll(() => notifyManager.setNotifyFunction((notify) => notify()))

function createWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return ({ children }: { children: React.ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children)
}

const MOCK_RESPONSE = {
  items: [
    {
      id: 'r1',
      triggered_by: 'ascent',
      status: 'success',
      recommendation: {
        answer: '推薦你嘗試龍洞南壁的 5.10a 路線',
        sources: [
          {
            id: 's1',
            type: 'route',
            title: '藍色海灣',
            excerpt: '適合初中級者',
            url: 'https://example.com',
            score: 0.9,
          },
        ],
        context_ascents: [],
      },
      created_at: '2024-01-01T00:00:00Z',
    },
  ],
  total: 1,
}

describe('useRecommendations', () => {
  it('fetches recommendations with default pagination', async () => {
    mockedApiClient.get.mockResolvedValueOnce({
      data: { success: true, data: MOCK_RESPONSE.items, total: MOCK_RESPONSE.total },
    })
    const { result } = renderHook(() => useRecommendations('alice'), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.items).toHaveLength(1)
    expect(mockedApiClient.get).toHaveBeenCalledWith('/ai/recommendations', {
      params: { expected_user_id: 'alice', offset: 0, limit: 10 },
      signal: expect.anything(),
    })
  })

  it('fetches recommendations with custom pagination', async () => {
    const items = Array.from({ length: 15 }, (_, i) => ({
      ...MOCK_RESPONSE.items[0],
      id: String(i),
    }))
    for (const offset of [0, 5, 10])
      mockedApiClient.get.mockResolvedValueOnce({
        data: { success: true, data: items.slice(offset, offset + 5), total: 15 },
      })
    const { result } = renderHook(() => useRecommendations('alice', 5), {
      wrapper: createWrapper(),
    })
    await waitFor(() => expect(result.current.data?.items).toHaveLength(5))
    expect(result.current.isSuccess).toBe(true)
    for (const count of [10, 15]) {
      await act(async () => {
        const next = await result.current.fetchNextPage()
        expect(next.data?.items).toHaveLength(count)
      })
      await waitFor(() => expect(result.current.data?.items).toHaveLength(count))
    }
    expect(result.current.hasNextPage).toBe(false)
    expect(mockedApiClient.get).toHaveBeenCalledWith('/ai/recommendations', {
      params: { expected_user_id: 'alice', offset: 10, limit: 5 },
      signal: expect.anything(),
    })
  })
})

describe('useTriggerRecommendation', () => {
  it('posts to /ai/recommendations', async () => {
    mockedApiClient.post.mockResolvedValueOnce({ data: { data: {} } })
    const { result } = renderHook(() => useTriggerRecommendation('alice'), {
      wrapper: createWrapper(),
    })
    await act(async () => {
      await result.current.mutateAsync()
    })
    expect(mockedApiClient.post).toHaveBeenCalledWith('/ai/recommendations', undefined, {
      params: { expected_user_id: 'alice' },
      timeout: 60000,
    })
  })
})
