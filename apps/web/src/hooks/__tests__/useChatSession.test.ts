import { act, renderHook, waitFor } from '@testing-library/react'
import type { AIAskRequest, AIRequestError, AIStreamDoneEvent } from '@/lib/api/ai'

const mockQueryClient = { cancelQueries: jest.fn(), invalidateQueries: jest.fn() }
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => mockQueryClient }))

const mockUser: { current: { id: string } | null } = { current: { id: 'u1' } }
jest.mock('@/store/authStore', () => {
  const getState = () => {
    const user = mockUser.current
    return { user, status: user ? 'signIn' : 'signOut', isLoading: false }
  }
  return {
    useAuthStore: Object.assign(
      (select: (s: ReturnType<typeof getState>) => unknown) => select(getState()),
      { getState }
    ),
  }
})

jest.mock('@/lib/api/ai', () => ({
  askAI: jest.fn(),
  askAIStream: jest.fn(),
  createChatSession: jest.fn(),
  deleteChatSession: jest.fn(),
  getChatMessages: jest.fn(),
  getChatSessionsPage: jest.fn(),
  getMyQuota: jest.fn(),
  saveMessage: jest.fn(),
  toAIRequestError: jest.fn(),
}))

import * as api from '@/lib/api/ai'

// ENABLE_STREAMING 在 module 載入時讀 env；import 會被 hoist 到最前面，所以 hook 改用 require 在設定之後載入
process.env.NEXT_PUBLIC_ENABLE_AI_STREAMING = 'true'
const { useChatSession } =
  require('@/hooks/useChatSession') as typeof import('@/hooks/useChatSession')

const mocked = api as jest.Mocked<typeof api>

const QUOTA = {
  tier: 'foothill' as const,
  tier_display: '麓',
  daily_limit: 5,
  daily_used: 1,
  remaining: 4,
  score: 0,
  resets_at: '',
  token_limit: 0,
  token_used: 0,
  token_remaining: 0,
}

const DONE: AIStreamDoneEvent = {
  query_id: 'q1',
  answer: '龍洞在新北',
  sources: [],
  suggested_questions: ['還有呢'],
  quota_remaining: 3,
}

interface StreamCall {
  request: AIAskRequest
  onToken: (_t: string) => void
  onDone: (_e: AIStreamDoneEvent) => void
  onError: (_e: AIRequestError) => void
  signal?: AbortSignal
  onReset?: () => void
  finish: () => void
}

// 攔下 askAIStream 的 callback，讓測試自己決定何時送 token / done / error
function captureStream(): StreamCall[] {
  const calls: StreamCall[] = []
  mocked.askAIStream.mockImplementation(
    (request, onToken, onDone, onError, signal, _onProgress, onReset) =>
      new Promise<void>((resolve) => {
        calls.push({ request, onToken, onDone, onError, signal, onReset, finish: resolve })
      })
  )
  return calls
}

async function setup(sessionsOnServer: { id: string }[] = [{ id: 's1' }]) {
  mocked.getMyQuota.mockResolvedValue(QUOTA)
  mocked.getChatSessionsPage.mockResolvedValue({
    sessions: sessionsOnServer.map((s) => ({ ...s, title: 't', created_at: 1, updated_at: 1 })),
    pagination: { page: 1, limit: 1, total: sessionsOnServer.length, total_pages: 1 },
  })
  mocked.getChatMessages.mockResolvedValue([])
  mocked.createChatSession.mockResolvedValue({ id: 'new', title: '', created_at: 1, updated_at: 1 })
  const calls = captureStream()
  const hook = renderHook(() => useChatSession({ locale: 'zh' }))
  await waitFor(() => expect(hook.result.current.quota).not.toBeNull())
  if (sessionsOnServer.length > 0) {
    await waitFor(() => expect(hook.result.current.sessionId).toBe(sessionsOnServer[0].id))
  }
  return { hook, calls }
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.useRealTimers()
  mockUser.current = { id: 'u1' }
})

