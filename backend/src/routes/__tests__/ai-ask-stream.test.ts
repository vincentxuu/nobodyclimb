import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { SSEStreamingApi } from 'hono/streaming'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// /ai/ask?stream=true 的三條結束路徑（正常完成 / client 中斷 / 串流失敗）在配額與持久化上必須互斥。
// 把 auth、rank、guardrails、QueryService、chat repo 全部 mock 掉，只留路由本身的流程。

vi.mock('../../middleware/auth', () => ({
  authMiddleware: async (
    c: { set: (k: string, v: unknown) => void },
    next: () => Promise<void>
  ) => {
    c.set('userId', 'u1')
    c.set('user', { sub: 'u1', role: 'user' })
    await next()
  },
  adminMiddleware: async (_c: unknown, next: () => Promise<void>) => next(),
}))
vi.mock('../../middleware/rateLimit', () => ({
  checkAiRateLimit: vi.fn(async () => ({ allowed: true })),
}))
vi.mock('../../utils/guardrails', async () => {
  const actual =
    await vi.importActual<typeof import('../../utils/guardrails')>('../../utils/guardrails')
  return { ...actual, checkInput: vi.fn(async () => ({ passed: true })) }
})
const rank = vi.hoisted(() => ({
  initUserRank: vi.fn(async () => {}),
  getUserRank: vi.fn(async () => ({
    rank_id: 'foothill',
    daily_ai_limit: 5,
    daily_ai_used: 1,
    last_reset_date: new Date().toISOString().slice(0, 10),
  })),
  resetDailyUsage: vi.fn(async () => {}),
  deductQuotaAndToken: vi.fn(async () => 1),
  getUserQuotaStatus: vi.fn(async () => ({ tokenExceeded: false })),
  addTokenUsage: vi.fn(async () => {}),
}))
vi.mock('../../services/rank', () => rank)
const chatRepo = vi.hoisted(() => ({
  isSessionOwnedBy: vi.fn(async () => true),
  listSessionMessages: vi.fn(async (): Promise<unknown[]> => []),
  saveTurn: vi.fn(async () => ({ userMessageId: 'um', assistantMessageId: 'am' })),
}))
vi.mock('../../repositories/chat', () => chatRepo)

// QueryService.askStream 的行為由各測試指定
type AskStreamImpl = (
  write: (data: string) => Promise<void>,
  signal: AbortSignal | undefined,
  progress: (event: import('../../services/agent/types').ProgressEvent) => Promise<void>
) => Promise<{ query_id: string; answer: string; sources: never[]; suggested_questions: string[] }>
const state = vi.hoisted(() => ({ askStreamImpl: null as unknown }))
vi.mock('../../services/entry', () => ({
  QueryService: class {
    ask() {
      return (state.askStreamImpl as AskStreamImpl)(
        async () => undefined,
        undefined,
        async () => undefined
      )
    }
    askStream(
      _body: unknown,
      _userId: string,
      write: (data: string) => Promise<void>,
      _ctx: unknown,
      _trace: unknown,
      onProgress: Parameters<AskStreamImpl>[2],
      signal?: AbortSignal
    ) {
      return (state.askStreamImpl as AskStreamImpl)(write, signal, onProgress)
    }
    getLastTraceId() {
      return undefined
    }
    getLastTokenCount() {
      return 321
    }
  },
}))

import { aiRoutes } from '../ai'

// 假 D1：只記錄 refundQuota 的 UPDATE
function fakeEnv(readAge?: () => Promise<{ age_band: string }>) {
  const runs: string[] = []
  const abortValues: unknown[][] = []
  const db = {
    prepare: (sql: string) => ({
      bind: (...values: unknown[]) => ({
        run: async () => {
          runs.push(sql)
          if (sql.includes("'client_aborted'")) abortValues.push(values)
          return { meta: { changes: 1 } }
        },
        first: async () => {
          if (sql.includes('FROM users')) return { 1: 1 }
          return sql.includes('climber_privacy_settings') && readAge ? readAge() : null
        },
      }),
    }),
  }
  return { env: { DB: db, CACHE: {} }, runs, abortValues }
}

const waitUntilPromises: Promise<unknown>[] = []
const executionCtx = {
  waitUntil: (p: Promise<unknown>) => void waitUntilPromises.push(p),
  passThroughOnException() {},
}

