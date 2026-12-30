/**
 * askAI 的 fallback 邊界：只有「確定請求沒送達後端」才退回一次性請求（askAIOnce → apiClient.post）
 */
import { TextDecoder, TextEncoder } from 'node:util'
import { type AIAskStreamHandlers, askAI } from '../ask'
import { AIChatError } from '../errors'
import { loadExpoFetch } from '../expoFetch'

// jest-expo 環境沒有 TextEncoder / TextDecoder，串流解碼需要
Object.assign(globalThis, { TextEncoder, TextDecoder })

const mockPost = jest.fn()
// import 會被 hoist 到 mockPost 初始化之前，factory 內需延後取值
jest.mock('@/lib/api', () => ({
  apiClient: {
    defaults: { baseURL: 'https://api.test/api/v1' },
    post: (...args: unknown[]) => mockPost(...args),
  },
}))
jest.mock('@/lib/tokenStorage', () => ({
  tokenStorage: { getAccessToken: () => 'token' },
}))
jest.mock('../expoFetch', () => ({ loadExpoFetch: jest.fn() }))

const mockLoadExpoFetch = jest.mocked(loadExpoFetch)

/** 讓 loadExpoFetch 回傳指定的 fetch 實作 */
function useExpoFetch(expoFetch: jest.Mock) {
  mockLoadExpoFetch.mockResolvedValue({ fetch: expoFetch } as unknown as Awaited<
    ReturnType<typeof loadExpoFetch>
  >)
  return expoFetch
}

const REQUEST = { query: '龍洞', include_sources: true as const }

const handlers = (): AIAskStreamHandlers => ({
  onToken: jest.fn(),
  onTokenReset: jest.fn(),
  onProgress: jest.fn(),
})

/** 模擬 expo/fetch 回傳的 SSE Response：依序吐出 chunks，`readError` 會在 chunks 吐完後丟出 */
function createStreamResponse(chunks: string[], readError?: Error) {
  const encoder = new TextEncoder()
  const queue = [...chunks]
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          const chunk = queue.shift()
          if (chunk !== undefined) return { done: false, value: encoder.encode(chunk) }
          if (readError) throw readError
          return { done: true, value: undefined }
        },
        cancel: async () => {},
      }),
    },
  }
}

beforeEach(() => {
  mockPost.mockReset()
  mockLoadExpoFetch.mockReset()
})