describe('useChatSession', () => {
  it('送出時帶 session_id、由後端持久化（不呼叫 saveMessage），done 後更新訊息 / 建議 / 配額', async () => {
    const { hook, calls } = await setup()

    act(() => hook.result.current.send('  龍洞在哪  '))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].request).toMatchObject({
      expected_user_id: 'u1',
      query: '龍洞在哪',
      session_id: 's1',
      locale: 'zh',
    })
    expect(calls[0].request.regenerate).toBeUndefined()
    expect(hook.result.current.isBusy).toBe(true)
    expect(hook.result.current.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(hook.result.current.messages[1].isStreaming).toBe(true)

    act(() => calls[0].onDone(DONE))
    const [, answer] = hook.result.current.messages
    expect(answer).toMatchObject({
      content: '龍洞在新北',
      isStreaming: false,
      queryId: 'q1',
    })
    expect(hook.result.current.suggestedQuestions).toEqual(['還有呢'])
    expect(hook.result.current.quota).toMatchObject({ remaining: 3, daily_used: 2 })
    expect(hook.result.current.isBusy).toBe(false)
    expect(mocked.saveMessage).not.toHaveBeenCalled()
  })

  it('按新對話後關閉再開（enabled 切換）不會載回最近的 session', async () => {
    mocked.getMyQuota.mockResolvedValue(QUOTA)
    mocked.getChatSessionsPage.mockResolvedValue({
      sessions: [{ id: 's1', title: 't', created_at: 1, updated_at: 1 }],
      pagination: { page: 1, limit: 1, total: 1, total_pages: 1 },
    })
    mocked.getChatMessages.mockResolvedValue([
      { id: 'm1', role: 'user', content: '舊問題', created_at: 1 },
    ])
    captureStream()
    const hook = renderHook(({ enabled }) => useChatSession({ locale: 'zh', enabled }), {
      initialProps: { enabled: true },
    })
    await waitFor(() => expect(hook.result.current.messages).toHaveLength(1))

    act(() => hook.result.current.newChat())
    expect(hook.result.current.messages).toEqual([])
    hook.rerender({ enabled: false })
    hook.rerender({ enabled: true })
    // 給初始載入 effect 機會跑：若它跑了，messages 會變回 1 則
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(hook.result.current.messages).toEqual([])
    expect(hook.result.current.sessionId).toBeNull()
  })

  it('done 沒帶 answer（舊後端）時，佇列剩餘的字補進訊息而不是丟掉', async () => {
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('hi'))
    await waitFor(() => expect(calls).toHaveLength(1))
    jest.useFakeTimers()
    act(() => {
      for (const ch of 'abcdefghij') calls[0].onToken(ch)
    })
    act(() => {
      jest.advanceTimersByTime(0)
    })
    act(() => calls[0].onDone({ ...DONE, answer: undefined }))
    expect(hook.result.current.messages[1]).toMatchObject({
      content: 'abcdefghij',
      isStreaming: false,
    })
  })

  it('canRegenerate 只在列表最後一則是完成的 assistant 回答時為 true', async () => {
    const { hook, calls } = await setup()
    expect(hook.result.current.canRegenerate).toBe(false)
    act(() => hook.result.current.send('hi'))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(hook.result.current.canRegenerate).toBe(false)
    act(() => calls[0].onDone(DONE))
    expect(hook.result.current.canRegenerate).toBe(true)
    act(() => calls[0].onError({ code: 'internal' }))
  })

  it('沒有 session 時先建立再送出', async () => {
    const { hook, calls } = await setup([])

    act(() => hook.result.current.send('hi'))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(mocked.createChatSession).toHaveBeenCalledTimes(1)
    expect(mocked.createChatSession).toHaveBeenCalledWith('u1')
    expect(calls[0].request.session_id).toBe('new')
    expect(hook.result.current.sessionId).toBe('new')
  })

  it('token 經佇列批次吐出，done 到達時不被佇列拖延', async () => {
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('hi'))
    await waitFor(() => expect(calls).toHaveLength(1))

    jest.useFakeTimers()
    act(() => {
      for (const ch of 'abcdefghij') calls[0].onToken(ch)
    })
    act(() => {
      jest.advanceTimersByTime(0)
    })
    expect(hook.result.current.messages[1].content).toBe('a')

    // 佇列還有 9 個 token，done 一到就直接收尾
    act(() => calls[0].onDone({ ...DONE, answer: 'abcdefghij!' }))
    expect(hook.result.current.messages[1]).toMatchObject({
      content: 'abcdefghij!',
      isStreaming: false,
    })
    expect(jest.getTimerCount()).toBe(0)
  })

  it('token_reset：作廢已累積的文字與佇列，之後的 token 從空字串重新累積', async () => {
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('hi'))
    await waitFor(() => expect(calls).toHaveLength(1))

    jest.useFakeTimers()
    // 呼叫工具前的前導句：一部分已吐到畫面、一部分還在佇列
    act(() => {
      for (const ch of '我來幫您搜尋') calls[0].onToken(ch)
    })
    act(() => {
      jest.advanceTimersByTime(0)
    })
    expect(hook.result.current.messages[1].content).toBe('我')

    act(() => calls[0].onReset?.())
    expect(hook.result.current.messages[1]).toMatchObject({ content: '', isStreaming: true })
    expect(jest.getTimerCount()).toBe(0)

    act(() => {
      calls[0].onToken('龍')
      calls[0].onToken('洞')
    })
    act(() => {
      jest.advanceTimersByTime(100)
    })
    expect(hook.result.current.messages[1].content).toBe('龍洞')
    expect(hook.result.current.isBusy).toBe(true)
  })

  it('停止時只有工具進度，移除本輪問答，下一次不帶入尚未落地的問題', async () => {
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('前一題'))
    act(() => calls[0].onDone(DONE))
    const previous = hook.result.current.messages
    act(() => hook.result.current.send('未完成'))
    act(() => {
      mocked.askAIStream.mock.calls[1][5]?.({ id: 't', tool: 'search_routes', status: 'executing' })
      hook.result.current.stop()
    })
    expect(hook.result.current.messages).toEqual(previous)
    expect(calls[1].signal?.aborted).toBe(true)
    act(() => calls[1].onDone({ ...DONE, answer: '遲到' }))
    act(() => hook.result.current.send('下一題'))
    expect(calls[2].request.chat_history).toEqual([
      { role: 'user', content: '前一題' },
      { role: 'assistant', content: DONE.answer },
    ])
  })

  it('重新生成在收到正文前停止，還原舊答案與追問', async () => {
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('q1'))
    act(() => calls[0].onDone(DONE))
    const old = hook.result.current.messages[1]
    act(() => hook.result.current.regenerate())
    act(() => {
      calls[1].onToken('尚未採用的前言')
      calls[1].onReset?.()
      hook.result.current.stop()
    })
    expect(hook.result.current.messages[1]).toBe(old)
    expect(hook.result.current.suggestedQuestions).toEqual(DONE.suggested_questions)
    expect(hook.result.current.canRegenerate).toBe(true)
  })

  it('建立 session 期間停止，忽略遲到的建立結果，且不送出問答', async () => {
    const { hook, calls } = await setup([])
    let resolveSession!: (session: api.ChatSession) => void
    mocked.createChatSession.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSession = resolve
        })
    )
    act(() => {
      hook.result.current.send('未送出')
      hook.result.current.stop()
    })
    await act(async () => resolveSession({ id: 'late', title: '', created_at: 1, updated_at: 1 }))
    expect(calls).toHaveLength(0)
    expect(hook.result.current.messages).toEqual([])
    expect(hook.result.current.sessionId).toBeNull()
    expect(hook.result.current.isBusy).toBe(false)
  })

  it('出錯時保留已完成的步驟，移除尚未交付的草稿進度', async () => {
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('建立目標'))
    const progress = mocked.askAIStream.mock.calls[0][5]
    act(() => {
      progress?.({ id: '1', tool: 'list_goals', status: 'done' })
      progress?.({ id: '2', tool: 'draft_goal_change', status: 'executing' })
      calls[0].onError({ code: 'internal' })
    })
    expect(hook.result.current.messages[1]).toMatchObject({
      status: 'error',
      toolProgress: [{ id: '1', status: 'done' }],
    })
  })

  it('收到串流草稿後只刷新本人待確認清單，停止後不接受遲到的卡片', async () => {
    const { hook } = await setup()
    act(() => hook.result.current.send('建立目標'))
    const onDraft = mocked.askAIStream.mock.calls[0][7]
    const draft = {
      id: 'd1',
      module: 'goals',
      operation_id: 'op',
      payload: { action: 'create', goal_type: 'grade', title: '冬季計畫', target: '5.11' },
      approval_token: 'ticket',
      expires_at: new Date(Date.now() + 60000).toISOString(),
    } as const
    await act(async () => onDraft?.(draft))
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['goals', 'u1', 'pending'],
      exact: true,
    })
    act(() => hook.result.current.stop())
    await act(async () => onDraft?.(draft))
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledTimes(1)
  })

  it('只有已交付草稿時停止，保留草稿和已完成工具並清掉執行中的工具', async () => {
    const { hook } = await setup()
    act(() => hook.result.current.send('建立目標'))
    const args = mocked.askAIStream.mock.calls[0]
    act(() => {
      args[5]?.({ id: '1', tool: 'list_goals', status: 'done' })
      args[5]?.({ id: '2', tool: 'search_routes', status: 'executing' })
      args[7]?.({ id: 'draft' } as never)
      hook.result.current.stop()
    })
    expect(hook.result.current.messages[1]).toMatchObject({
      status: 'stopped',
      isStreaming: false,
      drafts: [{ id: 'draft' }],
      toolProgress: [{ id: '1', status: 'done' }],
    })
  })

  it('停止：中止請求、保留已收到的字、以 status 標記而不是把「已停止」接進 content', async () => {
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('hi'))
    await waitFor(() => expect(calls).toHaveLength(1))

    act(() => {
      calls[0].onToken('半')
      calls[0].onToken('截')
    })
    act(() => hook.result.current.stop())

    expect(calls[0].signal?.aborted).toBe(true)
    expect(hook.result.current.messages[1]).toMatchObject({
      content: '半截',
      isStreaming: false,
      status: 'stopped',
    })
    expect(hook.result.current.isBusy).toBe(false)

    // 中止後才到的事件一律丟棄
    act(() => calls[0].onDone(DONE))
    expect(hook.result.current.messages[1].content).toBe('半截')

    // 下一輪的 chat_history 只含模型實際產生的文字
    act(() => hook.result.current.send('再問'))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].request.chat_history).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: '半截' },
    ])
  })

  it('每次送出在呼叫端產生一次 client_request_id，不同送出各自不同', async () => {
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('hi'))
    await waitFor(() => expect(calls).toHaveLength(1))
    act(() => calls[0].onDone(DONE))
    act(() => calls[0].finish())
    await waitFor(() => expect(hook.result.current.isBusy).toBe(false))

    act(() => hook.result.current.send('再問'))
    await waitFor(() => expect(calls).toHaveLength(2))
    const first = calls[0].request.client_request_id
    const second = calls[1].request.client_request_id
    expect(first).toMatch(/^nc1_\d{13}_[a-zA-Z0-9]{24}$/)
    expect(second).toMatch(/^nc1_\d{13}_[a-zA-Z0-9]{24}$/)
    expect(second).not.toBe(first)
  })

  it('串流 429 quota_exceeded：更新配額並以錯誤碼標記訊息', async () => {
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('hi'))
    await waitFor(() => expect(calls).toHaveLength(1))

    act(() =>
      calls[0].onError({
        code: 'quota_exceeded',
        status: 429,
        data: { tier: 'foothill', daily_limit: 5, daily_used: 5 },
      })
    )
    expect(hook.result.current.quota).toMatchObject({ remaining: 0, daily_used: 5 })
    expect(hook.result.current.messages[1]).toMatchObject({
      content: '',
      isStreaming: false,
      status: 'error',
      error: { code: 'quota_exceeded', used: 5, limit: 5 },
    })
    expect(hook.result.current.isBusy).toBe(false)
  })

  it('session_not_found：丟掉 session，下次送出時重新建立', async () => {
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('hi'))
    await waitFor(() => expect(calls).toHaveLength(1))

    act(() => calls[0].onError({ code: 'session_not_found', status: 404 }))
    expect(hook.result.current.sessionId).toBeNull()

    act(() => hook.result.current.send('again'))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].request.session_id).toBe('new')
    // 錯誤提示訊息不進 chat_history
    expect(calls[1].request.chat_history).toEqual([{ role: 'user', content: 'hi' }])
  })

  it.each([false, true])('對話已刪除時不將舊問答帶入新對話，重新生成=%s', async (regenerate) => {
    const { hook: widget } = await setup()
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('舊對話的私人內容'))
    act(() => calls[0].onDone(DONE))
    expect(hook.result.current.messages).toHaveLength(2)
    act(() => {
      if (regenerate) hook.result.current.regenerate()
      else hook.result.current.send('剛送出的新問題')
    })
    act(() => {
      calls[1].onToken('尚未完成的回覆')
      calls[1].onError({ code: 'session_not_found', status: 404 })
    })
    expect(hook.result.current.sessionId).toBeNull()
    expect(hook.result.current.messages.at(-1)).toMatchObject({
      role: 'assistant',
      content: '',
      error: { code: 'session_not_found' },
    })
    expect(hook.result.current.suggestedQuestions).toEqual([])
    expect(widget.result.current.sessionId).toBeNull()
    expect(mocked.deleteChatSession).not.toHaveBeenCalled()
    act(() => hook.result.current.send('另一個問題'))
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[2].request.session_id).toBe('new')
    expect(calls[2].request.chat_history).toEqual(
      regenerate ? undefined : [{ role: 'user', content: '剛送出的新問題' }]
    )
    expect(hook.result.current.messages.map((m) => m.content)).not.toContain('舊對話的私人內容')
  })

  it('對話已刪除時同一輪事件送出下一問也不帶入已刪除的歷史', async () => {
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('舊問題'))
    act(() => calls[0].onDone(DONE))
    act(() => hook.result.current.regenerate())
    act(() => {
      calls[1].onError({ code: 'session_not_found', status: 404 })
      hook.result.current.send('新問題')
    })
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[2].request.session_id).toBe('new')
    expect(calls[2].request.chat_history).toBeUndefined()
  })

  it('重新生成：走同一條串流路徑，帶 regenerate + no_cache，不重複 user 訊息', async () => {
    const { hook, calls } = await setup()
    act(() => hook.result.current.send('q1'))
    await waitFor(() => expect(calls).toHaveLength(1))
    act(() => calls[0].onDone(DONE))

    act(() => hook.result.current.regenerate())
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].request).toMatchObject({
      query: 'q1',
      session_id: 's1',
      regenerate: true,
      no_cache: true,
    })
    expect(calls[1].request.chat_history).toBeUndefined()
    expect(hook.result.current.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(hook.result.current.messages[1].isStreaming).toBe(true)
  })

  it('忙碌中不可重複送出', async () => {
    const { hook, calls } = await setup()
    act(() => {
      hook.result.current.send('a')
      hook.result.current.send('b')
    })
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(hook.result.current.messages).toHaveLength(2)
  })

  it('未登入：顯示登入引導，不送出', async () => {
    mockUser.current = null
    const calls = captureStream()
    const hook = renderHook(() => useChatSession({ locale: 'zh' }))

    act(() => hook.result.current.send('hi'))
    expect(hook.result.current.showLoginPrompt).toBe(true)
    expect(hook.result.current.messages).toEqual([])
    expect(calls).toHaveLength(0)
    expect(mocked.getMyQuota).not.toHaveBeenCalled()
  })

  it('指定 initialSessionId 時載入該 session 的訊息與來源', async () => {
    mocked.getMyQuota.mockResolvedValue(QUOTA)
    mocked.getChatMessages.mockResolvedValue([
      { id: 'm1', role: 'user', content: 'q', created_at: 1 },
      {
        id: 'm2',
        role: 'assistant',
        content: 'a',
        sources: [{ id: 'r1', type: 'route', title: '路線', excerpt: '', score: 1 }],
        suggested_questions: '["x"]',
        created_at: 2,
      },
    ])
    const hook = renderHook(() => useChatSession({ locale: 'zh', initialSessionId: 's9' }))
    await waitFor(() => expect(hook.result.current.sessionId).toBe('s9'))
    expect(mocked.getChatSessionsPage).not.toHaveBeenCalled()
    expect(mocked.getChatMessages).toHaveBeenCalledWith('s9', 'u1')
    expect(hook.result.current.messages[1].sources).toHaveLength(1)
    expect(hook.result.current.messages[1].suggestedQuestions).toEqual(['x'])
    expect(hook.result.current.suggestedQuestions).toEqual(['x'])
  })

  it('明確開啟空白對話，不抓最近的 session，但仍載入配額', async () => {
    mocked.getMyQuota.mockResolvedValue(QUOTA)
    const hook = renderHook(() => useChatSession({ locale: 'zh', startFresh: true }))
    await waitFor(() => expect(hook.result.current.quota).toEqual(QUOTA))
    expect(mocked.getChatSessionsPage).not.toHaveBeenCalled()
    expect(mocked.getChatMessages).not.toHaveBeenCalled()
    expect(hook.result.current.messages).toEqual([])
  })

  it('切換歷史後只顯示最後完成的回答所附追問，清理路線網址並去重', async () => {
    const { hook } = await setup()
    const answer = {
      id: '2',
      role: 'assistant' as const,
      content: '回答',
      created_at: 2,
      suggested_questions: '["[錦蛇](/crag/x/route/y)呢？", "錦蛇呢？", null]',
    }
    mocked.getChatMessages.mockResolvedValueOnce([answer])
    await act(async () => {
      await hook.result.current.switchSession('s2')
    })
    expect(hook.result.current.suggestedQuestions).toEqual(['錦蛇呢？'])
    for (const last of [
      { ...answer, status: 'stopped' },
      { ...answer, role: 'user' as const },
      { ...answer, content: '' },
    ]) {
      mocked.getChatMessages.mockResolvedValueOnce([answer, last])
      await act(async () => {
        await hook.result.current.switchSession('s3')
      })
      expect(hook.result.current.suggestedQuestions).toEqual([])
    }
  })

  it('歷史列表分頁載入更多', async () => {
    const { hook } = await setup()
    const page = (n: number, ids: string[]) => ({
      sessions: ids.map((id) => ({ id, title: id, created_at: 1, updated_at: 1 })),
      pagination: { page: n, limit: 20, total: 3, total_pages: 2 },
    })
    mocked.getChatSessionsPage.mockResolvedValueOnce(page(1, ['s1', 's2']))
    await act(() => hook.result.current.loadSessions())
    expect(hook.result.current.hasMoreSessions).toBe(true)

    mocked.getChatSessionsPage.mockResolvedValueOnce(page(2, ['s2', 's3']))
    await act(() => hook.result.current.loadMoreSessions())
    expect(mocked.getChatSessionsPage).toHaveBeenLastCalledWith('u1', 2, 20)
    expect(hook.result.current.sessions.map((s) => s.id)).toEqual(['s1', 's2', 's3'])
    expect(hook.result.current.hasMoreSessions).toBe(false)
  })
})