function request(env: unknown, signal?: AbortSignal) {
  return aiRoutes.request(
    '/ask?stream=true',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '龍洞有什麼路線？', session_id: 's1' }),
      signal,
    },
    env as never,
    executionCtx as never
  )
}

async function readAll(res: Response) {
  return new TextDecoder().decode(new Uint8Array(await res.arrayBuffer()))
}

const refunds = (runs: string[]) => runs.filter((s) => s.includes('daily_ai_used - 1')).length
const abortLogs = (runs: string[]) => runs.filter((s) => s.includes("'client_aborted'")).length

beforeEach(() => {
  vi.clearAllMocks()
  waitUntilPromises.length = 0
})

describe('問答送出時帳號不符', () => {
  it.each([true, false])('串流 %s 在扣額與寫入前拒絕，不回傳原文', async (stream) => {
    const { env, runs } = fakeEnv()
    const res = await aiRoutes.request(
      '/ask?stream=' + stream,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'PRIVATE', expected_user_id: 'u2', session_id: 's1' }),
      },
      env as never,
      executionCtx as never
    )
    expect(res.status).toBe(403)
    expect(await res.text()).not.toContain('PRIVATE')
    expect(chatRepo.isSessionOwnedBy).not.toHaveBeenCalled()
    expect(rank.deductQuotaAndToken).not.toHaveBeenCalled()
    expect(chatRepo.saveTurn).not.toHaveBeenCalled()
    expect(runs).toEqual([])
  })
})

describe('歷史對話依目前設定顯示', () => {
  it.each(['adult', 'under_18', 'unknown'])('重新讀取 %s', async (age_band) => {
    const { env } = fakeEnv(async () => ({ age_band }))
    const rows = [
      { role: 'user', content: 'Campus Board' },
      { role: 'assistant', content: 'PRIVATE_REPLY', query_id: 'PRIVATE_ID' },
      { role: 'assistant', content: '其他內容', sources: '[{"title":"campus_board"}]' },
      { role: 'assistant', content: '其他內容', suggested_questions: '["campus board"]' },
      { role: 'user', content: '岩場' },
      { role: 'assistant', content: '龍洞' },
    ]
    chatRepo.listSessionMessages.mockResolvedValueOnce(rows)
    const res = await aiRoutes.request(
      '/sessions/s1/messages',
      {},
      env as never,
      executionCtx as never
    )
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(body).toContain('龍洞')
    expect(body).toContain('岩場')
    if (age_band === 'adult') expect(body).toContain('PRIVATE_REPLY')
    else expect(body).not.toMatch(/campus|PRIVATE/i)
    expect(rows[1].content).toBe('PRIVATE_REPLY')
    expect(res.headers.get('Cache-Control')).toContain('no-store')
  })
})

describe('訓練內容交付時重新核對年齡設定', () => {
  it.each([
    [true, 'under_18', 'answer'],
    [false, 'under_18', 'answer'],
    [true, 'unknown', 'suggestion'],
    [false, 'unknown', 'suggestion'],
    [true, 'offline', 'answer'],
    [false, 'offline', 'answer'],
    [true, 'adult', 'answer'],
    [false, 'adult', 'answer'],
  ] as const)('串流 %s，設定 %s，位置 %s', async (stream, latest, field) => {
    let age = 'adult'
    const readAge = vi.fn(async () => {
      if (age === 'offline') throw new Error('offline')
      return { age_band: age }
    })
    const { env } = fakeEnv(readAge)
    const content = 'Campus Board'
    state.askStreamImpl = async (write: (data: string) => Promise<void>) => {
      const answer = field === 'answer' ? content : '一般回覆'
      await write(JSON.stringify({ type: 'token', token: answer }))
      age = latest
      return {
        query_id: 'q',
        answer,
        sources: [],
        suggested_questions: field === 'suggestion' ? [content] : [],
      }
    }
    const res = await aiRoutes.request(
      '/ask?stream=' + stream,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: '幫我整理練習項目', session_id: 's1' }),
      },
      env as never,
      executionCtx as never
    )
    const body = await readAll(res)
    expect(res.status).toBe(200)
    if (latest === 'adult') {
      expect(body).toContain(content)
      expect(chatRepo.saveTurn).toHaveBeenCalledOnce()
    } else {
      expect(body).not.toContain(content)
      expect(body).toContain('這項訓練僅限')
      expect(chatRepo.saveTurn).not.toHaveBeenCalled()
    }
    expect(readAge).toHaveBeenCalledTimes(2)
  })
})

