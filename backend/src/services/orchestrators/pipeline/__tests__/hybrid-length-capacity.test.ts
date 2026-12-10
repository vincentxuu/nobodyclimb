import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyGenerationUnavailableFallback,
  GENERATION_TIMEOUT_ANSWER,
} from '../generation-fallback'
import { llmGenerationStep } from '../steps/llm-generation'
import { textToSqlStep } from '../steps/text-to-sql'
import type { PipelineContext } from '../types'

// v2026.12.2 production smoke：
// 1. hybrid context 的長度變成「7mm」（資料已有 m，程式又補一次）
// 2. 生成遇到 Workers AI 3040 容量不足，使用者只拿到「AI 服務暫時發生問題」

const CANDIDATES = [
  {
    id: 'LD-1',
    crag_id: 'longdong',
    name: '演奏台五',
    grade: '5.3',
    route_type: 'trad',
    crag_name: '龍洞',
    height: '7m',
  },
  {
    id: 'LD-2',
    crag_id: 'longdong',
    name: '小小洞洞',
    grade: '5.4',
    route_type: 'trad',
    crag_name: '龍洞',
    height: '12m',
  },
]

vi.mock('../../../domain/text-to-sql', () => {
  class SqlExecutionError extends Error {}
  class TextToSqlService {
    static isPersonalTemplate() {
      return false
    }
    static isSupported() {
      return true
    }
    static requiresRouteValidation() {
      return false
    }
    async execute() {
      return { rows: [{ id: 'r1', crag_id: 'c1', name: '磨繩子', grade: '5.11b' }] }
    }
    async queryCandidates() {
      return CANDIDATES
    }
  }
  return { SqlExecutionError, TextToSqlService }
})

vi.mock('../../../agent/tools/route-sources', () => ({
  fetchLatestVideoMap: vi.fn(async () => new Map()),
}))

const capacityError = () =>
  new Error('AiError: 3040: Capacity temporarily exceeded, please try again.')

function sqlCtx(
  queryType: 'sql' | 'hybrid',
  run: (...args: unknown[]) => Promise<unknown>,
  generationTimeoutMs = 20000
) {
  return {
    env: { DB: {}, AI: { run }, CACHE: { put: vi.fn(async () => {}) } },
    request: { query: '龍洞有哪些適合新手的路線？' },
    pipelineConfig: {
      lightweight_model: '@cf/test/light',
      generation_timeout_ms: generationTimeoutMs,
      list_response_limit: 10,
    },
    gatewayOptions: {},
    trace: {},
    tokenBreakdown: {},
    prompts: {},
    queryService: {
      logQuery: vi.fn(async () => 'q1'),
      extractLocationFilter: vi.fn(() => null),
    },
    queryType,
    sqlTemplate: 'LIST_ROUTES_BY_CRITERIA',
    sqlParams: { crag_name: '龍洞' },
    startTime: Date.now(),
    cacheKey: 'k',
    cacheTtl: 60,
  } as unknown as PipelineContext
}

function generationCtx(run: (...args: unknown[]) => Promise<unknown>, generationTimeoutMs = 20000) {
  return {
    env: { AI: { run } },
    request: { query: '龍洞有哪些適合新手的路線？' },
    pipelineConfig: {
      llm_model: '@cf/test/llm',
      max_tokens_generation: 1200,
      generation_timeout_ms: generationTimeoutMs,
      chat_history_depth: 6,
      assistant_history_truncate: 500,
      list_response_limit: 10,
    },
    prompts: { QUERY_TEMPLATE: '{context}\n{query}', SYSTEM_PROMPT: 'sys' },
    gatewayOptions: {},
    tokenBreakdown: {},
    trace: {},
    queryService: {
      injectRouteLinks: (text: string) => text,
    },
    recentHistory: [],
    queryType: 'hybrid',
    sqlCandidates: CANDIDATES,
    sqlContext: '候選',
    startTime: Date.now(),
  } as unknown as PipelineContext
}

afterEach(() => {
  vi.useRealTimers()
})

describe('hybrid context 的路線長度', () => {
  it('資料已帶「m」時只出現一次單位', async () => {
    const result = await textToSqlStep.execute(sqlCtx('hybrid', vi.fn()))
    expect(result.sqlContext).toContain('路線長度：7m')
    expect(result.sqlContext).toContain('路線長度：12m')
    expect(result.sqlContext).not.toContain('mm')
    const traced = (result.trace.text_to_sql as { candidates: Array<{ height: unknown }> })
      .candidates
    expect(traced.map((c) => c.height)).toEqual(['7m', '12m'])
  })
})

