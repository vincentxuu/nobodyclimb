import type { UserMemory } from '@nobodyclimb/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'
import { apiClient } from '@/lib/api'
import {
  useAiMemory,
  useAiMemorySource,
  useDeleteAiMemory,
  useUpdateAiMemory,
} from '../useAiMemory'

jest.mock('@/lib/api', () => ({ apiClient: { get: jest.fn(), put: jest.fn(), delete: jest.fn() } }))
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: Function) => select(mockAuth), { getState: () => mockAuth }),
}))
const mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
const mockedApiClient = apiClient as jest.Mocked<typeof apiClient>

const createWrapper =
  (queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) =>
  ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children)

const alice: UserMemory = {
  id: '1',
  user_id: 'alice',
  memory_key: 'climbing_level',
  memory_type: 'fact',
  content: '5.10a',
  updated_at: '2024-01-01T00:00:00Z',
  revision: 2,
  editable: true,
  source: 'automatic',
  source_message_id: 'm1',
}
const bob: UserMemory = { ...alice, id: '2', user_id: 'bob', content: 'V2' }

beforeEach(() => {
  jest.resetAllMocks()
  Object.assign(mockAuth, { status: 'signIn', user: { id: 'alice' }, isLoading: false })
})

describe('useAiMemory', () => {
  it('fetches AI memories from /ai/memory', async () => {
    const memories = [alice, { ...alice, id: '3', memory_key: 'preferred_region', content: '龍洞' }]
    mockedApiClient.get.mockResolvedValueOnce({ data: { data: memories } })
    const { result } = renderHook(() => useAiMemory(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual(memories)
    expect(mockedApiClient.get).toHaveBeenCalledWith('/ai/memory', { signal: expect.anything() })
  })

  it('returns empty array when no memories', async () => {
    mockedApiClient.get.mockResolvedValueOnce({ data: { data: [] } })
    const { result } = renderHook(() => useAiMemory(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toHaveLength(0)
  })

  it('does not fetch during sign-in transition or after logout', () => {
    mockAuth.isLoading = true
    const { rerender } = renderHook(() => useAiMemory(), { wrapper: createWrapper() })
    mockAuth.status = 'signOut'
    mockAuth.isLoading = false
    rerender({})
    expect(mockedApiClient.get).not.toHaveBeenCalled()
  })

  it('cancels delayed requests and isolates Alice → Bob → Alice in one cache', async () => {
    let resolveAlice!: (value: unknown) => void
    mockedApiClient.get
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveAlice = resolve
          })
      )
      .mockResolvedValueOnce({ data: { data: [bob] } })
      .mockResolvedValueOnce({ data: { data: [alice] } })
    const { result, rerender } = renderHook(() => useAiMemory(), { wrapper: createWrapper() })
    const signal = mockedApiClient.get.mock.calls[0][1]?.signal
    mockAuth.user.id = 'bob'
    rerender({})
    expect(signal?.aborted).toBe(true)
    await waitFor(() => expect(result.current.data).toEqual([bob]))
    resolveAlice({ data: { data: [alice] } })
    expect(result.current.data).toEqual([bob])
    mockAuth.user.id = 'alice'
    rerender({})
    expect(result.current.data).toBeUndefined()
    await waitFor(() => expect(result.current.data).toEqual([alice]))
  })

  it('rejects a response with the wrong owner', async () => {
    mockedApiClient.get.mockResolvedValueOnce({ data: { data: [bob] } })
    const { result } = renderHook(() => useAiMemory(), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.data).toBeUndefined()
  })
})

describe('記憶異動', () => {
  it('calls DELETE /ai/memory/:id with the original revision and owner', async () => {
    mockedApiClient.delete.mockResolvedValueOnce({ data: {} })
    const { result } = renderHook(() => useDeleteAiMemory(), { wrapper: createWrapper() })
    await act(async () => {
      await result.current.mutateAsync({ memory: alice })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(mockedApiClient.delete).toHaveBeenCalledWith('/ai/memory/1', {
      params: { revision: 2, expected_user_id: 'alice' },
    })
  })

  it('sends the edit with the original revision, applies the response and refreshes on conflict', async () => {
    const client = new QueryClient()
    const updated = { ...alice, content: 'V3', revision: 3, source: 'manual' }
    const newest = { ...updated, content: 'V4', revision: 4 }
    mockedApiClient.get
      .mockResolvedValueOnce({ data: { data: [alice] } })
      .mockResolvedValueOnce({ data: { data: [updated] } })
      .mockResolvedValueOnce({ data: { data: [newest] } })
    mockedApiClient.put
      .mockResolvedValueOnce({ data: { data: updated } })
      .mockRejectedValueOnce({ response: { status: 409 } })
    const { result } = renderHook(() => ({ query: useAiMemory(), update: useUpdateAiMemory() }), {
      wrapper: createWrapper(client),
    })
    await waitFor(() => expect(result.current.query.data).toEqual([alice]))
    await act(async () => {
      await result.current.update.mutateAsync({ memory: alice, content: ' V3 ' })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(mockedApiClient.put).toHaveBeenCalledWith('/ai/memory/1', {
      content: 'V3',
      revision: 2,
      expected_user_id: 'alice',
    })
    await waitFor(() => expect(result.current.query.data).toEqual([updated]))
    await act(async () => {
      await expect(
        result.current.update.mutateAsync({ memory: alice, content: 'V5' })
      ).rejects.toMatchObject({ response: { status: 409 } })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await waitFor(() => expect(result.current.query.data).toEqual([newest]))
  })

  it('blocks stale actions after switching accounts and invalid edits', async () => {
    const { result } = renderHook(
      () => ({ update: useUpdateAiMemory(), remove: useDeleteAiMemory() }),
      { wrapper: createWrapper() }
    )
    await act(async () => {
      for (const content of [' ', 'x'.repeat(101)]) {
        await expect(
          result.current.update.mutateAsync({ memory: alice, content })
        ).rejects.toThrow()
      }
      await expect(
        result.current.update.mutateAsync({ memory: { ...alice, editable: false }, content: 'V3' })
      ).rejects.toThrow()
      mockAuth.user.id = 'bob'
      await expect(
        result.current.update.mutateAsync({ memory: alice, content: 'V3' })
      ).rejects.toThrow()
      await expect(result.current.remove.mutateAsync({ memory: alice })).rejects.toThrow()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(mockedApiClient.put).not.toHaveBeenCalled()
    expect(mockedApiClient.delete).not.toHaveBeenCalled()
  })
})

describe('useAiMemorySource', () => {
  const source = { message_id: 'm1', user_id: 'alice', content: '我目前爬到 5.10a' }
  it('uses the expected owner and revision, hides the result on auth change', async () => {
    mockedApiClient.get.mockResolvedValueOnce({ data: { data: source } })
    const { result, rerender } = renderHook(() => useAiMemorySource(alice), {
      wrapper: createWrapper(),
    })
    await waitFor(() => expect(result.current.data).toEqual(source))
    expect(mockedApiClient.get).toHaveBeenCalledWith('/ai/memory/1/source', {
      signal: expect.anything(),
      params: { revision: 2, expected_user_id: 'alice' },
    })
    mockAuth.user.id = 'bob'
    rerender({})
    expect(result.current.data).toBeUndefined()
    expect(mockedApiClient.get).toHaveBeenCalledTimes(1)
  })
  it.each([
    { ...source, user_id: 'bob' },
    { ...source, message_id: 'm2' },
  ])('rejects mismatched owner or source', async (wrong) => {
    mockedApiClient.get.mockResolvedValueOnce({ data: { data: wrong } })
    const { result } = renderHook(() => useAiMemorySource(alice), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.data).toBeUndefined()
  })
  it.each([404, 409])('refreshes the current list after source error %s', async (status) => {
    const client = new QueryClient()
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    mockedApiClient.get.mockRejectedValueOnce({ response: { status } })
    const { result } = renderHook(() => useAiMemorySource(alice), {
      wrapper: createWrapper(client),
    })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ai-memory', 'alice'] })
    expect(mockedApiClient.get).toHaveBeenCalledTimes(1)
  })
})