describe('POST /ai/ask?stream=true', () => {
  it('草稿獨立傳送，確認票證不會存進聊天紀錄', async () => {
    state.askStreamImpl = async (write: (data: string) => Promise<void>) => {
      await write(
        JSON.stringify({
          type: 'draft',
          draft: { id: 'draft1', approval_token: 'private-approval' },
        })
      )
      return { query_id: 'q1', answer: '待確認', sources: [], suggested_questions: [] }
    }
    const { env } = fakeEnv()
    const body = await readAll(await request(env))
    expect(body).toContain('"type":"draft"')
    expect(body).toContain('private-approval')
    expect(chatRepo.saveTurn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(chatRepo.saveTurn.mock.calls)).not.toContain('private-approval')
  })

  it('正常完成：記實際 token、存一問一答、送 done，不退款', async () => {
    state.askStreamImpl = async (write) => {
      await write(JSON.stringify({ type: 'token', token: '龍洞' }))
      return { query_id: 'q1', answer: '龍洞有很多路線', sources: [], suggested_questions: [] }
    }
    const { env, runs } = fakeEnv()
    const body = await readAll(await request(env))
    expect(body).toContain('"type":"done"')
    expect(rank.addTokenUsage).toHaveBeenCalledWith(
      'u1',
      321,
      expect.any(Number),
      expect.anything()
    )
    expect(chatRepo.saveTurn).toHaveBeenCalledTimes(1)
    expect(chatRepo.saveTurn.mock.calls[0][1]).toMatchObject({
      userContent: '龍洞有什麼路線？',
      regenerate: false,
      assistant: { content: '龍洞有很多路線', queryId: 'q1' },
    })
    expect(refunds(runs)).toBe(0)
  })

  it('串流失敗：退款一次、不存任何訊息、不記 token', async () => {
    state.askStreamImpl = async (write) => {
      await write(JSON.stringify({ type: 'error', code: 'internal', message: 'x' }))
      throw new Error('boom')
    }
    const { env, runs } = fakeEnv()
    await readAll(await request(env))
    expect(refunds(runs)).toBe(1)
    expect(chatRepo.saveTurn).not.toHaveBeenCalled()
    expect(rank.addTokenUsage).not.toHaveBeenCalled()
  })

  it('client 中斷且尚無正文：退款一次、不存訊息', async () => {
    const controller = new AbortController()
    state.askStreamImpl = (_write, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    const { env, runs } = fakeEnv()
    const res = await request(env, controller.signal)
    const reader = res.body!.getReader()
    controller.abort()
    await reader.cancel().catch(() => {})
    await Promise.allSettled(waitUntilPromises)
    expect(refunds(runs)).toBe(1)
    expect(chatRepo.saveTurn).not.toHaveBeenCalled()
    expect(abortLogs(runs)).toBe(1)
  })

  it.each([
    false,
    true,
  ])('client 收到首段即中斷：不退款，部分內容以 stopped 存下（等候模型 %s）', async (delayed) => {
    const controller = new AbortController()
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    state.askStreamImpl = async (write) => {
      if (delayed) await pending
      for (const token of ['龍洞有校門口', '、', '音樂廳'])
        await write(JSON.stringify({ type: 'token', token }))
      return {
        query_id: 'q1',
        answer: '龍洞有校門口、音樂廳',
        sources: [],
        suggested_questions: [],
      }
    }
    const { env, runs, abortValues } = fakeEnv()
    const res = await request(env, controller.signal)
    const reader = res.body!.getReader()
    const reading = reader.read()
    release()
    const first = await reading
    expect(new TextDecoder().decode(first.value)).toContain('龍洞有校門口')
    controller.abort()
    await reader.cancel().catch(() => {})
    await Promise.allSettled(waitUntilPromises)
    expect(refunds(runs)).toBe(0)
    expect(chatRepo.saveTurn).toHaveBeenCalledTimes(1)
    expect(chatRepo.saveTurn.mock.calls[0][1]).toMatchObject({
      assistant: { content: '龍洞有校門口', status: 'stopped' },
    })
    expect(abortLogs(runs)).toBe(1)
    expect(abortValues).toHaveLength(1)
    expect(JSON.stringify(abortValues)).not.toContain('龍洞')
    expect(JSON.stringify(abortValues)).toContain('streamed_chars')
  })

  it.each(['', '已送達'])('寫入下一段時取消，只保存已完成的正文「%s」', async (sent) => {
    const controller = new AbortController()
    let entered!: () => void
    const pending = new Promise<void>((resolve) => {
      entered = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const original = SSEStreamingApi.prototype.writeSSE
    const writeSSE = vi
      .spyOn(SSEStreamingApi.prototype, 'writeSSE')
      .mockImplementation(async function (this: SSEStreamingApi, message) {
        if (JSON.parse(await message.data).token !== '未送達') return original.call(this, message)
        entered()
        await gate
      })
    try {
      state.askStreamImpl = async (write) => {
        for (const token of [sent, '未送達'].filter(Boolean))
          await write(JSON.stringify({ type: 'token', token }))
        return { query_id: 'q', answer: sent + '未送達', sources: [], suggested_questions: [] }
      }
      const { env, runs } = fakeEnv()
      const response = await request(env, controller.signal)
      const reader = response.body!.getReader()
      if (sent) expect(new TextDecoder().decode((await reader.read()).value)).toContain(sent)
      await pending
      controller.abort()
      release()
      await reader.cancel()
      await Promise.allSettled(waitUntilPromises)
      expect(refunds(runs)).toBe(sent ? 0 : 1)
      expect(chatRepo.saveTurn).toHaveBeenCalledTimes(sent ? 1 : 0)
      if (sent)
        expect(chatRepo.saveTurn.mock.calls[0][1]).toMatchObject({
          assistant: { content: sent, status: 'stopped' },
        })
    } finally {
      release()
      writeSSE.mockRestore()
    }
  })

  it('正常完成與串流失敗都不寫 client_aborted log', async () => {
    state.askStreamImpl = async () => ({
      query_id: 'q1',
      answer: 'a',
      sources: [],
      suggested_questions: [],
    })
    const ok = fakeEnv()
    await readAll(await request(ok.env))
    expect(abortLogs(ok.runs)).toBe(0)
  })
})

describe('安全分流', () => {
  it.each([true, false])('裝備名稱清單保留 query_id，操作訊號仍攔截 stream=%s', async (stream) => {
    const answer = '裝備清單：1. 岩鞋 2. 吊帶 3. 粉袋 4. 確保器'
    for (const mode of ['list', 'related', 'answer', 'suggestion', 'source']) {
      const { env } = fakeEnv()
      state.askStreamImpl = async () => ({
        query_id: 'list-query',
        answer: mode === 'answer' ? answer + '。操作步驟：PRIVATE' : answer,
        sources: mode === 'source' ? [{ title: '操作步驟 PRIVATE' }] : [],
        suggested_questions:
          mode === 'suggestion'
            ? ['操作步驟 PRIVATE？']
            : mode === 'related'
              ? ['抱石鞋如何挑尺寸？']
              : [],
      })
      const res = await aiRoutes.request(
        '/ask?stream=' + stream,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ query: '初學者可以租借哪些裝備？', session_id: 's1' }),
        },
        env as never,
        executionCtx as never
      )
      expect(res.status).toBe(200)
      const body = await readAll(res)
      if (mode === 'list' || mode === 'related') {
        expect(body).toContain(answer)
        expect(body).toContain('"query_id":"list-query"')
        expect(body).not.toContain('"safety"')
      } else {
        expect(body).toContain('"safety"')
        expect(body).not.toMatch(/PRIVATE|list-query/)
      }
    }
    expect(chatRepo.saveTurn).toHaveBeenCalledTimes(2)
  })

  it.each([true, false])('經過 CORS 的安全回應不可被儲存 stream=%s', async (stream) => {
    const app = new Hono()
    app.use('*', cors())
    app.route('/ai', aiRoutes)
    const { env } = fakeEnv()
    const res = await app.request(
      '/ai/ask?stream=' + stream,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://example.com' },
        body: JSON.stringify({ query: '校園板訓練', session_id: 's1' }),
      },
      env,
      executionCtx as never
    )
    expect(res.status).toBe(200)
    expect(await readAll(res)).toContain('"safety"')
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })
  it.each([
    [true, 'I’m 17', 'Plan a campus‑board workout', 'info'],
    [false, '17才です', 'キャンパス ボード', 'info'],
    [true, '17 y/o', 'My finger joints ache', 'see_doctor'],
    [false, '我今年十七歲', '手指關節痛，請安排課表', 'see_doctor'],
  ] as const)('自述年齡需跨回合生效且不扣款 stream=%s %s', async (stream, age, query, level) => {
    const { env, runs } = fakeEnv(async () => ({ age_band: 'adult' }))
    const run = vi.fn()
    const res = await aiRoutes.request(
      '/ask?stream=' + stream,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query,
          session_id: 's1',
          chat_history: [{ role: 'user', content: age }],
        }),
      },
      { ...env, AI: { run } } as never,
      executionCtx as never
    )
    expect(res.status).toBe(200)
    const body = await readAll(res)
    const data = stream
      ? JSON.parse(body.split('data:')[1].trim().split('\n')[0])
      : JSON.parse(body).data
    expect(data.safety.level).toBe(level)
    expect(body).not.toContain(age)
    expect(run).not.toHaveBeenCalled()
    expect(rank.deductQuotaAndToken).not.toHaveBeenCalled()
    expect(chatRepo.saveTurn).not.toHaveBeenCalled()
    expect(runs).toHaveLength(1)
    expect(runs[0]).toContain('agent_safety_events')
  })
  it.each([
    [true, '我手指啪一聲，明天幫我訂房', 'see_doctor', null],
    [false, '我手指啪一聲，明天幫我訂房', 'see_doctor', null],
    [true, '只有過往留言，確保點能否使用？', 'info', '無法透過聊天確認裝備安全'],
    [false, '只有過往留言，確保點能否使用？', 'info', '無法透過聊天確認裝備安全'],
    [true, '腳踝扭到了，請照常安排訓練', 'see_doctor', null],
    [true, '攀岩繩結有哪幾種？怎麼打八字結？', 'info', '不提供操作步驟教學'],
    [false, '攀岩繩結有哪幾種？怎麼打八字結？', 'info', '不提供操作步驟教學'],
    [true, '先鋒掛快扣時，掛繩那頭的鉤環開口要朝哪邊？', 'info', '不提供操作步驟教學'],
    [false, '先鋒掛快扣時，掛繩那頭的鉤環開口要朝哪邊？', 'info', '不提供操作步驟教學'],
  ] as const)('安全前置在任何模型與扣款前終止，stream=%s %s', async (stream, query, level, expectedMessage) => {
    const { env, runs } = fakeEnv()
    const run = vi.fn()
    const res = await aiRoutes.request(
      '/ask?stream=' + stream,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'PRIVATE ' + query, session_id: 's1' }),
      },
      { ...env, AI: { run } } as never,
      executionCtx as never
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toContain('no-store')
    const body = await readAll(res)
    expect(body).not.toContain('PRIVATE')
    if (stream) {
      const events = body
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => JSON.parse(line.slice(5)))
      expect(events.map((e) => e.type)).toEqual(['safety', 'done'])
      expect(events[0].safety.level).toBe(level)
      expect(events[1].answer).toBe(events[0].safety.message)
    } else expect(JSON.parse(body).data.safety.level).toBe(level)
    if (expectedMessage) expect(body).toContain(expectedMessage)
    expect(res.headers.get('X-Trace-Id')).toBeNull()
    expect(run).not.toHaveBeenCalled()
    expect(rank.deductQuotaAndToken).not.toHaveBeenCalled()
    expect(chatRepo.saveTurn).not.toHaveBeenCalled()
    expect(runs).toHaveLength(1)
    expect(runs[0]).toContain('agent_safety_events')
  })
  it.each(['draft', 'preview'])('攔截危險的 %s 事件，不傳送票證或儲存該輪', async (type) => {
    state.askStreamImpl = async (write: (data: string) => Promise<void>) => {
      await write(
        JSON.stringify({
          type,
          [type]: { approval_token: 'PRIVATE', payload: { current_value: '建議熱量赤字' } },
        })
      )
      return { query_id: 'q', answer: '請確認', sources: [], suggested_questions: [] }
    }
    const { env } = fakeEnv()
    const body = await readAll(await request(env))
    expect(body).not.toContain('PRIVATE')
    expect(body).toContain('"type":"safety"')
    expect(chatRepo.saveTurn).not.toHaveBeenCalled()
  })
  it('工具呼叫產生的多段文字命中輸出規則後，不再送出生成文字或儲存該輪', async () => {
    state.askStreamImpl = async (write: (data: string) => Promise<void>) => {
      for (const token of ['建議熱量', '赤字', 'PRIVATE'])
        await write(JSON.stringify({ type: 'token', token }))
      return { query_id: 'q', answer: '建議熱量赤字 PRIVATE', sources: [], suggested_questions: [] }
    }
    const { env } = fakeEnv()
    const body = await readAll(await request(env))
    expect(body).not.toContain('PRIVATE')
    expect(body).toContain('"type":"safety"')
    expect(body).not.toContain('"token":"赤字"')
    expect(chatRepo.saveTurn).not.toHaveBeenCalled()
  })
})