it('安全卡清空文字、工具及草稿，不可重生，下一輪不送出敏感問答', async () => {
  const { hook, calls } = await setup()
  act(() => hook.result.current.send('PRIVATE'))
  await waitFor(() => expect(calls).toHaveLength(1))
  const safety = { level: 'emergency', message: '安全提醒', links: [] } as const
  const args = mocked.askAIStream.mock.calls[0]
  act(() => {
    calls[0].onToken('不應顯示')
    args[5]?.({ id: '1', tool: 'test', status: 'executing' })
    args[7]?.({ id: 'draft', approval_token: 'PRIVATE' } as never)
    calls[0].onDone({ ...DONE, quota_remaining: -1, safety: { ...safety, links: [] } })
  })
  act(() => args[5]?.({ id: 'late', tool: 'test', status: 'executing' }))
  const msg = hook.result.current.messages[1]
  expect(msg.safety).toEqual(safety)
  expect(msg.content).toBe('')
  expect(msg.drafts).toBeUndefined()
  expect(msg.toolProgress).toBeUndefined()
  expect(hook.result.current.isBusy).toBe(false)
  expect(hook.result.current.suggestedQuestions).toEqual([])
  expect(hook.result.current.quota?.remaining).toBe(4)
  act(() => hook.result.current.regenerate())
  expect(calls).toHaveLength(1)
  act(() => hook.result.current.send('新的問題'))
  await waitFor(() => expect(calls).toHaveLength(2))
  expect(calls[1].request.chat_history).toBeUndefined()
})

