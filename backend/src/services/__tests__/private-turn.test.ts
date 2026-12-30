import { describe, expect, it, vi } from 'vitest'
import { getMemoriesSummary, getUserMemories } from '../../repositories/memory'
import { canCacheAnswer } from '../../utils/ai-privacy'
import { KVAgentCache } from '../agent/cache'
import { recallMemoryTool } from '../agent/tools/memory'
import type { ToolContext } from '../agent/types'
import { logQuery } from '../core/cache-log'
import { extractMemoriesFromQuery } from '../domain/memory'

function fixture() {
  const bind = vi.fn(() => ({
    run: async () => ({}),
    all: async () => ({
      results: [
        { memory_key: 'goals', content: 'PRIVATE-V6' },
        { memory_key: 'current_location', content: 'PRIVATE' },
        { memory_key: 'pain_log', content: 'PRIVATE' },
        { memory_key: 'preferred_region', content: '我住在 PRIVATE' },
        { memory_key: 'preferred_style', content: '抱石' },
      ],
    }),
  }))
  const db = { prepare: () => ({ bind }) } as unknown as D1Database
  return { db, bind }
}

describe('敏感資料與草稿隔離', () => {
  it.each([
    '手指受傷 PRIVATE',
    '我住在 PRIVATE',
    '焦慮 PRIVATE',
    'my elbow hurts PRIVATE',
    '肩が痛い PRIVATE',
    '手指肿了 PRIVATE',
    '轉貼文章：https://example.com',
  ])('不把 %s 送去自動抽取', async (query) => {
    const run = vi.fn()
    await extractMemoriesFromQuery(query, 'alice', fixture().db, { run } as never, {
      messageId: 'm',
      observedAt: new Date().toISOString(),
    })
    expect(run).not.toHaveBeenCalled()
  })
  it('模型輸出也要過濾，目標由目標模組管理', async () => {
    const { db, bind } = fixture()
    const run = async () => ({
      response: JSON.stringify(
        [
          ['goals', 'PRIVATE V6'],
          ['preferred_region', '我住在 PRIVATE'],
          ['preferred_style', '抱石'],
        ].map(([memory_key, content]) => ({ memory_key, content, memory_type: 'fact' }))
      ),
    })
    await extractMemoriesFromQuery('我喜歡抱石', 'alice', db, { run } as never, {
      messageId: 'm',
      observedAt: new Date().toISOString(),
    })
    expect(bind).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(bind.mock.calls)).toContain('抱石')
    expect(JSON.stringify(bind.mock.calls)).not.toContain('PRIVATE')
  })
  it('本人仍可管理舊記憶，摘要及工具不能引用', async () => {
    const { db } = fixture()
    expect(await getUserMemories('alice', db)).toHaveLength(5)
    expect(await getMemoriesSummary('alice', db)).toBe('preferred_style：抱石')
    expect(
      await recallMemoryTool.execute({ query: 'PRIVATE' }, {
        userId: 'alice',
        env: { DB: db },
      } as ToolContext)
    ).toEqual({ count: 0, memories: [], totalMemories: 1 })
  })
  it.each([
    'query',
    'response',
    'sources',
    'pipelineTrace',
  ])('任何欄位 %s 有敏感內容都遮蔽整筆自由文字', async (field) => {
    const { db, bind } = fixture()
    const value = '我手指受傷 PRIVATE'
    await logQuery(db, {
      userId: 'alice',
      query: 'PRIVATE',
      response: 'PRIVATE',
      sources: [],
      pipelineTrace: '{"text":"PRIVATE"}',
      latencyMs: 10,
      tokenCount: 23,
      [field]: field === 'sources' ? [{ title: value }] : value,
    })
    expect(bind).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(bind.mock.calls)).not.toContain('PRIVATE')
    expect(bind.mock.calls[0]).toEqual(expect.arrayContaining(['alice', 10, 23]))
  })
})