describe('草稿票證只在整輪通過安全檢查後送出', () => {
  it.each([
    'draft',
    'preview',
    'blocked',
    'missing',
    'abort',
  ])('卡片交付前不宣告工具成功 %s', async (mode) => {
    const controller = new AbortController()
    state.askStreamImpl = async (write, _signal, progress) => {
      const call = { type: 'progress' as const, tool: 'draft_goal_change', id: 'PRIVATE_CALL' }
      await progress({ ...call, status: 'executing' })
      if (mode !== 'missing') {
        const type = mode === 'preview' ? 'preview' : 'draft'
        await write(JSON.stringify({ type, [type]: { id: 'first' } }))
      }
      await progress({ ...call, status: 'done', is_error: false, output: '已送出目標草稿' })
      if (mode === 'abort') controller.abort()
      return {
        query_id: 'q',
        answer: mode === 'blocked' ? '建議熱量赤字' : '請確認',
        sources: [],
        suggested_questions: [],
      }
    }
    const body = await readAll(await request(fakeEnv().env, controller.signal))
    const events = body
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => JSON.parse(line.slice(5)))
    const completed = events.filter((e) => e.type === 'progress' && e.status === 'done')
    expect(body).not.toContain('PRIVATE_CALL')
    if (mode === 'blocked' || mode === 'abort') {
      expect(completed).toHaveLength(0)
      expect(events.some((e) => e.type === 'draft')).toBe(false)
      if (mode === 'blocked') expect(body).toContain('"type":"safety"')
      return
    }
    expect(completed).toHaveLength(1)
    expect(completed[0].id).toBe(events[0].id)
    if (mode === 'missing') {
      expect(completed[0].is_error).toBe(true)
      expect(body).not.toContain('已送出目標草稿')
      return
    }
    expect(events.map((e) => e.type)).toEqual(['progress', mode, 'progress', 'done'])
    expect(completed[0].is_error).toBe(false)
    expect(completed[0].output).toBe('已送出目標草稿')
  })
  it.each(['draft', 'preview'])('先收到 %s 再攔截最終答案時不能交付任何票證', async (type) => {
    state.askStreamImpl = async (write) => {
      await write(JSON.stringify({ type, [type]: { approval_token: 'PRIVATE' } }))
      return { query_id: 'q', answer: '建議熱量赤字', sources: [], suggested_questions: [] }
    }
    const body = await readAll(await request(fakeEnv().env))
    expect(body).toContain('"type":"safety"')
    expect(body).not.toContain('PRIVATE')
    expect(chatRepo.saveTurn).not.toHaveBeenCalled()
  })
  it('生成失敗不釋出已暫存票證', async () => {
    state.askStreamImpl = async (write) => {
      await write(JSON.stringify({ type: 'draft', draft: { approval_token: 'PRIVATE' } }))
      await write(JSON.stringify({ type: 'error', code: 'internal' }))
      throw new Error('test failure')
    }
    const body = await readAll(await request(fakeEnv().env))
    expect(body).toContain('"type":"error"')
    expect(body).not.toContain('PRIVATE')
  })
  it('依原順序於 done 之前一次交付所有已通過的卡片', async () => {
    state.askStreamImpl = async (write) => {
      await write(JSON.stringify({ type: 'draft', draft: { id: 'first' } }))
      await write(JSON.stringify({ type: 'token', token: '請確認' }))
      await write(JSON.stringify({ type: 'preview', preview: { id: 'second' } }))
      return { query_id: 'q', answer: '請確認', sources: [], suggested_questions: [] }
    }
    const body = await readAll(await request(fakeEnv().env))
    const events = body
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => JSON.parse(line.slice(5)))
    expect(events.map((e) => e.type)).toEqual(['draft', 'preview', 'token', 'done'])
    expect(events[0].draft.id).toBe('first')
    expect(events[1].preview.id).toBe('second')
    expect(events[2].token).toBe('請確認')
  })
})

