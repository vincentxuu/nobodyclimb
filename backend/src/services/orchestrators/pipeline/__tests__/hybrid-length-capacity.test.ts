import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_FALLBACK_MODEL } from '../../../core/model-fallback'
import { isTransientAIError } from '../../../core/transient-retry'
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

const DEEPSEEK = '@cf/deepseek-ai/deepseek-v4.1-flash-1017'
const USAGE = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }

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

  it('重試仍 3040 → 備援模型回答；inputs 依備援模型家族、第三個參數不帶 rejectIfBusy', async () => {
    vi.useFakeTimers()
    const run = vi.fn(async (model: string, _inputs: Record<string, unknown>, _o?: unknown) => {
      if (model === DEEPSEEK) throw capacityError()
      return { response: '新手可以先爬演奏台五。', usage: USAGE }
    })
    const ctx = generationCtx(run)
    ctx.effectiveLlmModel = DEEPSEEK
    const pending = llmGenerationStep.execute(ctx)
    await vi.runAllTimersAsync()
    const result = await pending
    expect(run.mock.calls.map((c) => c[0])).toEqual([DEEPSEEK, DEEPSEEK, DEFAULT_FALLBACK_MODEL])
    // 主模型：rejectIfBusy 在第三個參數，inputs 帶 deepseek 的 thinking 關閉參數
    expect(run.mock.calls[0][2]).toEqual({ rejectIfBusy: true })
    expect(run.mock.calls[0][1]).not.toHaveProperty('rejectIfBusy')
    expect(run.mock.calls[0][1]).toHaveProperty('chat_template_kwargs')
    // 備援 llama：不帶 deepseek 專用參數
    expect(run.mock.calls[2][1]).not.toHaveProperty('chat_template_kwargs')
    expect(run.mock.calls[2][2]).toEqual({})
    expect(result.answer).toContain('演奏台五')
    expect(result.trace.generation_model).toEqual({
      model_used: DEFAULT_FALLBACK_MODEL,
      fallback_used: true,
      retried: true,
      primary_error: '3040',
    })
    expect(result.generationModelUsed).toBe(DEFAULT_FALLBACK_MODEL)
    expect(result.tokenBreakdown.main_generation?.model).toBe(DEFAULT_FALLBACK_MODEL)
  })

  it('備援模型也失敗：錯誤仍是暫時性，engine 照舊降級為候選路線', async () => {
    vi.useFakeTimers()
    const run = vi.fn().mockRejectedValue(capacityError())
    const ctx = generationCtx(run)
    const pending = llmGenerationStep.execute(ctx).catch((e) => e)
    await vi.runAllTimersAsync()
    const err = await pending
    expect(run).toHaveBeenCalledTimes(3)
    expect(isTransientAIError(err)).toBe(true)
    expect(ctx.trace.generation_model).toMatchObject({ fallback_used: true, primary_error: '3040' })
    expect(applyGenerationUnavailableFallback(ctx)).toBe(true)
    expect(ctx.answer).toContain('演奏台五')
  })

  it('fallback_model 關閉時只重試主模型', async () => {
    vi.useFakeTimers()
    const run = vi.fn().mockRejectedValue(capacityError())
    const ctx = generationCtx(run)
    ctx.pipelineConfig.fallback_model = 'none'
    const pending = llmGenerationStep.execute(ctx).catch((e) => e)
    await vi.runAllTimersAsync()
    await pending
    expect(run).toHaveBeenCalledTimes(2)
    expect(ctx.trace.generation_model).toMatchObject({ fallback_skipped: 'disabled' })
  })

  it('非暫時性錯誤不切備援', async () => {
    const run = vi.fn().mockRejectedValue(new Error('AiError: 5006: Invalid input'))
    await expect(llmGenerationStep.execute(generationCtx(run))).rejects.toThrow('5006')
    expect(run).toHaveBeenCalledOnce()
  })

  it('串流：主模型開始前就 3040 → 備援模型串流', async () => {
    vi.useFakeTimers()
    const ctx = generationCtx(vi.fn())
    const stream = vi.fn(
      async (
        model: string,
        _msgs: unknown,
        _t: unknown,
        _g: unknown,
        onToken: (t: string) => Promise<void>
      ) => {
        if (model === '@cf/test/llm') throw capacityError()
        await onToken('新手')
        return '新手可以先爬演奏台五。'
      }
    )
    Object.assign(ctx, {
      streamingMode: true,
      onToken: vi.fn(async () => {}),
      queryService: { ...ctx.queryService, streamLLMGeneration: stream },
    })
    const pending = llmGenerationStep.execute(ctx)
    await vi.runAllTimersAsync()
    const result = await pending
    expect(stream.mock.calls.map((c) => c[0])).toEqual([
      '@cf/test/llm',
      '@cf/test/llm',
      DEFAULT_FALLBACK_MODEL,
    ])
    expect(stream.mock.calls[0][3]).toEqual({ rejectIfBusy: true })
    expect(stream.mock.calls[2][3]).toEqual({})
    expect(result.trace.generation_model).toMatchObject({ fallback_used: true })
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

  it('重試仍失敗、備援模型也失敗才改用格式化結果，不退回 RAG', async () => {
    vi.useFakeTimers()
    const run = vi.fn().mockRejectedValue(capacityError())
    const pending = textToSqlStep.execute(sqlCtx('sql', run))
    await vi.runAllTimersAsync()
    const result = await pending
    expect(run.mock.calls.map((c) => c[0])).toEqual([
      '@cf/test/light',
      '@cf/test/light',
      DEFAULT_FALLBACK_MODEL,
    ])
    expect(result.earlyReturn?.answer).toContain('磨繩子')
    expect(result.trace.sql_assembly_unavailable).toBe(true)
    expect(result.trace.sql_assembly_model).toMatchObject({
      fallback_used: true,
      primary_error: '3040',
    })
    expect(result.trace.sql_fallback).toBeUndefined()
  })

  it('重試仍 3040 → 備援模型組答案，log 與 token 記實際模型', async () => {
    vi.useFakeTimers()
    const run = vi.fn(async (model: string) => {
      if (model === '@cf/test/light') throw capacityError()
      return { response: '備援模型組好的答案' }
    })
    const ctx = sqlCtx('sql', run)
    const pending = textToSqlStep.execute(ctx)
    await vi.runAllTimersAsync()
    const result = await pending
    expect(run.mock.calls[0][2]).toEqual({ rejectIfBusy: true })
    expect(run.mock.calls[2][0]).toBe(DEFAULT_FALLBACK_MODEL)
    expect(run.mock.calls[2][2]).toEqual({})
    expect(result.earlyReturn?.answer).toBe('備援模型組好的答案')
    expect(result.trace.sql_assembly_model).toMatchObject({
      model_used: DEFAULT_FALLBACK_MODEL,
      fallback_used: true,
    })
    expect(result.tokenBreakdown.text_to_sql?.model).toBe(DEFAULT_FALLBACK_MODEL)
    const logged = (ctx.queryService.logQuery as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(logged.modelUsed).toBe(DEFAULT_FALLBACK_MODEL)
  })

  it('fallback_model 關閉時維持原本：重試一次後改用格式化結果', async () => {
    vi.useFakeTimers()
    const run = vi.fn().mockRejectedValue(capacityError())
    const ctx = sqlCtx('sql', run)
    ctx.pipelineConfig.fallback_model = ''
    const pending = textToSqlStep.execute(ctx)
    await vi.runAllTimersAsync()
    const result = await pending
    expect(run).toHaveBeenCalledTimes(2)
    expect(result.earlyReturn?.answer).toContain('磨繩子')
    expect(result.trace.sql_assembly_model).toMatchObject({ fallback_skipped: 'disabled' })
  })
})
