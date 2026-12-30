import { goalDraftCardSchema, goalPreviewCardSchema } from '@nobodyclimb/schemas'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { goalCardEvent, goalCardResponse } from '../../services/domain/goal-card-response'

const legacy = {
  id: 'id',
  module: 'goals',
  operation_id: 'operation',
  payload: { action: 'progress', goal_id: 'a', current_value: '6' },
  approval_token: 'secret',
  expires_at: '2027-01-01T00:00:00Z',
} as const
const row = { key: 'current_value', from: null, to: '6', reason: 'progress', default: 'keep' }
const preview = {
  kind: 'progress',
  target_id: 'a',
  base_version: 'a'.repeat(64),
  rows: [row],
  constraints_note: 'active_unchanged',
}
const card = goalPreviewCardSchema.parse({ ...legacy, preview })

describe('目標變更預覽', () => {
  it('JSON 與串流僅向宣告支援的客戶端提供差異，票證只出現一次', () => {
    expect(goalCardResponse(card)).toEqual(legacy)
    expect(goalCardEvent(card)).toEqual({ type: 'draft', draft: legacy })
    expect(goalCardResponse(card, true)).toEqual(card)
    expect(goalCardEvent(card, true)).toEqual({ type: 'preview', preview: card })
    expect(goalCardEvent(legacy, true)).toEqual({ type: 'draft', draft: legacy })
    expect(goalPreviewCardSchema.safeParse(legacy).success).toBe(false)
  })
  it.each([
    { target_id: 'b' },
    { kind: 'achieve' },
    { base_version: 'invalid' },
    { rows: [] },
    { rows: [row, row] },
    { rows: [{ ...row, to: '9' }] },
    { rows: [{ ...row, key: 'status' }] },
    { rows: [{ ...row, reason: 'achieve' }] },
    { approval_token: 'extra' },
  ])('拒絕不相符的變更 %j', (patch) => {
    expect(
      goalDraftCardSchema.safeParse({ ...card, preview: { ...preview, ...patch } }).success
    ).toBe(false)
  })
  it('完成目標只允許從進行中改成已完成', () => {
    const achieve = { ...card, payload: { action: 'achieve', goal_id: 'a' } }
    const status = { ...row, key: 'status', from: 'active', to: 'achieved', reason: 'achieve' }
    for (const from of ['active', 'achieved', null]) {
      expect(
        goalPreviewCardSchema.safeParse({
          ...achieve,
          preview: { ...preview, kind: 'achieve', rows: [{ ...status, from }] },
        }).success
      ).toBe(from === 'active')
    }
  })
  it('新增目標使用一般草稿', () => {
    const create = {
      ...legacy,
      payload: { action: 'create', title: 'A', goal_type: 'volume', target: '10' },
    }
    expect(goalCardEvent(goalDraftCardSchema.parse(create), true)).toEqual({
      type: 'draft',
      draft: create,
    })
    expect(goalDraftCardSchema.safeParse({ ...create, preview }).success).toBe(false)
  })
})

import { saveTurn } from '../../repositories/chat'
import { QueryService } from '../../services/entry'
import { aiRoutes } from '../ai'

vi.mock('../../middleware/auth', () => ({
  authMiddleware: async (
    c: { set: (key: string, value: unknown) => void },
    next: () => Promise<void>
  ) => {
    c.set('userId', 'alice')
    c.set('user', { role: 'admin' })
    await next()
  },
  adminMiddleware: vi.fn(),
}))
vi.mock('../../repositories/chat', () => ({
  isSessionOwnedBy: async () => true,
  listSessionMessages: async () => [],
  saveTurn: vi.fn(async () => ({ userMessageId: 'u', assistantMessageId: 'a' })),
}))
afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('POST /ai/ask 預覽版本相容性', () => {
  it.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ])('stream=%s supports_preview=%s', async (stream, optIn) => {
    const tasks: Promise<unknown>[] = []
    const ctx = {
      waitUntil: (task: Promise<unknown>) => tasks.push(task),
      passThroughOnException() {},
    }
    const db = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => (sql.includes('FROM users') ? { 1: 1 } : null),
          all: async () => ({ results: [] }),
        }),
        first: async () => null,
        all: async () => ({ results: [] }),
      }),
    }
    vi.spyOn(QueryService.prototype, 'ask').mockImplementation(
      async (_request, _user, _ctx, _token, _trace, _progress, opts) => {
        await opts?.onDraft?.(card)
        return { answer: '請確認', query_id: 'q', sources: [], suggested_questions: [] }
      }
    )
    const res = await aiRoutes.request(
      stream ? '/ask?stream=true' : '/ask',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: '修改攀岩目標進度',
          session_id: 's',
          supports_preview: optIn || undefined,
        }),
      },
      { DB: db, CACHE: {} } as never,
      ctx as never
    )
    const text = await res.text()
    expect(res.status).toBe(200)
    if (stream) {
      const events = text
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => JSON.parse(line.slice(5)))
      expect(events[0]).toEqual(
        optIn ? { type: 'preview', preview: card } : { type: 'draft', draft: legacy }
      )
      expect(events.map((e) => e.type)).toEqual([optIn ? 'preview' : 'draft', 'done'])
    } else {
      expect(JSON.parse(text).data.drafts).toEqual([optIn ? card : legacy])
      expect(res.headers.get('cache-control')).toContain('no-store')
    }
    await Promise.all(tasks)
    expect(saveTurn).toHaveBeenCalledOnce()
    expect(JSON.stringify(vi.mocked(saveTurn).mock.calls)).not.toMatch(
      /approval_token|base_version|secret/
    )
  })
})