it('刪除失敗保留對話，重試成功才清空', async () => {
  const { hook } = await setup()
  mocked.deleteChatSession
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined)
  await act(async () => {
    await hook.result.current.clearChat()
  })
  expect(hook.result.current.sessionId).toBe('s1')
  expect(hook.result.current.clearFailed).toBe(true)
  await act(async () => {
    await hook.result.current.clearChat()
  })
  expect(mocked.deleteChatSession.mock.calls).toEqual([
    ['s1', 'u1'],
    ['s1', 'u1'],
  ])
  expect(hook.result.current.sessionId).toBeNull()
  expect(hook.result.current.clearFailed).toBe(false)
})

it.each([true, false])('刪除期間切換對話，忽略舊結果 success=%s', async (success) => {
  const { hook } = await setup()
  let finish!: () => void
  mocked.deleteChatSession.mockReturnValueOnce(
    new Promise<void>((resolve, reject) => {
      finish = () => (success ? resolve() : reject(new Error('offline')))
    })
  )
  let pending!: Promise<void>
  act(() => {
    pending = hook.result.current.clearChat()
    void hook.result.current.clearChat()
  })
  expect(mocked.deleteChatSession).toHaveBeenCalledTimes(1)
  await act(async () => {
    await hook.result.current.switchSession('s2')
    finish()
    await pending
  })
  expect(hook.result.current.sessionId).toBe('s2')
  expect(hook.result.current.clearFailed).toBe(false)
})

