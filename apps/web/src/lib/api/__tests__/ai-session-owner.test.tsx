import { keepPreviousData, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import {
  createChatSession,
  deleteChatSession,
  getChatMessages,
  getChatSessionsPage,
  getMyQuota,
  saveMessage,
  useGetChatSessions,
} from '../ai'
import client from '../client'

jest.mock('../client', () => ({ get: jest.fn(), delete: jest.fn(), post: jest.fn() }))
const api = jest.mocked(client)
beforeEach(() => {
  jest.resetAllMocks()
  api.get.mockResolvedValue({ data: { success: true, data: [] } })
  api.post.mockResolvedValue({ data: { success: true, data: { id: 's1' } } })
})

it('配額、歷史、對話建立與刪除攜帶發起者，包括舊版訊息寫入', async () => {
  const params = { expected_user_id: 'alice' }
  const signal = new AbortController().signal
  await getMyQuota('alice', signal)
  expect(api.get).toHaveBeenCalledWith('/ai/quota/me', { signal, params })
  await getChatSessionsPage('alice', 2, 20)
  expect(api.get).toHaveBeenCalledWith('/ai/sessions', {
    params: { ...params, page: 2, limit: 20 },
  })
  await getChatMessages('s1', 'alice')
  expect(api.get).toHaveBeenCalledWith('/ai/sessions/s1/messages', { params })
  await createChatSession('alice')
  expect(api.post).toHaveBeenCalledWith('/ai/sessions', undefined, { params })
  const message = { role: 'user' as const, content: '合成問題' }
  await saveMessage('s1', message, 'alice')
  expect(api.post).toHaveBeenCalledWith('/ai/sessions/s1/messages', message, { params })
  await deleteChatSession('s1', 'alice')
  expect(api.delete).toHaveBeenCalledWith('/ai/sessions/s1', { params })
})

it.each([401, 403, 503])('舊對話清單依帳號分開，重讀失敗 %i 僅在權限失效時清除', async (status) => {
  const qc = new QueryClient({ defaultOptions: { queries: { placeholderData: keepPreviousData } } })
  const list = [{ id: 's1', title: '合成對話' }]
  api.get.mockResolvedValueOnce({ data: { data: list } })
  const view = renderHook(({ owner }) => useGetChatSessions(owner), {
    initialProps: { owner: 'alice' },
    wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
  })
  await waitFor(() => expect(view.result.current.data).toEqual(list))
  expect(api.get).toHaveBeenCalledWith('/ai/sessions', {
    params: { expected_user_id: 'alice' },
    signal: expect.anything(),
  })
  expect(qc.getQueryData(['chat-sessions', 'alice'])).toEqual(list)
  api.get.mockRejectedValueOnce({ response: { status } })
  await act(async () => {
    await view.result.current.refetch()
  })
  await waitFor(() => expect(view.result.current.data).toEqual(status === 503 ? list : []))
  view.rerender({ owner: 'bob' })
  expect(view.result.current.data).toBeUndefined()
  await waitFor(() => expect(view.result.current.data).toEqual([]))
  expect(api.get).toHaveBeenLastCalledWith('/ai/sessions', {
    params: { expected_user_id: 'bob' },
    signal: expect.anything(),
  })
})