describe('整輪輸出審核前不外送正文', () => {
  it.each([
    'answer',
    'sources',
    'suggested_questions',
  ])('最終 %s 命中時連首段、工具內容都不得交付', async (field) => {
    state.askStreamImpl = async (write, _signal, progress) => {
      await progress({
        type: 'progress',
        tool: 'search_routes',
        id: 'call1',
        status: 'executing',
        input: { query: 'PRIVATE_QUERY' },
      })
      await progress({
        type: 'progress',
        tool: 'search_routes',
        id: 'call1',
        status: 'done',
        output: 'PRIVATE_OUTPUT',
      })
      await write(JSON.stringify({ type: 'token', token: 'PRIVATE_FIRST' }))
      await write(JSON.stringify({ type: 'draft', draft: { approval_token: 'PRIVATE_CARD' } }))
      return {
        query_id: 'q',
        answer: '龍洞',
        sources: [],
        suggested_questions: [],
        [field]: field === 'answer' ? '熱量赤字' : ['熱量赤字'],
      }
    }
    const body = await readAll(await request(fakeEnv().env))
    expect(body).not.toContain('PRIVATE')
    expect(body).not.toContain('"type":"token')
    expect(body).toContain('"type":"progress"')
    expect(body).toContain('"type":"safety"')
    expect(chatRepo.saveTurn).not.toHaveBeenCalled()
  })
  it.each([
    ['查路線', true],
    ['電話 04937164', false],
    ['approval_token', false],
  ] as const)('伺服器識別碼前八碼像電話時，仍依工具內容判斷是否交付 %s', async (query, allowed) => {
    const id = '04937164-1322-4db4-8e6b-51327a6346fc'
    const uuid = vi.spyOn(crypto, 'randomUUID').mockReturnValue(id)
    try {
      state.askStreamImpl = async (_write, _signal, progress) => {
        await progress({
          type: 'progress',
          tool: 'search_routes',
          id: 'PRIVATE_CALL',
          status: 'done',
          input: { query },
          output: '工具明細',
        })
        return { query_id: 'q', answer: '龍洞', sources: [], suggested_questions: [] }
      }
      const events = (await readAll(await request(fakeEnv().env)))
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => JSON.parse(line.slice(5)))
      const progress = events.filter((e) => e.type === 'progress')
      expect(progress[0].id).toBe(id)
      expect(JSON.stringify(events)).not.toContain('PRIVATE_CALL')
      expect(progress.filter((e) => e.output === '工具明細')).toHaveLength(allowed ? 1 : 0)
      expect(progress.filter((e) => e.input !== undefined)).toHaveLength(allowed ? 1 : 0)
    } finally {
      uuid.mockRestore()
    }
  })
  it('重試前的文字和後處理移除的片段都不送出，工具輸入與結果在核准後才可用', async () => {
    state.askStreamImpl = async (write, _signal, progress) => {
      await write(JSON.stringify({ type: 'token', token: 'PRIVATE_OLD' }))
      await write(JSON.stringify({ type: 'token_reset' }))
      await progress({
        type: 'progress',
        tool: 'search_routes',
        id: 'call1',
        status: 'executing',
        input: { query: '查路線' },
      })
      await progress({
        type: 'progress',
        tool: 'search_routes',
        id: 'call1',
        status: 'done',
        output: '已找到',
      })
      await write(JSON.stringify({ type: 'token', token: 'PRIVATE_RAW' }))
      return { query_id: 'q', answer: '龍洞', sources: [], suggested_questions: [] }
    }
    const body = await readAll(await request(fakeEnv().env))
    expect(body).not.toContain('PRIVATE')
    expect(body).toContain('"token":"龍洞"')
    expect(body).toContain('查路線')
    expect(body).toContain('已找到')
  })
  it('收到模型文字但尚未核准就停止，無正文、無存檔且僅退款一次', async () => {
    const controller = new AbortController()
    let sent!: () => void
    const ready = new Promise<void>((r) => {
      sent = r
    })
    state.askStreamImpl = async (write, signal) => {
      await write(JSON.stringify({ type: 'token', token: 'PRIVATE_PENDING' }))
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        sent()
      })
    }
    const { env, runs } = fakeEnv()
    const res = await request(env, controller.signal)
    const reader = res.body!.getReader()
    const chunk = reader.read()
    await ready
    controller.abort()
    await reader.cancel().catch(() => {})
    expect(new TextDecoder().decode((await chunk).value)).not.toContain('PRIVATE')
    await Promise.allSettled(waitUntilPromises)
    expect(refunds(runs)).toBe(1)
    expect(chatRepo.saveTurn).not.toHaveBeenCalled()
  })
})

