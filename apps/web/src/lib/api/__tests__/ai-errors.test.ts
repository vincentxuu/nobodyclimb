import { TextDecoder, TextEncoder } from 'node:util'
import en from '../../../../messages/en'
import ja from '../../../../messages/ja'
import zh from '../../../../messages/zh'
import type { AIRequestError, AIStreamDoneEvent } from '../ai'
import {
  AI_ERROR_CODES,
  askAI,
  askAIStream,
  normalizeAIErrorCode,
  parseAIErrorResponse,
  toAIRequestError,
} from '../ai'

import client from '../client'

jest.mock('../client', () => ({ __esModule: true, default: { post: jest.fn() } }))
jest.mock('../../constants', () => ({ API_BASE_URL: 'https://api.test/api/v1' }))
jest.mock('@nobodyclimb/api-client/web', () => ({ getAccessToken: () => 'token' }))

describe('normalizeAIErrorCode', () => {
  it('已知錯誤碼原樣回傳', () => {
    for (const code of AI_ERROR_CODES) expect(normalizeAIErrorCode(code)).toBe(code)
  })

  it('後端的 InvalidInput 統一成 invalid_input', () => {
    expect(normalizeAIErrorCode('InvalidInput')).toBe('invalid_input')
  })

  it('不認得或型別不對的一律 unknown', () => {
    expect(normalizeAIErrorCode('something_else')).toBe('unknown')
    expect(normalizeAIErrorCode(undefined)).toBe('unknown')
    expect(normalizeAIErrorCode(42)).toBe('unknown')
  })
})

describe('parseAIErrorResponse', () => {
  it('429 quota_exceeded 帶出配額資料', () => {
    const data = { tier: 'foothill', daily_limit: 2, daily_used: 2, resets_at: 'x' }
    expect(
      parseAIErrorResponse(429, { success: false, error: 'quota_exceeded', message: '…', data })
    ).toEqual({ code: 'quota_exceeded', status: 429, data })
  })

  it('429 的其他錯誤碼維持原樣', () => {
    expect(parseAIErrorResponse(429, { error: 'rate_limited' }).code).toBe('rate_limited')
    expect(parseAIErrorResponse(429, { error: 'token_quota_exceeded' }).code).toBe(
      'token_quota_exceeded'
    )
  })

  it('舊後端的 429 沒帶 code 時視為次數配額用盡', () => {
    expect(parseAIErrorResponse(429, { message: '配額用盡' }).code).toBe('quota_exceeded')
  })

  it('404 session_not_found、400 InvalidInput', () => {
    expect(parseAIErrorResponse(404, { error: 'session_not_found' })).toEqual({
      code: 'session_not_found',
      status: 404,
    })
    expect(parseAIErrorResponse(400, { error: 'InvalidInput' }).code).toBe('invalid_input')
  })

  it('回應不是 JSON 物件時為 unknown', () => {
    expect(parseAIErrorResponse(502, undefined)).toEqual({ code: 'unknown', status: 502 })
    expect(parseAIErrorResponse(500, 'oops')).toEqual({ code: 'unknown', status: 500 })
  })
})

describe('toAIRequestError', () => {
  it('axios 錯誤帶 response 時解析錯誤碼', () => {
    const error = { response: { status: 429, data: { error: 'rate_limited' } } }
    expect(toAIRequestError(error)).toEqual({ code: 'rate_limited', status: 429 })
  })

  it('沒有 response（連不上 / 逾時）為 network', () => {
    expect(toAIRequestError(new Error('Network Error'))).toEqual({ code: 'network' })
    expect(toAIRequestError(null)).toEqual({ code: 'network' })
  })
})

describe('Chat.errors 訊息 key', () => {
  it('三個語系都涵蓋所有錯誤碼', () => {
    for (const messages of [zh, en, ja]) {
      expect(Object.keys(messages.Chat.errors).sort()).toEqual([...AI_ERROR_CODES].sort())
    }
  })
})

