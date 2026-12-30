import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'
import { apiClient } from '@/lib/api'
import {
  useCreateAscent,
  useDeleteAscent,
  useMyAscentStats,
  useMyAscents,
  useUpdateAscent,
} from '../useAscents'

jest.mock('@/lib/api', () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}))
const mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: Function) => select(mockAuth), { getState: () => mockAuth }),
}))
beforeEach(() => {
  jest.resetAllMocks()
  Object.assign(mockAuth, { status: 'signIn', user: { id: 'alice' }, isLoading: false })
})
afterEach(() => onlineManager.setOnline(true))
const aliceConfig = { params: { expected_user_id: 'alice' } }
const mockedApiClient = apiClient as jest.Mocked<typeof apiClient>

const createWrapper = (
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 300000 } },
  })
) => {
  return ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children)
}

describe('useMyAscents', () => {
  it('fetches ascents and returns data', async () => {
    mockedApiClient.get.mockResolvedValueOnce({
      data: { data: { ascents: [], total: 0, page: 1, limit: 10 } },
    })
    const { result } = renderHook(() => useMyAscents(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual({ ascents: [], total: 0, page: 1, limit: 10 })
  })

  it('passes filters as query params', async () => {
    mockedApiClient.get.mockResolvedValueOnce({ data: { data: { ascents: [], total: 0 } } })
    renderHook(() => useMyAscents({ ascent_type: 'redpoint', page: 2 }), {
      wrapper: createWrapper(),
    })
    await waitFor(() =>
      expect(mockedApiClient.get).toHaveBeenCalledWith(
        expect.stringContaining('ascent_type=redpoint'),
        { ...aliceConfig, signal: expect.anything() }
      )
    )
  })
})

describe('useMyAscentStats', () => {
  it('fetches stats successfully', async () => {
    mockedApiClient.get.mockResolvedValueOnce({
      data: { data: { total: 42, unique_routes: 30 } },
    })
    const { result } = renderHook(() => useMyAscentStats(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data.total).toBe(42)
  })
})

describe('useCreateAscent', () => {
  const operationId = expect.stringMatching(/^nc1_\d{13}_[a-zA-Z0-9]{24}$/)

  it('透過支援隱私設定的 API 新增攀登紀錄', async () => {
    mockedApiClient.post.mockResolvedValueOnce({ data: { data: { id: 'abc' } } })
    const { result } = renderHook(() => useCreateAscent(), { wrapper: createWrapper() })
    act(() => result.current.mutate({ ascent_type: 'redpoint', route_id: 'r1' }))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mockedApiClient.post).toHaveBeenCalledWith(
      '/ascents/with-privacy',
      { ascent_type: 'redpoint', route_id: 'r1', operation_id: operationId },
      aliceConfig
    )
  })

  it.each([true, false])('同內容另建使用不同操作識別碼，首次回應遺失 %s', async (lost) => {
    const body = Object.freeze({
      route_id: 'r1',
      ascent_type: 'flash',
      notes: '保留攀登心得',
      is_public: false,
    } as const)
    const error = { isAxiosError: true, code: 'ERR_NETWORK' }
    if (lost) mockedApiClient.post.mockRejectedValueOnce(error)
    else mockedApiClient.post.mockResolvedValueOnce({ data: { data: { id: 'first' } } })
    mockedApiClient.post.mockResolvedValueOnce({ data: { data: { id: 'second' } } })
    const { result } = renderHook(() => useCreateAscent(), { wrapper: createWrapper() })
    act(() => result.current.mutate(body))
    if (lost) await waitFor(() => expect(result.current.error).toBe(error))
    else await waitFor(() => expect(result.current.data?.id).toBe('first'))
    expect(mockedApiClient.post).toHaveBeenCalledTimes(1)
    expect(result.current.variables).toEqual(body)
    act(() => result.current.mutate(body))
    await waitFor(() => expect(result.current.data?.id).toBe('second'))
    expect(mockedApiClient.post).toHaveBeenCalledTimes(2)
    const [first, second] = mockedApiClient.post.mock.calls
    for (const call of [first, second]) {
      expect(call).toEqual([
        '/ascents/with-privacy',
        { ...body, operation_id: operationId },
        aliceConfig,
      ])
    }
    expect(first[1]).not.toEqual(second[1])
    expect(body).not.toHaveProperty('operation_id')
  })

  it('舊 API 不支援隱私設定時不退回預設公開的路徑', async () => {
    const error = { response: { status: 404 } }
    mockedApiClient.post.mockRejectedValueOnce(error)
    const body = { ascent_type: 'redpoint', route_id: 'r1' } as const
    const { result } = renderHook(() => useCreateAscent(), { wrapper: createWrapper() })
    act(() => result.current.mutate(body))
    await waitFor(() => expect(result.current.error).toBe(error))
    expect(mockedApiClient.post).toHaveBeenCalledTimes(1)
    expect(mockedApiClient.post).toHaveBeenCalledWith(
      '/ascents/with-privacy',
      { ...body, operation_id: operationId },
      aliceConfig
    )
  })

  it.each([
    { owner: 'alice', status: 503, refresh: true },
    { owner: 'alice', status: 404, refresh: false },
    { owner: 'bob', status: 503, refresh: false },
  ])('新增收到 $status 時不自動重送，僅原帳號仍登入時核對結果 ($owner)', async ({
    owner,
    status,
    refresh,
  }) => {
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: 1, retryDelay: 0 } },
    })
    const alice = ['ascents', 'private', 'alice', 'list', {}]
    const bob = ['ascents', 'private', 'bob', 'list', {}]
    const route = ['ascents', 'route', 'r', 5]
    for (const key of [alice, bob, route]) client.setQueryData(key, {})
    const error = { isAxiosError: true, response: { status } }
    mockedApiClient.post.mockImplementation(async () => {
      mockAuth.user.id = owner
      throw error
    })
    const { result } = renderHook(() => useCreateAscent(), { wrapper: createWrapper(client) })
    const onError = jest.fn()
    act(() => result.current.mutate({ route_id: 'r', ascent_type: 'flash' }, { onError }))
    await waitFor(() => expect(onError.mock.calls[0]?.[0]).toBe(error))
    expect(mockedApiClient.post).toHaveBeenCalledTimes(1)
    expect(client.getQueryState(alice)?.isInvalidated).toBe(refresh)
    expect(client.getQueryState(bob)?.isInvalidated).toBe(false)
    expect(client.getQueryState(route)?.isInvalidated).toBe(false)
    client.clear()
  })
})

