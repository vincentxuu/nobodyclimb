import { createBucketListSchema } from '@nobodyclimb/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'
import { apiClient } from '@/lib/api'
import {
  useBucketList,
  useCreateBucketItem,
  usePublicBucketList,
  useUpdateBucketItem,
} from '../useBucketList'

jest.mock('@/lib/api', () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), put: jest.fn() },
}))
const mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: Function) => select(mockAuth), { getState: () => mockAuth }),
}))
beforeEach(() => {
  jest.resetAllMocks()
  Object.assign(mockAuth, { status: 'signIn', user: { id: 'alice' }, isLoading: false })
})
const api = apiClient as jest.Mocked<typeof apiClient>
function setup() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 300000, placeholderData: (prev: unknown) => prev },
      // 測試結束後讓整個 client 一起釋放，不排程五分鐘的 mutation GC。
      mutations: { gcTime: Infinity },
    },
  })
  return {
    wrapper: ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client }, children),
  }
}
const bio = { data: { success: true, data: { id: 'a', user_id: 'alice' } } }
const items = {
  data: {
    success: true,
    data: [
      { id: 'private', biography_id: 'a', is_public: 0 },
      { id: 'public', biography_id: 'a', is_public: 1 },
    ],
  },
}
it('本人查詢必須綁定帳號，切換後不沿用舊資料', async () => {
  api.get.mockResolvedValueOnce(bio).mockResolvedValueOnce(items)
  const hook = renderHook(() => useBucketList(), setup())
  await waitFor(() => expect(hook.result.current.data).toHaveLength(2))
  expect(api.get).toHaveBeenCalledWith(
    '/bucket-list/a',
    expect.objectContaining({ params: { expected_user_id: 'alice' } })
  )
  mockAuth.user.id = 'bob'
  api.get.mockResolvedValueOnce(bio)
  hook.rerender({})
  expect(hook.result.current.data).toBeUndefined()
  await waitFor(() => expect(hook.result.current.isError).toBe(true))
  expect(api.get).toHaveBeenCalledTimes(3)
})
it('登入狀態未確認時不請求個人資料', () => {
  mockAuth.isLoading = true
  renderHook(() => useBucketList(), setup())
  expect(api.get).not.toHaveBeenCalled()
})
it('公開清單與本人清單不可共用快取，不帶本人參數且過濾非公開項目', async () => {
  api.get.mockResolvedValueOnce(bio).mockResolvedValueOnce(items).mockResolvedValueOnce(items)
  const options = setup()
  const own = renderHook(() => useBucketList(), options)
  await waitFor(() => expect(own.result.current.data).toHaveLength(2))
  const pub = renderHook(() => usePublicBucketList('a'), options)
  await waitFor(() => expect(pub.result.current.data?.map((item) => item.id)).toEqual(['public']))
  expect(api.get.mock.calls[2][0]).toBe('/bucket-list/a')
  expect(api.get.mock.calls[2][1]?.params).toBeUndefined()
})
it('新建與修改要求綁定帳號，修改舊項目時未變更公開開關不覆寫設定', async () => {
  api.post.mockResolvedValue({ data: { success: true } })
  api.put.mockResolvedValue({ data: { success: true } })
  const create = renderHook(() => useCreateBucketItem(), setup())
  const data = createBucketListSchema.parse({ title: '目標', is_public: false })
  await act(async () => {
    await create.result.current.mutateAsync(data)
  })
  expect(api.post).toHaveBeenCalledWith('/bucket-list', { ...data, expected_user_id: 'alice' })
  const edit = renderHook(() => useUpdateBucketItem(), setup())
  await act(async () => {
    await edit.result.current.mutateAsync({ id: 'x', data: { title: '保留', is_public: true } })
  })
  expect(api.put).toHaveBeenCalledWith('/bucket-list/x', {
    title: '保留',
    expected_user_id: 'alice',
  })
  await act(async () => {
    await edit.result.current.mutateAsync({
      id: 'x',
      data: { title: '公開', is_public: true, visibility_confirmed: true },
    })
  })
  expect(api.put).toHaveBeenCalledWith('/bucket-list/x', {
    title: '公開',
    expected_user_id: 'alice',
    is_public: true,
    visibility_confirmed: true,
  })
  mockAuth.user.id = 'bob'
  await act(async () => {
    await expect(create.result.current.mutateAsync(data)).rejects.toThrow('帳號已變更')
  })
  expect(api.post).toHaveBeenCalledTimes(1)
})

it('切換帳號時取消未完成的本人清單，晚到的回應不取代新清單', async () => {
  let finish!: (value: typeof items) => void
  const delayed = new Promise<typeof items>((resolve) => {
    finish = resolve
  })
  api.get
    .mockResolvedValueOnce(bio)
    .mockReturnValueOnce(delayed as unknown as ReturnType<typeof api.get>)
    .mockResolvedValueOnce({ data: { success: true, data: { id: 'b', user_id: 'bob' } } })
    .mockResolvedValueOnce({
      data: { success: true, data: [{ id: 'bob-only', biography_id: 'b' }] },
    })
  const hook = renderHook(() => useBucketList(), setup())
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
  const signal = api.get.mock.calls[1][1]?.signal
  mockAuth.user.id = 'bob'
  hook.rerender({})
  await waitFor(() => expect(hook.result.current.data?.[0]?.id).toBe('bob-only'))
  expect(signal?.aborted).toBe(true)
  await act(async () => {
    finish(items)
    await delayed
  })
  expect(hook.result.current.data?.map((row) => row.id)).toEqual(['bob-only'])
})