describe('askAIStream', () => {
  const originalFetch = global.fetch
  const globals = global as unknown as { TextDecoder?: unknown }
  const originalTextDecoder = globals.TextDecoder

  beforeAll(() => {
    globals.TextDecoder = TextDecoder
  })

  afterAll(() => {
    global.fetch = originalFetch
    globals.TextDecoder = originalTextDecoder
  })

  // 以假的 reader 模擬 SSE body：每個 chunk 一次 read
  function mockStream(chunks: string[], failWith?: Error) {
    const encoder = new TextEncoder()
    const queue = [...chunks]
    const reader = {
      read: jest.fn(async () => {
        const next = queue.shift()
        if (next !== undefined) return { done: false, value: encoder.encode(next) }
        if (failWith) throw failWith
        return { done: true, value: undefined }
      }),
      releaseLock: jest.fn(),
    }
    global.fetch = jest.fn(async () => ({
      ok: true,
      body: { getReader: () => reader },
    })) as unknown as typeof fetch
  }

  it('串流與一次性請求均保留呼叫端傳入的識別碼，未提供時各自產生新識別碼', async () => {
    const supplied = 'submission-1'
    const post = jest.mocked(client.post)
    post.mockClear()
    for (const id of [supplied, undefined]) {
      const request = { query: 'q', client_request_id: id }
      mockStream(['data: {"type":"done","query_id":"q1","answer":"回答"}\n\n'])
      await askAIStream(request, jest.fn(), jest.fn(), jest.fn())
      const body = jest.mocked(global.fetch).mock.calls[0][1]?.body
      const streamId = JSON.parse(String(body)).client_request_id
      post.mockResolvedValueOnce({ data: { success: true, data: { answer: '回答' } } })
      await askAI(request)
      const once = post.mock.lastCall?.[1] as { client_request_id: string }
      if (id) {
        expect(streamId).toBe(id)
        expect(once.client_request_id).toBe(id)
      } else {
        expect(streamId).toMatch(/^nc1_\d{13}_[a-zA-Z0-9]{24}$/)
        expect(once.client_request_id).toMatch(/^nc1_\d{13}_[a-zA-Z0-9]{24}$/)
        expect(once.client_request_id).not.toBe(streamId)
      }
    }
  })

  function run(signal?: AbortSignal) {
    const tokens: string[] = []
    const done: AIStreamDoneEvent[] = []
    const errors: AIRequestError[] = []
    const promise = askAIStream(
      { query: 'q' },
      (token) => tokens.push(token),
      (event) => done.push(event),
      (error) => errors.push(error),
      signal
    )
    return { tokens, done, errors, promise }
  }

  const safety = {
    level: 'see_doctor',
    message: '固定訊息',
    links: [{ label: '求助', href: 'tel:119' }],
  }

  it('安全事件結束這一輪，忽略後續 token、done、error 及斷線', async () => {
    mockStream(
      [
        'data: {"type":"safe',
        'ty","safety":' + JSON.stringify(safety) + '}\n\n',
        'data: {"type":"token","token":"PRIVATE"}\n\ndata: {"type":"done","answer":"PRIVATE"}\n\ndata: {"type":"error","code":"timeout"}\n\n',
      ],
      new Error('斷線')
    )
    const { tokens, done, errors, promise } = run()
    await promise
    expect(done).toEqual([
      {
        safety,
        answer: safety.message,
        query_id: '',
        sources: [],
        suggested_questions: [],
        quota_remaining: -1,
      },
    ])
    expect(tokens).toEqual([])
    expect(errors).toEqual([])
  })
  it('不信任 done 夾帶的連結或自由文字', async () => {
    mockStream([
      'data: ' +
        JSON.stringify({
          type: 'done',
          safety: { ...safety, links: [{ label: '假連結', href: 'javascript:evil()' }] },
          answer: 'PRIVATE',
        }) +
        '\n\n',
    ])
    const { done, promise } = run()
    await promise
    expect(done[0]).toMatchObject({ safety: null, answer: '' })
  })
  it('非串流只留驗證過的安全卡片，移除草稿、來源與正文', async () => {
    jest.mocked(client.post).mockResolvedValueOnce({
      data: {
        data: {
          answer: 'PRIVATE',
          safety,
          drafts: [{ approval_token: 'PRIVATE' }],
          sources: [{ title: 'PRIVATE' }],
        },
      },
    })
    const result = await askAI({ query: 'PRIVATE' })
    expect(result).toEqual({
      safety,
      answer: safety.message,
      query_id: '',
      sources: [],
      suggested_questions: [],
    })
  })

  it('HTTP 錯誤回傳結構化錯誤碼，不帶寫死的語系字串', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 429,
      body: null,
      json: async () => ({ success: false, error: 'quota_exceeded', data: { daily_limit: 2 } }),
    })) as unknown as typeof fetch
    const { errors, promise } = run()
    await promise
    expect(errors).toEqual([{ code: 'quota_exceeded', status: 429, data: { daily_limit: 2 } }])
  })

  it('token 與 done 事件（含跨 chunk 的行）', async () => {
    mockStream([
      'data: {"type":"token","token":"龍"}\n\ndata: {"type":"tok',
      'en","token":"洞"}\n\n',
      'data: {"type":"done","query_id":"q1","answer":"龍洞","sources":[],"suggested_questions":[],"quota_remaining":1}\n\n',
    ])
    const { tokens, done, errors, promise } = run()
    await promise
    expect(tokens).toEqual(['龍', '洞'])
    expect(done).toHaveLength(1)
    expect(done[0].query_id).toBe('q1')
    expect(errors).toEqual([])
  })

  it('SSE error 事件帶出 code', async () => {
    mockStream(['data: {"type":"error","code":"timeout","message":"逾時"}\n\n'])
    const { errors, promise } = run()
    await promise
    expect(errors).toEqual([{ code: 'timeout' }])
  })

  it('串流沒有 done 就結束時補 network 錯誤', async () => {
    mockStream(['data: {"type":"token","token":"a"}\n\n'])
    const { errors, promise } = run()
    await promise
    expect(errors).toEqual([{ code: 'network' }])
  })

  it('讀取途中斷線為 network；使用者 abort 則靜默', async () => {
    mockStream([], new Error('boom'))
    const failed = run()
    await failed.promise
    expect(failed.errors).toEqual([{ code: 'network' }])

    const abortError = new Error('aborted')
    abortError.name = 'AbortError'
    mockStream([], abortError)
    const aborted = run()
    await aborted.promise
    expect(aborted.errors).toEqual([])

    global.fetch = jest.fn(async () => {
      throw abortError
    }) as unknown as typeof fetch
    const abortedBeforeResponse = run()
    await abortedBeforeResponse.promise
    expect(abortedBeforeResponse.errors).toEqual([])
  })
})
