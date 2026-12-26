import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getStepTimeout, TEXT_TO_SQL_STEP_MARGIN_MS } from '../step-timeout'
import { textToSqlStep } from '../steps/text-to-sql'
import type { PipelineConfig, PipelineContext } from '../types'

const ROWS = [
  { id: 'r1', crag_id: 'c1', name: '磨繩子', grade: '5.11b', route_type: 'sport' },
  { id: 'r2', crag_id: 'c1', name: '美人照鏡', grade: '5.11a', route_type: 'trad' },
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
      return { rows: ROWS }
    }
  }
  return { SqlExecutionError, TextToSqlService }
})

vi.mock('../../../agent/tools/route-sources', () => ({
  fetchLatestVideoMap: vi.fn(async () => new Map()),
}))

const GENERATION_TIMEOUT_MS = 1000

function makeCtx(aiRun: (...args: unknown[]) => Promise<unknown>) {
  const generation = vi.fn()
  const cachePut = vi.fn(async () => {})
  const ctx = {
    env: { DB: {}, AI: { run: aiRun }, CACHE: { put: cachePut } },
    request: { query: '龍洞有哪些 5.11 路線' },
    pipelineConfig: {
      lightweight_model: '@cf/test/light',
      generation_timeout_ms: GENERATION_TIMEOUT_MS,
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
    queryType: 'sql',
    sqlTemplate: 'LIST_ROUTES_BY_CRITERIA',
    sqlParams: {},
    startTime: Date.now(),
    cacheKey: 'k',
    cacheTtl: 60,
    currentLfSpan: { generation },
  } as unknown as PipelineContext
  return { ctx, generation, cachePut }
}

describe('text-to-sql 組答案 timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('AI.run 卡住時，在 generation_timeout_ms 內改用格式化結果回答', async () => {
    const hanging = vi.fn(() => new Promise(() => {}))
    const { ctx, generation, cachePut } = makeCtx(hanging)

    const pending = textToSqlStep.execute(ctx)
    await vi.advanceTimersByTimeAsync(GENERATION_TIMEOUT_MS)
    const result = await pending

    expect(hanging).toHaveBeenCalledOnce()
    expect(result.earlyReturn?.answer).toContain('共有 2 條路線')
    expect(result.earlyReturn?.answer).toContain('[磨繩子](/crag/c1/route/r1)')
    expect(result.earlyReturn?.query_route).toBe('sql')
    expect(result.trace.sql_assembly_timeout).toBe(true)
    expect(result.trace.sql_fallback).toBeUndefined()
    // 降級結果不寫入 KV 快取
    expect(cachePut).not.toHaveBeenCalled()
    // Langfuse generation 仍有記錄並標 WARNING
    expect(generation).toHaveBeenCalledOnce()
    expect(generation.mock.calls[0][0]).toMatchObject({
      name: 'text-to-sql',
      level: 'WARNING',
      metadata: { timeout: true, timeout_ms: GENERATION_TIMEOUT_MS },
    })
  })

  it('非 timeout 錯誤維持原行為：回到 RAG', async () => {
    const failing = vi.fn(async () => {
      throw new Error('boom')
    })
    const { ctx } = makeCtx(failing)

    const result = await textToSqlStep.execute(ctx)

    expect(result.earlyReturn).toBeUndefined()
    expect(result.queryType).toBe('complex')
    expect(result.trace.sql_fallback_reason).toBe('unknown_error')
    expect(result.trace.sql_assembly_timeout).toBeUndefined()
  })

  it('AI.run 正常回應時使用 LLM 答案並快取', async () => {
    const ok = vi.fn(async () => ({ response: 'LLM 組好的答案' }))
    const { ctx, cachePut } = makeCtx(ok)

    const result = await textToSqlStep.execute(ctx)

    expect(result.earlyReturn?.answer).toBe('LLM 組好的答案')
    expect(result.trace.sql_assembly_timeout).toBeUndefined()
    expect(cachePut).toHaveBeenCalledOnce()
  })
})

describe('getStepTimeout', () => {
  it('text-to-sql 有正值上限，且大於組答案的 timeout', () => {
    const config = { generation_timeout_ms: 18000 } as PipelineConfig
    const ms = getStepTimeout('text-to-sql', config)
    expect(ms).toBeGreaterThan(0)
    expect(ms).toBe(18000 + TEXT_TO_SQL_STEP_MARGIN_MS)
  })
})