describe('llm-generation：Workers AI 暫時性錯誤', () => {
  it('3040 後時間還夠就重試一次並成功', async () => {
    vi.useFakeTimers()
    const run = vi
      .fn()
      .mockRejectedValueOnce(capacityError())
      .mockResolvedValueOnce({ response: '新手可以先爬演奏台五。' })
    const pending = llmGenerationStep.execute(generationCtx(run))
    await vi.runAllTimersAsync()
    const result = await pending
    expect(run).toHaveBeenCalledTimes(2)
    expect(result.answer).toContain('演奏台五')
    expect(result.trace.generation_retry).toMatchObject({ reason: expect.stringContaining('3040') })
  })

  it('時間預算不夠時不重試，錯誤交給 engine 降級', async () => {
    const run = vi.fn().mockRejectedValue(capacityError())
    await expect(llmGenerationStep.execute(generationCtx(run, 3000))).rejects.toThrow('3040')
    expect(run).toHaveBeenCalledOnce()
  })

  it('串流已送出 token 後失敗不重試', async () => {
    const ctx = generationCtx(vi.fn())
    const stream = vi.fn(
      async (
        _m: unknown,
        _msgs: unknown,
        _t: unknown,
        _g: unknown,
        onToken: (t: string) => Promise<void>
      ) => {
        await onToken('新手')
        throw capacityError()
      }
    )
    Object.assign(ctx, {
      streamingMode: true,
      onToken: vi.fn(async () => {}),
      queryService: { ...ctx.queryService, streamLLMGeneration: stream },
    })
    await expect(llmGenerationStep.execute(ctx)).rejects.toThrow('3040')
    expect(stream).toHaveBeenCalledOnce()
  })
})

describe('applyGenerationUnavailableFallback', () => {
  it('hybrid 有候選集時列出候選路線', () => {
    const ctx = generationCtx(vi.fn())
    expect(applyGenerationUnavailableFallback(ctx)).toBe(true)
    expect(ctx.answer).toContain('AI 服務目前較忙碌')
    expect(ctx.answer).toContain('演奏台五')
    expect(ctx.answer).not.toBe(GENERATION_TIMEOUT_ANSWER)
    expect(ctx.sources?.map((s) => s.id)).toEqual(['LD-1', 'LD-2'])
    expect(ctx.trace.generation_fallback).toBe('hybrid_candidates')
    expect(ctx.trace.generation_fallback_reason).toBe('unavailable')
  })

  it('其他路徑回傳 false，不動 answer（engine 給友善錯誤）', () => {
    const ctx = { queryType: 'complex', trace: {} } as unknown as PipelineContext
    expect(applyGenerationUnavailableFallback(ctx)).toBe(false)
    expect(ctx.answer).toBeUndefined()
  })
})

describe('text-to-sql 組答案：Workers AI 暫時性錯誤', () => {
  it('3040 後重試一次成功，用 LLM 答案', async () => {
    vi.useFakeTimers()
    const run = vi
      .fn()
      .mockRejectedValueOnce(capacityError())
      .mockResolvedValueOnce({ response: 'LLM 組好的答案' })
    const pending = textToSqlStep.execute(sqlCtx('sql', run))
    await vi.runAllTimersAsync()
    const result = await pending
    expect(run).toHaveBeenCalledTimes(2)
    expect(result.earlyReturn?.answer).toBe('LLM 組好的答案')
    expect(result.trace.sql_assembly_retry).toBe(true)
  })

  it('重試後仍失敗改用格式化結果，不退回 RAG', async () => {
    vi.useFakeTimers()
    const run = vi.fn().mockRejectedValue(capacityError())
    const pending = textToSqlStep.execute(sqlCtx('sql', run))
    await vi.runAllTimersAsync()
    const result = await pending
    expect(run).toHaveBeenCalledTimes(2)
    expect(result.earlyReturn?.answer).toContain('磨繩子')
    expect(result.trace.sql_assembly_unavailable).toBe(true)
    expect(result.trace.sql_fallback).toBeUndefined()
  })
})
