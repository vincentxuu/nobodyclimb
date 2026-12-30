import { beforeEach, describe, expect, it, vi } from 'vitest'

// 非串流 /ai/ask 把 Langfuse trace id 放在 X-Trace-Id header，供 eval 腳本建 dataset run item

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
vi.mock('../../services/rank', () => ({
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
vi.mock('../../repositories/chat', () => ({
  isSessionOwnedBy: vi.fn(async () => true),
  listSessionMessages: vi.fn(async () => []),
  saveTurn: vi.fn(async () => ({ userMessageId: 'um', assistantMessageId: 'am' })),
}))

const state = vi.hoisted(() => ({ traceId: null as string | null }))
vi.mock('../../services/entry', () => ({
  QueryService: class {
    async ask() {
      return { query_id: 'q1', answer: '龍洞有很多路線', sources: [], suggested_questions: [] }
    }
    getLastTokenCount() {
      return 321
    }
    getLastTraceId() {
      return state.traceId
    }
  },
}))

import { aiRoutes } from '../ai'

const db = {
  prepare: (sql: string) => ({
    bind: () => ({
      run: async () => ({ meta: { changes: 1 } }),
      first: async () => (sql.includes('FROM users') ? { 1: 1 } : null),
    }),
  }),
}
const executionCtx = { waitUntil: () => {}, passThroughOnException() {} }

function ask() {
  return aiRoutes.request(
    '/ask',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '龍洞有什麼路線？' }),
    },
    { DB: db, CACHE: {} } as never,
    executionCtx as never
  )
}

beforeEach(() => {
  state.traceId = null
})

describe('POST /ai/ask（非串流）X-Trace-Id', () => {
  it('有 Langfuse trace 時回傳 X-Trace-Id header', async () => {
    state.traceId = 'trace-123'
    const res = await ask()
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Trace-Id')).toBe('trace-123')
  })

  it('沒有 trace（未啟用 Langfuse／快取命中）時不帶 header', async () => {
    const res = await ask()
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Trace-Id')).toBeNull()
  })
})