describe('askAI fallback 範圍', () => {
  it('載入串流模組期間中止，不得使用下一個帳號的 token 送出', async () => {
    const controller = new AbortController()
    const fetch = useExpoFetch(jest.fn().mockResolvedValue(createStreamResponse([])))
    const pending = askAI(REQUEST, handlers(), controller.signal)
    controller.abort()
    await expect(pending).rejects.toThrow()
    expect(fetch).not.toHaveBeenCalled()
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('expo/fetch 載入失敗（請求未送出）→ 退回一次性請求', async () => {
    mockLoadExpoFetch.mockRejectedValue(new Error('native module NetworkFetchModule missing'))
    mockPost.mockResolvedValue({
      status: 200,
      data: { success: true, data: { answer: '一次性回答', sources: [] } },
    })

    const result = await askAI(
      { ...REQUEST, expected_user_id: 'alice', client_request_id: 'submission-1' },
      handlers(),
      new AbortController().signal
    )

    expect(result.answer).toBe('一次性回答')
    expect(mockPost.mock.calls[0][1].expected_user_id).toBe('alice')
    expect(mockPost.mock.calls[0][1].client_request_id).toBe('submission-1')
    expect(mockPost).toHaveBeenCalledTimes(1)
    expect(mockPost.mock.calls[0][0]).toBe('/ai/ask')
  })

  it('fetch 被拒（網路錯誤，請求可能已送達）→ 不退回，丟 interrupted', async () => {
    useExpoFetch(jest.fn().mockRejectedValue(new TypeError('Network request failed')))

    const error = await askAI(REQUEST, handlers(), new AbortController().signal).catch((e) => e)

    expect(error).toBeInstanceOf(AIChatError)
    expect(error.code).toBe('interrupted')
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('HTTP 401 → 退回一次性請求，讓 axios interceptor 走 token refresh', async () => {
    useExpoFetch(
      jest.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ success: false, error: 'unauthorized' }),
      })
    )
    mockPost.mockResolvedValue({
      status: 200,
      data: { success: true, data: { answer: '刷新後的回答', sources: [] } },
    })

    const result = await askAI(REQUEST, handlers(), new AbortController().signal)

    expect(result.answer).toBe('刷新後的回答')
    expect(mockPost).toHaveBeenCalledTimes(1)
  })

  it('HTTP 401 退回一次性請求時沿用串流送出的 client_request_id', async () => {
    const expoFetch = useExpoFetch(
      jest.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ success: false, error: 'unauthorized' }),
      })
    )
    mockPost.mockResolvedValue({
      status: 200,
      data: { success: true, data: { answer: '刷新後的回答', sources: [] } },
    })

    await askAI(REQUEST, handlers(), new AbortController().signal)

    const streamBody = JSON.parse(expoFetch.mock.calls[0][1].body)
    expect(streamBody.client_request_id).toMatch(/^nc1_\d{13}_[a-zA-Z0-9]{24}$/)
    expect(mockPost.mock.calls[0][1].client_request_id).toBe(streamBody.client_request_id)

    await askAI(REQUEST, handlers(), new AbortController().signal)
    const next = JSON.parse(expoFetch.mock.calls[1][1].body)
    expect(next.client_request_id).toMatch(/^nc1_\d{13}_[a-zA-Z0-9]{24}$/)
    expect(next.client_request_id).not.toBe(streamBody.client_request_id)
    expect(mockPost.mock.calls[1][1].client_request_id).toBe(next.client_request_id)
  })

  it('呼叫端已帶 client_request_id 時串流與 fallback 都沿用', async () => {
    const expoFetch = useExpoFetch(
      jest.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ success: false, error: 'unauthorized' }),
      })
    )
    mockPost.mockResolvedValue({
      status: 200,
      data: { success: true, data: { answer: '一次性回答', sources: [] } },
    })

    await askAI(
      { ...REQUEST, expected_user_id: 'alice', client_request_id: 'submission-1' },
      handlers(),
      new AbortController().signal
    )

    expect(JSON.parse(expoFetch.mock.calls[0][1].body).expected_user_id).toBe('alice')
    expect(JSON.parse(expoFetch.mock.calls[0][1].body).client_request_id).toBe('submission-1')
    expect(mockPost.mock.calls[0][1].expected_user_id).toBe('alice')
    expect(mockPost.mock.calls[0][1].client_request_id).toBe('submission-1')
  })

  it('HTTP 5xx → 不退回，原樣丟出 AIChatError', async () => {
    useExpoFetch(
      jest.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({ success: false, error: 'circuit_open' }),
      })
    )

    const error = await askAI(REQUEST, handlers(), new AbortController().signal).catch((e) => e)

    expect(error).toBeInstanceOf(AIChatError)
    expect(error).toMatchObject({ code: 'circuit_open', status: 503 })
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('已收到 token 後中途斷線 → 不退回，丟 interrupted', async () => {
    useExpoFetch(
      jest
        .fn()
        .mockResolvedValue(
          createStreamResponse(
            ['data: {"type":"token","token":"龍洞"}\n\n'],
            new Error('connection reset')
          )
        )
    )
    const h = handlers()

    const error = await askAI(REQUEST, h, new AbortController().signal).catch((e) => e)

    expect(error).toBeInstanceOf(AIChatError)
    expect(error.code).toBe('interrupted')
    expect(h.onToken).toHaveBeenCalledWith('龍洞')
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('已收到 token 後收到 SSE error 事件 → 不退回，丟對應錯誤碼', async () => {
    useExpoFetch(
      jest
        .fn()
        .mockResolvedValue(
          createStreamResponse([
            'data: {"type":"token","token":"龍洞"}\n\n',
            'data: {"type":"error","code":"timeout","message":"逾時"}\n\n',
          ])
        )
    )

    const error = await askAI(REQUEST, handlers(), new AbortController().signal).catch((e) => e)

    expect(error).toBeInstanceOf(AIChatError)
    expect(error.code).toBe('timeout')
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('使用者中止 → 原樣丟出，不退回', async () => {
    const controller = new AbortController()
    const abortError = new Error('Aborted')
    useExpoFetch(
      jest.fn().mockImplementation(() => {
        controller.abort()
        return Promise.reject(abortError)
      })
    )

    await expect(askAI(REQUEST, handlers(), controller.signal)).rejects.toBe(abortError)
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('串流正常完成 → 回傳 done 事件內容', async () => {
    useExpoFetch(
      jest
        .fn()
        .mockResolvedValue(
          createStreamResponse([
            'data: {"type":"token","token":"龍"}\n\n',
            'data: {"type":"token","token":"洞"}\n\n',
            'data: {"type":"done","answer":"龍洞（最終版）","query_id":"q1","quota_remaining":4}\n\n',
          ])
        )
    )
    const h = handlers()

    const result = await askAI(REQUEST, h, new AbortController().signal)

    expect(result).toMatchObject({ answer: '龍洞（最終版）', queryId: 'q1', quotaRemaining: 4 })
    expect(h.onToken).toHaveBeenCalledTimes(2)
    expect(mockPost).not.toHaveBeenCalled()
  })
})

describe('目標變更預覽', () => {
  const draft = {
    id: 'd',
    module: 'goals',
    operation_id: 'd',
    expires_at: '2030-03-04T00:00:00.000Z',
    approval_token: 'private',
    payload: { action: 'achieve', goal_id: 'g' },
  }
  const preview = {
    ...draft,
    preview: {
      kind: 'achieve',
      target_id: 'g',
      base_version: 'a'.repeat(64),
      rows: [{ key: 'status', from: 'active', to: 'achieved', reason: 'achieve', default: 'keep' }],
      constraints_note: 'active_unchanged',
    },
  }
  const mismatch = { ...preview, preview: { ...preview.preview, target_id: 'other' } }

  it('串流宣告支援預覽，僅傳遞有效且與草稿一致的預覽', async () => {
    const chunks = [draft, mismatch, preview].map(
      (item) => 'data: ' + JSON.stringify({ type: 'preview', preview: item }) + '\n\n'
    )
    const expoFetch = useExpoFetch(
      jest
        .fn()
        .mockResolvedValue(
          createStreamResponse([...chunks, 'data: {"type":"done","answer":"待確認"}\n\n'])
        )
    )
    const onDraft = jest.fn()
    const result = await askAI(REQUEST, { ...handlers(), onDraft }, new AbortController().signal)
    expect(JSON.parse(expoFetch.mock.calls[0][1].body).supports_preview).toBe(true)
    expect(onDraft).toHaveBeenCalledTimes(1)
    expect(onDraft).toHaveBeenCalledWith(preview)
    expect(result.drafts).toEqual([preview])
    expect(result.answer).toBe('待確認')
  })

  it('一次性請求宣告支援預覽，沿用 drafts 並略過不一致的預覽', async () => {
    mockLoadExpoFetch.mockRejectedValue(new Error('unavailable'))
    mockPost.mockResolvedValue({
      status: 200,
      data: { success: true, data: { answer: '待確認', drafts: [preview, mismatch] } },
    })
    const result = await askAI(REQUEST, handlers(), new AbortController().signal)
    expect(mockPost.mock.calls[0][1].supports_preview).toBe(true)
    expect(result.drafts).toEqual([preview])
  })
})

it('串流草稿依 ID 去重，忽略無效資料，且票證不進入答案', async () => {
  const draft = {
    id: 'd',
    module: 'goals',
    operation_id: 'd',
    expires_at: '2030-03-04T00:00:00.000Z',
    approval_token: 'private',
    payload: { action: 'achieve', goal_id: 'g' },
  }
  const events = [
    draft,
    draft,
    { ...draft, id: 'd2' },
    { ...draft, id: 'd3', approval_token: null },
  ]
  useExpoFetch(
    jest
      .fn()
      .mockResolvedValue(
        createStreamResponse([
          ...events.map(
            (item) => 'data: ' + JSON.stringify({ type: 'draft', draft: item }) + '\n\n'
          ),
          'data: {"type":"done","answer":"待確認"}\n\n',
        ])
      )
  )
  const onDraft = jest.fn()
  const result = await askAI(REQUEST, { ...handlers(), onDraft }, new AbortController().signal)
  expect(result.answer).toBe('待確認')
  expect(result.drafts).toEqual([draft, { ...draft, id: 'd2' }])
  expect(onDraft).toHaveBeenCalledTimes(3)
})

describe('安全提醒', () => {
  const safety = {
    level: 'emergency',
    message: '測試提醒',
    links: [{ label: '協助', href: 'tel:119' }],
  }
  const expected = {
    safety,
    answer: safety.message,
    sources: [],
    suggestedQuestions: [],
    drafts: [],
  }
  it.each(['safety', 'done'])('收到 %s 時覆蓋先前內容且不再處理後續事件', async (type) => {
    const h = handlers()
    const draft = {
      id: 'd',
      module: 'goals',
      operation_id: 'd',
      expires_at: '2030-03-04T00:00:00.000Z',
      approval_token: 'secret',
      payload: { action: 'achieve', goal_id: 'g' },
    }
    const chunks = [
      { type: 'token', token: 'prior' },
      { type: 'draft', draft },
      { type, safety, answer: 'irrelevant' },
      { type: 'token', token: 'ignore' },
      { type: 'error', code: 'internal' },
    ]
      .map((event) => 'data: ' + JSON.stringify(event) + '\n')
      .join('')
    useExpoFetch(jest.fn().mockResolvedValue(createStreamResponse([chunks])))
    expect(await askAI(REQUEST, h, new AbortController().signal)).toEqual(expected)
    expect(h.onToken).toHaveBeenCalledTimes(1)
    expect(mockPost).not.toHaveBeenCalled()
  })
  it('跨段傳送安全卡後即使連線中斷也保留卡片', async () => {
    useExpoFetch(
      jest
        .fn()
        .mockResolvedValue(
          createStreamResponse(
            ['data: {"type":"safety","safe', 'ty":' + JSON.stringify(safety) + '}\n'],
            new Error('offline')
          )
        )
    )
    expect(await askAI(REQUEST, handlers(), new AbortController().signal)).toEqual(expected)
    expect(mockPost).not.toHaveBeenCalled()
  })
  it('一次性請求只顯示安全卡', async () => {
    mockLoadExpoFetch.mockRejectedValue(new Error('no fetch'))
    mockPost.mockResolvedValue({
      status: 200,
      data: { success: true, data: { safety, answer: 'prior', suggested_questions: ['more'] } },
    })
    expect(await askAI(REQUEST, handlers(), new AbortController().signal)).toEqual(expected)
  })
  it('不信任含任意連結的安全卡，也不顯示後續模型回答', async () => {
    const invalid = { ...safety, links: [{ label: 'assist', href: 'https://example.com/unsafe' }] }
    useExpoFetch(
      jest
        .fn()
        .mockResolvedValue(
          createStreamResponse([
            'data: ' + JSON.stringify({ type: 'safety', safety: invalid }) + '\n',
            'data: {"type":"done","answer":"unsafe"}\n',
          ])
        )
    )
    const result = await askAI(REQUEST, handlers(), new AbortController().signal)
    expect(result.safety?.links).toEqual([])
    expect(JSON.stringify(result)).not.toContain('unsafe')
  })
})