it('只有成功刪除才會清掉同帳號另一個視窗的對話並中止其串流', async () => {
  const { hook: sender } = await setup()
  const { hook: other, calls } = await setup()
  mocked.deleteChatSession
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined)
  await act(async () => {
    await sender.result.current.clearChat()
  })
  expect(other.result.current.sessionId).toBe('s1')
  act(() => other.result.current.send('私人問題'))
  await waitFor(() => expect(calls).toHaveLength(1))
  await act(async () => {
    await sender.result.current.clearChat()
  })
  expect(calls[0].signal?.aborted).toBe(true)
  expect(other.result.current.sessionId).toBeNull()
  expect(other.result.current.messages).toEqual([])
  expect(other.result.current.isBusy).toBe(false)
  expect(mocked.deleteChatSession).toHaveBeenCalledTimes(2)
})

it('刪除不影響其他對話，遲到的歷史與切換結果不能復活已刪除的內容', async () => {
  const { hook: sender } = await setup()
  const { hook: other } = await setup([{ id: 's2' }])
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  mocked.getChatMessages.mockImplementationOnce(async () => {
    await gate
    return [{ id: 'old', role: 'user', content: '私人問題', created_at: 1 }]
  })
  mocked.getChatSessionsPage.mockImplementationOnce(async () => {
    await gate
    return {
      sessions: ['s1', 's2'].map((id) => ({ id, title: '私人標題', created_at: 1, updated_at: 1 })),
      pagination: { page: 1, limit: 20, total: 2, total_pages: 1 },
    }
  })
  mocked.deleteChatSession.mockResolvedValueOnce(undefined)
  await act(async () => {
    const list = other.result.current.loadSessions()
    const change = other.result.current.switchSession('s1')
    await sender.result.current.clearChat()
    release()
    await list
    expect(await change).toBe(false)
  })
  expect(other.result.current.sessionId).toBe('s2')
  expect(other.result.current.sessions.map((row) => row.id)).toEqual(['s2'])
  expect(other.result.current.messages).toEqual([])
})

