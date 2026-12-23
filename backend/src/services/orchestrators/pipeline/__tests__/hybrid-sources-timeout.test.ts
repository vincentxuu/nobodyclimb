import { describe, expect, it, vi } from 'vitest'
import { findPreviousTurnSources } from '../../../core/conversation-context'
import { applyGenerationTimeoutFallback, GENERATION_TIMEOUT_ANSWER } from '../generation-fallback'
import { llmGenerationStep } from '../steps/llm-generation'
import { buildHybridContextHeader, textToSqlStep } from '../steps/text-to-sql'
import type { PipelineContext } from '../types'
import { buildHybridCandidateSources } from '../utils'

// 2026-12-10 production（v2026.12.1）：
// 1. 「龍洞有哪些適合新手的路線？」走 hybrid，llm-generation 18 秒逾時，使用者只看到「AI 回答生成超時」
// 2. 下一輪「這些路線中哪一條最短？」followup.matched_log=false：hybrid／sql 路徑 log 的 sources 都是 []

const CANDIDATES = [
  {
    id: 'LD-1',
    crag_id: 'longdong',
    name: '演奏台五',
    grade: '5.3',
    route_type: 'trad',
    crag_name: '龍洞',
  },
  {
    id: 'LD-2',
    crag_id: 'longdong',
    name: '小小洞洞',
    grade: '5.4',
    route_type: 'trad',
    crag_name: '龍洞',
  },
  {
    id: 'LD-3',
    crag_id: 'longdong',
    name: '幼龍',
    grade: '5.4',
    route_type: 'boulder',
    crag_name: '龍洞',
  },
]