it('敏感追問或起草只保留可核對的模組事件', async () => {
  const { db, bind } = fixture()
  const event = { module: 'goals', draft_id: 'a'.repeat(32), delivery: 'queued' }
  await logQuery(db, {
    query: 'PRIVATE',
    userId: 'alice',
    response: 'PRIVATE',
    privateContext: true,
    sources: [],
    latencyMs: 5,
    tokenCount: 1,
    pipelineTrace: JSON.stringify({
      strategy: 'agent',
      other: 'PRIVATE',
      drafts: [
        { ...event, token: 'PRIVATE' },
        { ...event, draft_id: 'PRIVATE' },
        { ...event, delivery: 'PRIVATE' },
      ],
    }),
  })
  expect(JSON.stringify(bind.mock.calls)).not.toContain('PRIVATE')
  expect(bind.mock.calls[0]).toContain(
    JSON.stringify({ strategy: 'agent', redacted: true, drafts: [event] })
  )
})
it('避免使用敏感歷史、回應、票證及 no_cache 的回答快取', () => {
  const request = { query: '還有呢' }
  expect(canCacheAnswer(request, { answer: '推薦路線' })).toBe(true)
  expect(canCacheAnswer({ ...request, no_cache: true }, {})).toBe(false)
  expect(canCacheAnswer({ ...request, chat_history: [{ content: '肩膀疼痛' }] }, {})).toBe(false)
  expect(canCacheAnswer(request, { answer: '我現在在台北' })).toBe(false)
  expect(canCacheAnswer(request, { approval_token: 'PRIVATE' })).toBe(false)
})
it('停用本輪工具快取讀寫，普通輪次也不寫入敏感結果', async () => {
  const get = vi.fn(),
    put = vi.fn()
  const kv = { get, put } as unknown as KVNamespace
  const cache = new KVAgentCache(kv, true)
  expect(await cache.get('abc')).toBeNull()
  await cache.set('abc', 'data', 60)
  expect(get).not.toHaveBeenCalled()
  const normal = new KVAgentCache(kv)
  await normal.set('abc', { content: '受傷 PRIVATE' }, 60)
  expect(put).not.toHaveBeenCalled()
  await normal.set('abc', '龍洞', 60)
  expect(put).toHaveBeenCalledTimes(1)
})