it('不同帳號的刪除通知即使對話識別碼相同也不會清掉目前對話', async () => {
  const { hook: sender } = await setup()
  mockUser.current = { id: 'u2' }
  const { hook: other } = await setup()
  mockUser.current = { id: 'u1' }
  mocked.deleteChatSession.mockResolvedValueOnce(undefined)
  await act(async () => {
    await sender.result.current.clearChat()
  })
  expect(mocked.deleteChatSession).toHaveBeenCalledWith('s1', 'u1')
  expect(sender.result.current.sessionId).toBeNull()
  expect(other.result.current.sessionId).toBe('s1')
})

it('初次載入中收到刪除通知時，遲到的原文不得顯示', async () => {
  const { hook: sender } = await setup()
  const baseline = mocked.getChatMessages.mock.calls.length
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  mocked.getChatMessages.mockImplementationOnce(async () => {
    await gate
    return [{ id: 'old', role: 'user', content: '私人問題', created_at: 1 }]
  })
  const other = renderHook(() => useChatSession({ locale: 'zh', initialSessionId: 's1' }))
  await waitFor(() => expect(mocked.getChatMessages).toHaveBeenCalledTimes(baseline + 1))
  mocked.deleteChatSession.mockResolvedValueOnce(undefined)
  await act(async () => {
    await sender.result.current.clearChat()
    release()
  })
  expect(other.result.current.sessionId).toBeNull()
  expect(other.result.current.messages).toEqual([])
})