describe('useDeleteAscent', () => {
  it('sends DELETE request with correct id', async () => {
    mockedApiClient.delete.mockResolvedValueOnce({ data: {} })
    const { result } = renderHook(() => useDeleteAscent(), { wrapper: createWrapper() })
    act(() => result.current.mutate('ascent-123'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mockedApiClient.delete).toHaveBeenCalledWith('/ascents/ascent-123', aliceConfig)
  })
})

const page = (id: string) => ({
  data: {
    success: true,
    data: [{ id: 'a', user_id: id, notes: id }],
    pagination: { page: 1, total: 11, total_pages: 2, limit: 10 },
  },
})
const stats = (id: string) => ({
  data: {
    success: true,
    data: { total_ascents: id === 'alice' ? 11 : 33, recent_ascents: [{ user_id: id }] },
  },
})
const usePrivateData = () => ({ list: useMyAscents(), stats: useMyAscentStats() })

it('共用快取時切換帳號立即清除列表和統計，保留真實分頁', async () => {
  mockedApiClient.get
    .mockResolvedValueOnce(page('alice'))
    .mockResolvedValueOnce(stats('alice'))
    .mockResolvedValueOnce(page('bob'))
    .mockResolvedValueOnce(stats('bob'))
  const { result, rerender } = renderHook(usePrivateData, { wrapper: createWrapper() })
  await waitFor(() => expect(result.current.stats.data?.total_ascents).toBe(11))
  expect(result.current.list.data).toMatchObject({
    ascents: [{ notes: 'alice' }],
    total: 11,
    total_pages: 2,
  })
  expect(mockedApiClient.get).toHaveBeenCalledWith('/ascents/stats', {
    ...aliceConfig,
    signal: expect.anything(),
  })
  mockAuth.user.id = 'bob'
  rerender({})
  expect(result.current.list.data).toBeUndefined()
  expect(result.current.stats.data).toBeUndefined()
  await waitFor(() => expect(result.current.stats.data?.total_ascents).toBe(33))
  expect(result.current.list.data.ascents[0].notes).toBe('bob')
  expect(mockedApiClient.get).toHaveBeenCalledTimes(4)
})
it('未驗證和登出時不送出查詢', () => {
  mockAuth.isLoading = true
  const { rerender } = renderHook(usePrivateData, { wrapper: createWrapper() })
  mockAuth.status = 'signOut'
  mockAuth.isLoading = false
  rerender({})
  expect(mockedApiClient.get).not.toHaveBeenCalled()
})
it('拒收其他帳號的列表與近期攀登', async () => {
  mockedApiClient.get.mockResolvedValueOnce(page('bob')).mockResolvedValueOnce(stats('bob'))
  const { result } = renderHook(usePrivateData, { wrapper: createWrapper() })
  await waitFor(() =>
    expect(result.current.list.isError && result.current.stats.isError).toBe(true)
  )
  expect(result.current.list.data).toBeUndefined()
  expect(result.current.stats.data).toBeUndefined()
})
it('切換帳號會取消待回覆的查詢，晚到的資料無法蓋過新帳號', async () => {
  let finish!: (value: unknown) => void
  mockedApiClient.get
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    .mockResolvedValueOnce(page('bob'))
  const { result, rerender } = renderHook(() => useMyAscents(), { wrapper: createWrapper() })
  const signal = mockedApiClient.get.mock.calls[0][1]?.signal
  mockAuth.user.id = 'bob'
  rerender({})
  expect(signal?.aborted).toBe(true)
  await waitFor(() => expect(result.current.data?.ascents[0].notes).toBe('bob'))
  await act(async () => finish(page('alice')))
  expect(result.current.data.ascents[0].notes).toBe('bob')
})
it('離線暫停三種異動，換帳號後恢復網路不能重送', async () => {
  const client = new QueryClient()
  onlineManager.setOnline(false)
  const { result, rerender } = renderHook(
    () => ({ create: useCreateAscent(), edit: useUpdateAscent(), remove: useDeleteAscent() }),
    { wrapper: createWrapper(client) }
  )
  act(() => {
    result.current.create.mutate({ route_id: 'r', ascent_type: 'flash' })
    result.current.edit.mutate({ id: 'a', body: { notes: 'private' } })
    result.current.remove.mutate('a')
  })
  await waitFor(() => expect(Object.values(result.current).every((m) => m.isPaused)).toBe(true))
  mockAuth.user.id = 'bob'
  rerender({})
  const paused = client.getMutationCache().getAll()
  expect(paused).toHaveLength(3)
  await act(async () => {
    onlineManager.setOnline(true)
    await client.resumePausedMutations()
  })
  await waitFor(() =>
    expect(paused.map((m) => m.state.status)).toEqual(['error', 'error', 'error'])
  )
  expect(mockedApiClient.post).not.toHaveBeenCalled()
  expect(mockedApiClient.put).not.toHaveBeenCalled()
  expect(mockedApiClient.delete).not.toHaveBeenCalled()
})
it('編輯附帶原帳號，避免切換憑證時錯寫', async () => {
  mockedApiClient.put.mockResolvedValueOnce({ data: { data: { id: 'a' } } })
  const { result } = renderHook(() => useUpdateAscent(), { wrapper: createWrapper() })
  await act(async () => {
    await result.current.mutateAsync({ id: 'a', body: { notes: 'private' } })
  })
  await waitFor(() => expect(result.current.isSuccess).toBe(true))
  expect(mockedApiClient.put).toHaveBeenCalledWith('/ascents/a', { notes: 'private' }, aliceConfig)
})

it('新增只更新當前帳號和公開路線的快取', async () => {
  const client = new QueryClient()
  const alice = ['ascents', 'private', 'alice', 'stats']
  const bob = ['ascents', 'private', 'bob', 'stats']
  const route = ['ascents', 'route', 'r', 5]
  for (const key of [alice, bob, route]) client.setQueryData(key, {})
  mockedApiClient.post.mockResolvedValueOnce({ data: { data: { id: 'a' } } })
  const { result } = renderHook(() => useCreateAscent(), { wrapper: createWrapper(client) })
  act(() => result.current.mutate({ route_id: 'r', ascent_type: 'flash' }))
  await waitFor(() => expect(result.current.isSuccess).toBe(true))
  expect(client.getQueryState(alice)?.isInvalidated).toBe(true)
  expect(client.getQueryState(route)?.isInvalidated).toBe(true)
  expect(client.getQueryState(bob)?.isInvalidated).toBe(false)
  client.clear()
})
