import { describe, expect, it, vi } from 'vitest'
import { textToSqlNode } from '../../ai-graph/nodes/text-to-sql'
import type { GraphState } from '../../ai-graph/state'
import { textToSqlStep } from '../steps/text-to-sql'
import type { PipelineContext } from '../types'
import { buildHybridCandidateSources, prepareSqlAnswer } from '../utils'

// GT-008 / GT-036：計數、排名模板的 SQL 結果沒有路線欄位，組答案 prompt 不可只剩「。」
let ROWS: Record<string, unknown>[] = []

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

function makeCtx(query: string, template: string, aiRun: (...args: unknown[]) => Promise<unknown>) {
  return {
    env: { DB: {}, AI: { run: aiRun }, CACHE: { put: vi.fn(async () => {}) } },
    request: { query },
    pipelineConfig: {
      lightweight_model: '@cf/test/light',
      generation_timeout_ms: 1000,
      list_response_limit: 10,
    },
    gatewayOptions: {},
    trace: {},
    tokenBreakdown: {},
    prompts: {},
    queryService: {
      logQuery: vi.fn(async () => 'q1'),
      extractLocationFilter: vi.fn(() => ({ cragIds: ['longdong'] })),
    },
    queryType: 'sql',
    sqlTemplate: template,
    sqlParams: { crag_name: '龍洞' },
    startTime: Date.now(),
    cacheKey: 'k',
    cacheTtl: 60,
  } as unknown as PipelineContext
}

function promptData(aiRun: ReturnType<typeof vi.fn>): string {
  const input = aiRun.mock.calls[0][1] as { messages: Array<{ content: string }> }
  const content = input.messages[0].content
  return content.slice(content.indexOf('<data>'), content.indexOf('</data>'))
}

describe('text-to-sql 計數 / 排名結果帶進組答案 prompt', () => {
  it('GT-008：COUNT_ROUTES_AT_CRAG 的 616 出現在 <data>', async () => {
    ROWS = [{ crag_name: '龍洞', count: 616 }]
    const aiRun = vi.fn(async () => ({ response: '龍洞共有 616 條路線。' }))
    const result = await textToSqlStep.execute(
      makeCtx('龍洞有多少條路線？', 'COUNT_ROUTES_AT_CRAG', aiRun)
    )
    expect(result.earlyReturn?.sources).toEqual([])
    const data = promptData(aiRun)
    expect(data).toContain('616')
    expect(data).toContain('龍洞')
  })

  it('GT-036：RANK_CRAGS_BY_ROUTES 每個岩場的 route_count 都出現在 <data>', async () => {
    ROWS = [
      { name: '龍洞', region: '新北', route_count: 243 },
      { name: '墾丁', region: '屏東', route_count: 73 },
      { name: '壽山', region: '高雄', route_count: 52 },
    ]
    const aiRun = vi.fn(async () => ({ response: 'ok' }))
    await textToSqlStep.execute(
      makeCtx('各岩場 5.11 以上的路線數量統計', 'RANK_CRAGS_BY_ROUTES', aiRun)
    )
    const data = promptData(aiRun)
    expect(data).toContain('龍洞，地區：新北，路線數量：243')
    expect(data).toContain('墾丁，地區：屏東，路線數量：73')
    expect(data).toContain('壽山，地區：高雄，路線數量：52')
  })

  it('組答案 LLM 回空字串時，程式化回答用真實計數', async () => {
    ROWS = [{ crag_name: '龍洞', count: 616 }]
    const aiRun = vi.fn(async () => ({ response: '' }))
    const result = await textToSqlStep.execute(
      makeCtx('龍洞有多少條路線？', 'COUNT_ROUTES_AT_CRAG', aiRun)
    )
    expect(result.earlyReturn?.answer).toBe('龍洞共有 616 條路線。')
  })
})

describe('SQL 與 Hybrid 的實體來源', () => {
  const route = { id: 'LD-1', crag_id: 'longdong', name: '風平浪靜', grade: '5.10a' }
  const video = 'https://youtube.com/watch?v=clip'
  const url = '/crag/longdong/route/LD-1'

  it.each([
    'pipeline',
    'graph',
  ])('%s 正文、記錄與快取共用路線連結，追問維持純文字', async (path) => {
    ROWS = [route, route]
    const response = '可以試試風平浪靜。\n---SUGGESTIONS---\n1. 風平浪靜多長？'
    const ctx = makeCtx('龍洞有哪些路線？', 'LIST_ROUTES_BY_CRITERIA', async () => ({ response }))
    const result =
      path === 'pipeline'
        ? await textToSqlStep.execute(ctx)
        : await textToSqlNode({
            ...ctx,
            llmProvider: { chat: async () => ({ content: response }) },
          } as unknown as GraphState)
    const expected = {
      answer: `可以試試[風平浪靜](${url})。`,
      sources: [expect.objectContaining({ id: route.id, url, type: 'route' })],
      suggested_questions: ['風平浪靜多長？'],
    }
    expect(result.earlyReturn).toMatchObject(expected)
    expect(ctx.queryService.logQuery).toHaveBeenCalledWith(
      expect.objectContaining({ response: expected.answer, sources: expected.sources })
    )
    expect(ctx.env.CACHE.put).toHaveBeenCalledWith(
      'k',
      JSON.stringify(result.earlyReturn),
      expect.anything()
    )
  })

  it('graph 沒有 LLM 時仍補上路線連結', async () => {
    ROWS = [route]
    const ctx = makeCtx('龍洞有哪些路線？', 'LIST_ROUTES_BY_CRITERIA', vi.fn())
    const result = await textToSqlNode(ctx as unknown as GraphState)
    expect(result.earlyReturn?.answer).toContain(`[風平浪靜](${url})`)
  })

  it('統計列、資料不完整的來源不產生路線卡片', () => {
    const rows = [
      { grade: '5.10a', count: 5 },
      { route_type: 'sport', count: 1 },
      { id: '', crag_id: 'x' },
      { name: '無名' },
    ]
    expect(prepareSqlAnswer('共六條。', 'GRADE_DISTRIBUTION', rows).sources).toEqual([])
  })

  it('岩場與影片列保留正確的實體及網址', () => {
    expect(
      prepareSqlAnswer('龍洞', 'RANK_CRAGS_BY_ROUTES', [
        { id: 'longdong', name: '龍洞', route_count: 616 },
      ]).sources
    ).toMatchObject([{ type: 'crag', url: '/crag/longdong', title: '龍洞' }])
    expect(
      prepareSqlAnswer('攀登影片', 'LIST_VIDEOS_FOR_ROUTE', [
        { id: 'v1', title: '攀登影片', youtube_id: 'clip' },
      ]).sources
    ).toMatchObject([{ type: 'video', url: video, title: '攀登影片' }])
  })

  it('Hybrid 來源保留已知影片，SQL 同一條路線只補一次', () => {
    const row = { ...route, latestVideoUrl: video }
    expect(buildHybridCandidateSources([row])[0]).toMatchObject({ url, latestVideoUrl: video })
    expect(prepareSqlAnswer('風平浪靜', 'ROUTES_WITH_VIDEOS', [row, row]).answer).toBe(
      `[風平浪靜](${url}) [觀看影片](${video})`
    )
  })
})