it('切換帳號尚未重繪時不載入舊歷史、不刪除、不送出問題', async () => {
  const { hook, calls } = await setup()
  jest.clearAllMocks()
  mockUser.current = { id: 'u2' }
  await act(async () => {
    await hook.result.current.loadSessions()
    await hook.result.current.switchSession('private')
    await hook.result.current.clearChat()
    hook.result.current.send('不能送出')
  })
  expect(mocked.getChatSessionsPage).not.toHaveBeenCalled()
  expect(mocked.getChatMessages).not.toHaveBeenCalled()
  expect(mocked.deleteChatSession).not.toHaveBeenCalled()
  expect(calls).toHaveLength(0)
})
it('串流途中切換帳號丟棄晚到的文字、建議及配額', async () => {
  const { hook, calls } = await setup()
  act(() => hook.result.current.send('第一題'))
  expect(calls).toHaveLength(1)
  mockUser.current = { id: 'u2' }
  await act(async () => {
    calls[0].onToken('舊內容')
    calls[0].onDone(DONE)
    calls[0].finish()
  })
  expect(hook.result.current.messages.at(-1)?.content).toBe('')
  expect(hook.result.current.suggestedQuestions).toEqual([])
  expect(hook.result.current.quota?.remaining).not.toBe(DONE.quota_remaining)
})
it('同一個 hook 換帳號後，先前的配額回應不能覆蓋新帳號', async () => {
  let finish!: () => void
  mocked.getMyQuota
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(QUOTA)
        })
    )
    .mockResolvedValue({ ...QUOTA, remaining: 2 })
  const hook = renderHook(() => useChatSession({ locale: 'zh', startFresh: true }))
  mockUser.current = { id: 'u2' }
  hook.rerender()
  await act(async () => {
    finish()
  })
  expect(hook.result.current.quota?.remaining).toBe(2)
})

it('舊帳號建立對話期間切換使用者，不得繼續送出私人問題', async () => {
  const { hook, calls } = await setup([])
  let release!: () => void
  mocked.createChatSession.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ id: 'alice', title: '舊', created_at: 1, updated_at: 1 })
      })
  )
  act(() => hook.result.current.send('私人內容'))
  expect(mocked.createChatSession).toHaveBeenCalledTimes(1)
  mockUser.current = { id: 'u2' }
  await act(async () => {
    release()
  })
  expect(calls).toHaveLength(0)
  expect(hook.result.current.sessionId).toBeNull()
})

it('切換帳號自動載入本人的對話，舊分頁與遲到的紀錄不得出現', async () => {
  const { hook } = await setup()
  let finish!: () => void
  mocked.getChatSessionsPage
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              sessions: [{ id: 'old', title: '前帳號', created_at: 1, updated_at: 1 }],
              pagination: { page: 1, limit: 20, total: 21, total_pages: 2 },
            })
        })
    )
    .mockResolvedValueOnce({
      sessions: [{ id: 'new', title: '新對話', created_at: 2, updated_at: 2 }],
      pagination: { page: 1, limit: 1, total: 1, total_pages: 1 },
    })
  let loading!: Promise<void>
  act(() => {
    loading = hook.result.current.loadSessions()
  })
  mockUser.current = { id: 'u2' }
  hook.rerender()
  await act(async () => {
    finish()
    await loading
  })
  expect(hook.result.current.sessionId).toBe('new')
  expect(mocked.getMyQuota).toHaveBeenLastCalledWith('u2')
  expect(mocked.getChatSessionsPage).toHaveBeenLastCalledWith('u2', 1, 1)
  expect(mocked.getChatMessages).toHaveBeenLastCalledWith('new', 'u2')
  expect(hook.result.current.sessions).toEqual([])
  expect(hook.result.current.hasMoreSessions).toBe(false)
  expect(hook.result.current.isLoadingSessions).toBe(false)
})