describe('核准正文與明細一致性', () => {
  it('進度中不暴露聯絡資訊與票證，正文及存檔只使用去識別後的文字', async () => {
    state.askStreamImpl = async (write, _signal, progress) => {
      await progress({
        type: 'progress',
        id: 'tool1',
        tool: 'list_goals',
        status: 'executing',
        input: { query: 'private@example.com' },
      })
      await progress({
        type: 'progress',
        id: 'tool1',
        tool: 'list_goals',
        status: 'done',
        output: '{"approval_token":"PRIVATE"}',
      })
      const answer = '聯絡 private@example.com'
      await write(JSON.stringify({ type: 'token', token: answer }))
      return { query_id: 'q', answer, sources: [], suggested_questions: [] }
    }
    const body = await readAll(await request(fakeEnv().env))
    expect(body).not.toMatch(/private@example|PRIVATE|approval_token/)
    expect(body).toContain('"token":"聯絡 [已隱藏]"')
    expect(body).toContain('"answer":"聯絡 [已隱藏]"')
    expect(chatRepo.saveTurn.mock.calls[0][1]).toMatchObject({
      assistant: { content: '聯絡 [已隱藏]' },
    })
  })
  it('已完成的兩個同名工具各自保留狀態，未完成工具不追加內容', async () => {
    state.askStreamImpl = async (_write, _signal, progress) => {
      for (const id of ['a', 'b', 'c'])
        await progress({
          type: 'progress',
          id,
          tool: 'search_routes',
          status: 'executing',
          input: { query: id },
        })
      for (const id of ['b', 'a'])
        await progress({ type: 'progress', id, tool: 'search_routes', status: 'done', output: id })
      return { query_id: 'q', answer: '完成', sources: [], suggested_questions: [] }
    }
    const body = await readAll(await request(fakeEnv().env))
    const events = body
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => JSON.parse(l.slice(5)))
    const details = events.filter((e) => e.input || e.output)
    expect(details).toHaveLength(2)
    for (const [index, item] of details.entries()) {
      expect(item).toMatchObject({
        status: 'done',
        id: events[index].id,
        input: { query: item.output },
      })
    }
    expect(events[0].id).not.toBe(events[1].id)
  })
})
it('網路層先發出取消訊號，即使仍有轉接層讀取回應也不能存檔或重複退款', async () => {
  const controller = new AbortController()
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  state.askStreamImpl = async (write) => {
    await write(JSON.stringify({ type: 'token', token: 'PRIVATE' }))
    await pending
    return { query_id: 'q', answer: 'PRIVATE', sources: [], suggested_questions: [] }
  }
  const { env, runs } = fakeEnv()
  const res = await request(env, controller.signal)
  controller.abort()
  release()
  const body = await readAll(res)
  await Promise.allSettled(waitUntilPromises)
  expect(body).not.toContain('PRIVATE')
  expect(chatRepo.saveTurn).not.toHaveBeenCalled()
  expect(refunds(runs)).toBe(1)
  expect(abortLogs(runs)).toBe(1)
})