describe('私密輪次追蹤只保存可歸因的固定分類', () => {
  const report = async (overrides: Record<string, unknown>) => {
    const { db, bind } = fixture()
    await logQuery(db, {
      userId: 'alice',
      query: 'PRIVATE',
      response: 'PRIVATE',
      privateContext: true,
      sources: [],
      latencyMs: 30,
      tokenCount: 50,
      pipelineTrace: JSON.stringify({
        strategy: 'agent',
        drafts: [],
        routing: { path: 'loop', skills: ['PRIVATE'], tools: ['PRIVATE'] },
        ...overrides,
      }),
    })
    expect(JSON.stringify(bind.mock.calls)).not.toContain('PRIVATE')
    return JSON.parse((bind.mock.calls as unknown[][])[0].at(-1) as string)
  }
  it('技能順序、固定原因、工具結果與耗時可用，個人名稱和回傳內容遮蔽', async () => {
    const data = await report({
      skill_context: {
        estimated_tokens: 140,
        prompt: 'PRIVATE',
        entries: [{ index: 0, mode: 'summary', reason: 'body_limit', body: 'PRIVATE' }],
      },
      turn_traces: [
        {
          turn: 1,
          llmDurationMs: 12,
          model: 'PRIVATE',
          provider: 'PRIVATE',
          usedFallback: false,
          tools: [
            { name: 'PRIVATE', durationMs: 23, outcome: 'error', trace: { payload: 'PRIVATE' } },
            { name: 'draft_goal_change', durationMs: 5, outcome: 'rejected' },
          ],
        },
      ],
      guard: { reason: 'too_short', original_answer_length: 5, replacement: 'PRIVATE' },
    })
    expect(data.skill_context).toEqual({
      estimated_tokens: 140,
      entries: [{ index: 0, mode: 'summary', reason: 'body_limit' }],
    })
    expect(data.routing).toEqual({ path: 'loop' })
    expect(data.turn_traces[0].tools).toEqual([
      { name: 'redacted', durationMs: 23, outcome: 'error' },
      { name: 'draft_goal_change', durationMs: 5, outcome: 'rejected' },
    ])
    expect(data.guard).toEqual({ reason: 'too_short', original_answer_length: 5 })
  })
  it('目標輪次保留內建工具和技能位置，不收動態工具與個人名稱', async () => {
    const data = await report({
      routing: {
        path: 'loop',
        skills: ['PRIVATE', 'goals', 'PRIVATE'],
        tools: ['PRIVATE', 'list_goals', 'draft_goal_change', 'PRIVATE__status', 'list_goals'],
      },
      turn_traces: [
        {
          turn: 1,
          llmDurationMs: 7,
          usedFallback: false,
          tools: [
            { name: 'list_goals', durationMs: 2, outcome: 'success', trace: { goal: 'PRIVATE' } },
            { name: 'PRIVATE', durationMs: 3 },
          ],
        },
      ],
    })
    expect(data.routing).toEqual({
      path: 'loop',
      skills: ['', 'goals', ''],
      tools: ['list_goals', 'draft_goal_change'],
    })
    expect(data.turn_traces[0].tools).toEqual([
      { name: 'list_goals', durationMs: 2, outcome: 'success' },
      { name: 'redacted', durationMs: 3 },
    ])
    const missing = await report({
      routing: { path: 'loop', skills: ['goals'], tools: ['PRIVATE'] },
    })
    expect(missing.routing.tools).toEqual([])
  })
  it('未識別分類與非數值耗時不寫入，不影響其他模組事件', async () => {
    const event = { module: 'goals', draft_id: 'b'.repeat(32), delivery: 'failed' }
    const data = await report({
      drafts: [event],
      skill_context: {
        estimated_tokens: 4,
        entries: [{ index: 0, mode: 'summary', reason: 'PRIVATE' }],
      },
      turn_traces: [{ turn: 1, llmDurationMs: 'PRIVATE', tools: [], usedFallback: false }],
      guard: { reason: 'PRIVATE', original_answer_length: 4 },
    })
    expect(data.drafts).toEqual([event])
    expect(data.skill_context).toBeUndefined()
    expect(data.turn_traces).toBeUndefined()
    expect(data.guard).toBeUndefined()
  })
})

it.each([
  '我目前位置：岩場 PRIVATE',
  '我現在就在 PRIVATE',
  '我正在龍洞 PRIVATE',
  '我正位于龙洞 PRIVATE',
  'I’m currently at PRIVATE',
  'I am now in PRIVATE',
  'my current location is PRIVATE',
  '私は今、PRIVATEにいます',
  '私の現在位置はPRIVATE',
  '현재 위치는 PRIVATE',
  '손가락이 아파요 PRIVATE',
  '부상 후 재활 PRIVATE',
  '불안 장애 PRIVATE',
  '我正在接受物理治療 PRIVATE',
  'I am seeing my physical therapist PRIVATE',
  'recovery_id: PRIVATE',
  'approvalToken: PRIVATE',
  'undoToken: PRIVATE',
])('私人資訊 %s 不進抽取、回答快取或查詢日誌', async (text) => {
  const { db, bind } = fixture()
  const run = vi.fn()
  await extractMemoriesFromQuery(text, 'alice', db, { run } as never, {
    messageId: 'm',
    observedAt: new Date().toISOString(),
  })
  expect(run).not.toHaveBeenCalled()
  expect(canCacheAnswer({ query: text }, {})).toBe(false)
  expect(canCacheAnswer({ query: '推薦岩場' }, { answer: text })).toBe(false)
  await logQuery(db, {
    userId: 'alice',
    query: text,
    response: 'PRIVATE',
    sources: [],
    latencyMs: 3,
    tokenCount: 1,
  })
  expect(bind).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(bind.mock.calls)).not.toContain('PRIVATE')
})
it.each([
  '我喜歡龍洞',
  '我正在找室內岩館',
  'I prefer climbing in Taipei',
  'My preferred region is Tokyo',
  'I am in search of beginner routes',
  '서울에서 볼더링을 좋아해요',
  '私は東京のジムが好きです',
])('一般偏好可保留 %s', (text) => {
  expect(canCacheAnswer({ query: text }, { answer: 'OK' })).toBe(true)
})