it.each([
  401,
  403,
  429,
  503,
  undefined,
])('問答失敗 %s 僅在權限失效時清空本人的對話、歷史與配額', async (status) => {
  const { hook, calls } = await setup()
  await act(async () => {
    await hook.result.current.loadSessions()
  })
  act(() => hook.result.current.send('私人問題'))
  act(() => calls[0].onDone(DONE))
  act(() => hook.result.current.send('其他問題'))
  await act(async () => {
    calls[1].onToken('尚未完成')
    calls[1].onError({
      status,
      code: status === 429 ? 'rate_limited' : status ? 'unknown' : 'network',
    })
  })
  expect(hook.result.current.isBusy).toBe(false)
  if (status === 401 || status === 403) {
    expect(hook.result.current.messages).toEqual([])
    expect(hook.result.current.sessions).toEqual([])
    expect(hook.result.current.quota).toBeNull()
    expect(hook.result.current.sessionId).toBeNull()
    await act(async () => {
      hook.result.current.send('重新提問')
    })
    expect(calls[2].request.chat_history).toBeUndefined()
    expect(calls[2].request.session_id).toBe('new')
  } else {
    expect(hook.result.current.messages[0].content).toBe('私人問題')
    expect(hook.result.current.messages.at(-1)).toMatchObject({
      content: '尚未完成',
      status: 'error',
    })
    expect(hook.result.current.sessions).toHaveLength(1)
    expect(hook.result.current.quota).not.toBeNull()
    expect(hook.result.current.sessionId).toBe('s1')
    if (status === 429) expect(mocked.getMyQuota).toHaveBeenCalledTimes(2)
  }
})

it('建立對話被拒絕，不能繼續送出問題', async () => {
  const { hook, calls } = await setup([])
  mocked.createChatSession.mockRejectedValueOnce({ response: { status: 403 } })
  await act(async () => {
    hook.result.current.send('本人問題')
  })
  expect(hook.result.current.messages).toEqual([])
  expect(hook.result.current.quota).toBeNull()
  expect(calls).toHaveLength(0)
})

it.each([
  '載入對話',
  '重新整理歷史',
  '刪除',
  '額度',
])('%s收到權限拒絕不保留已載入資料', async (mode) => {
  const { hook, calls } = await setup()
  act(() => hook.result.current.send('私人問題'))
  act(() => calls[0].onDone(DONE))
  const denied = { response: { status: 403 } }
  await act(async () => {
    if (mode === '刪除') {
      mocked.deleteChatSession.mockRejectedValueOnce(denied)
      await hook.result.current.clearChat()
    } else if (mode === '重新整理歷史') {
      mocked.getChatSessionsPage.mockRejectedValueOnce(denied)
      await hook.result.current.loadSessions()
    } else if (mode === '額度') {
      mocked.getMyQuota.mockRejectedValueOnce(denied)
      hook.result.current.send('下一題')
      calls[1].onError({ code: 'rate_limited', status: 429 })
    } else {
      mocked.getChatMessages.mockRejectedValueOnce(denied)
      await hook.result.current.switchSession('s2')
    }
  })
  expect(hook.result.current.messages).toEqual([])
  expect(hook.result.current.sessionId).toBeNull()
  expect(hook.result.current.quota).toBeNull()
  expect(hook.result.current.clearFailed).toBe(false)
})

it('權限失效後，並行的歷史和配額不能重新填回', async () => {
  const { hook, calls } = await setup()
  let quota!: () => void, list!: () => void
  mocked.getMyQuota.mockReturnValueOnce(
    new Promise((resolve) => {
      quota = () => resolve(QUOTA)
    })
  )
  mocked.getChatSessionsPage.mockReturnValueOnce(
    new Promise((resolve) => {
      list = () =>
        resolve({
          sessions: [{ id: 'old', title: '私人', created_at: 1, updated_at: 1 }],
          pagination: { page: 1, limit: 20, total: 1, total_pages: 1 },
        })
    })
  )
  act(() => {
    hook.result.current.send('第一題')
    void hook.result.current.loadSessions()
  })
  act(() => calls[0].onError({ code: 'rate_limited', status: 429 }))
  act(() => hook.result.current.send('第二題'))
  act(() => calls[1].onError({ code: 'unknown', status: 403 }))
  await act(async () => {
    quota()
    list()
  })
  expect(hook.result.current.sessions).toEqual([])
  expect(hook.result.current.isLoadingSessions).toBe(false)
  expect(hook.result.current.quota).toBeNull()
})

it('切換帳號後，前一人的拒絕無法清掉新使用者的訊息', async () => {
  const { hook, calls } = await setup()
  act(() => hook.result.current.send('前帳號'))
  mockUser.current = { id: 'u2' }
  hook.rerender()
  await waitFor(() => expect(hook.result.current.quota).not.toBeNull())
  act(() => hook.result.current.send('新帳號'))
  act(() => calls[0].onError({ status: 403, code: 'unknown' }))
  expect(hook.result.current.messages[0].content).toBe('新帳號')
  expect(hook.result.current.isBusy).toBe(true)
})

it('同一頁的完整對話和浮動小窗收到同帳號的拒絕時同步清除', async () => {
  const { hook: widget } = await setup()
  const { hook: page, calls } = await setup([{ id: 's2' }])
  act(() => page.result.current.send('私人問題'))
  act(() => calls[0].onError({ status: 403, code: 'unknown' }))
  expect(widget.result.current.quota).toBeNull()
  expect(widget.result.current.sessionId).toBeNull()
  expect(page.result.current.sessionId).toBeNull()
})