const SQL_ROWS = [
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
      return { rows: SQL_ROWS }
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

function sqlStepCtx(queryType: 'sql' | 'hybrid') {
  const logQuery = vi.fn(async (..._args: unknown[]) => 'q1')
  const ctx = {
    env: {
      DB: {},
      AI: { run: vi.fn(async () => ({ response: '磨繩子與美人照鏡都符合。' })) },
      CACHE: { put: vi.fn(async () => {}) },
    },
    request: { query: '龍洞有哪些適合新手的路線？' },
    pipelineConfig: {
      lightweight_model: '@cf/test/light',
      generation_timeout_ms: 1000,
      list_response_limit: 10,
    },
    gatewayOptions: {},
    trace: {},
    tokenBreakdown: {},
    prompts: {},
    queryService: { logQuery, extractLocationFilter: vi.fn(() => null) },
    queryType,
    sqlTemplate: 'LIST_ROUTES_BY_CRITERIA',
    sqlParams: { crag_name: '龍洞' },
    startTime: Date.now(),
    cacheKey: 'k',
    cacheTtl: 60,
  } as unknown as PipelineContext
  return { ctx, logQuery }
}

describe('text-to-sql：sources 寫進 ai_query_logs', () => {
  it('SQL 路徑 log 的 sources 與回應相同（不再是 []）', async () => {
    const { ctx, logQuery } = sqlStepCtx('sql')
    const result = await textToSqlStep.execute(ctx)

    const logged = (logQuery.mock.calls[0][0] as { sources: Array<{ id: string }> }).sources
    expect(logged.map((s) => s.id)).toEqual(['r1', 'r2'])
    expect(result.earlyReturn?.sources.map((s) => s.id)).toEqual(['r1', 'r2'])
  })

  it('hybrid 候選集 context 開頭要求挑選，不逐條列出全部候選', async () => {
    const { ctx } = sqlStepCtx('hybrid')
    const result = await textToSqlStep.execute(ctx)

    expect(result.sqlCandidates).toHaveLength(3)
    expect(result.sqlContext?.startsWith(buildHybridContextHeader(3))).toBe(true)
    expect(result.sqlContext).toContain('不可據此推斷最高難度')
    expect(result.sqlContext).toContain('路線名稱：演奏台五')
  })
})

describe('buildHybridCandidateSources', () => {
  it('候選轉成帶路線連結的 route sources', () => {
    const sources = buildHybridCandidateSources(CANDIDATES)
    expect(sources[0]).toMatchObject({
      id: 'LD-1',
      type: 'route',
      title: '演奏台五',
      url: '/crag/longdong/route/LD-1',
    })
    expect(sources).toHaveLength(3)
  })
})

function generationCtx(answer: string) {
  const ctx = {
    env: { AI: { run: vi.fn(async () => ({ response: answer })) } },
    request: { query: '龍洞有哪些適合新手的路線？' },
    pipelineConfig: {
      llm_model: '@cf/test/llm',
      max_tokens_generation: 800,
      chat_history_depth: 6,
      assistant_history_truncate: 500,
    },
    prompts: { QUERY_TEMPLATE: '{context}\n{query}', SYSTEM_PROMPT: 'sys' },
    gatewayOptions: {},
    tokenBreakdown: {},
    trace: {},
    queryService: {
      injectRouteLinks: (text: string, sources: Array<{ title: string; url?: string }>) =>
        sources.reduce((t, s) => (s.url ? t.replace(s.title, `[${s.title}](${s.url})`) : t), text),
    },
    recentHistory: [],
    queryType: 'hybrid',
    sqlCandidates: CANDIDATES,
    sqlContext: '候選',
    startTime: Date.now(),
  } as unknown as PipelineContext
  return ctx
}

describe('llm-generation：hybrid 回答的 sources', () => {
  it('回答有提到的候選路線成為 sources，沒提到的不放', async () => {
    const ctx = generationCtx('新手可以先爬演奏台五，再試幼龍。')
    const result = await llmGenerationStep.execute(ctx)

    expect(result.sources?.map((s) => s.id)).toEqual(['LD-1', 'LD-3'])
    expect(result.answer).toContain('[演奏台五](/crag/longdong/route/LD-1)')
  })
})

describe('applyGenerationTimeoutFallback', () => {
  it('hybrid 有候選集時列出候選路線與 sources，而不是生成超時', () => {
    const ctx = {
      queryType: 'hybrid',
      sqlCandidates: CANDIDATES,
      pipelineConfig: { list_response_limit: 2 },
      trace: {},
    } as unknown as PipelineContext
    applyGenerationTimeoutFallback(ctx)

    expect(ctx.answer).not.toBe(GENERATION_TIMEOUT_ANSWER)
    expect(ctx.answer).toContain('[演奏台五](/crag/longdong/route/LD-1)（5.3，傳攀，龍洞）')
    expect(ctx.answer).toContain('小小洞洞')
    expect(ctx.answer).not.toContain('幼龍')
    expect(ctx.sources?.map((s) => s.id)).toEqual(['LD-1', 'LD-2'])
    expect(ctx.trace.generation_fallback).toBe('hybrid_candidates')
  })

  it('其他路徑維持生成超時訊息', () => {
    const ctx = { queryType: 'complex', trace: {} } as unknown as PipelineContext
    applyGenerationTimeoutFallback(ctx)
    expect(ctx.answer).toBe(GENERATION_TIMEOUT_ANSWER)
    expect(ctx.sources).toBeUndefined()
  })
})

describe('追問：上一輪 hybrid 回答找得回來源', () => {
  it('hybrid 回答 log 的 sources 可被 findPreviousTurnSources 對到', async () => {
    const ctx = generationCtx('新手可以先爬演奏台五，再試幼龍，兩條都在龍洞。')
    const result = await llmGenerationStep.execute(ctx)
    // engine 的 postPipelineProcessing 以 ctx.answer / ctx.sources 寫入 ai_query_logs
    const loggedRow = {
      response: result.answer ?? '',
      sources: JSON.stringify(result.sources ?? []),
    }
    const all = vi.fn(async () => ({ results: [loggedRow] }))
    const db = { prepare: () => ({ bind: () => ({ all }) }) } as unknown as D1Database

    const previous = await findPreviousTurnSources(db, 'u1', [
      { role: 'user', content: '龍洞有哪些適合新手的路線？' },
      { role: 'assistant', content: result.answer ?? '' },
    ])
    expect(previous.map((s) => s.id)).toEqual(['LD-1', 'LD-3'])
  })
})

describe('指定難度時只公開通過核對的候選', () => {
  it('模型混入虛構 ID 或重複 ID 時只保留有效路線與級數', async () => {
    const ctx = generationCtx('["fake","LD-3","LD-3"]')
    ctx.sqlParams = { grade: '5.4' }
    ctx.sqlCandidates = CANDIDATES.slice(1)
    const result = await llmGenerationStep.execute(ctx)
    expect(result.sources?.map((s) => s.id)).toEqual(['LD-3'])
    expect(result.answer).toContain('幼龍')
    expect(result.answer).toContain('5.4')
    expect(result.answer).not.toContain('fake')
  })

  it('串流不洩漏模型的錯誤否定，改用候選資料', async () => {
    const ctx = generationCtx('')
    ctx.sqlParams = { grade: '5.4' }
    ctx.sqlCandidates = CANDIDATES.slice(1)
    ctx.streamingMode = true
    const tokens: string[] = []
    ctx.onToken = async (token) => {
      tokens.push(token)
    }
    ctx.queryService.streamLLMGeneration = async (_model, _messages, _max, _opts, emit) => {
      const bad = '沒有 5.4，建議改爬 5.3'
      await emit(bad)
      return bad
    }
    const result = await llmGenerationStep.execute(ctx)
    expect(tokens.join('')).toBe(result.answer)
    expect(result.answer).toContain('幼龍')
    expect(result.answer).not.toContain('5.3')
    expect(result.trace.selection_fallback).toBe(true)
  })
})

describe('未命名候選的回答與來源使用同一個顯示名稱', () => {
  const rows = ['', '未命名', '  '].map((name, i) => ({
    id: 'KT-SW-0' + (19 + i),
    name,
    crag_id: 'kenting',
    grade: '5.12c',
  }))
  it('模型選中多條未命名路線時仍可各自連回正確路線', async () => {
    const ctx = generationCtx(JSON.stringify(rows.map((row) => row.id)))
    ctx.sqlParams = { grade: '5.12c' }
    ctx.sqlCandidates = rows
    const result = await llmGenerationStep.execute(ctx)
    expect(result.sources).toHaveLength(rows.length)
    for (const { id } of rows) {
      expect(result.sources).toContainEqual(
        expect.objectContaining({ id, title: `未命名（${id}）` })
      )
      expect(result.answer).toContain(`[未命名（${id}）](/crag/kenting/route/${id})`)
    }
  })
  it('生成逾時仍保留未命名路線的名稱和連結', () => {
    const ctx = generationCtx('')
    ctx.sqlCandidates = rows
    applyGenerationTimeoutFallback(ctx)
    for (const { id } of rows) {
      expect(ctx.answer).toContain(`[未命名（${id}）](/crag/kenting/route/${id})`)
    }
  })
})
