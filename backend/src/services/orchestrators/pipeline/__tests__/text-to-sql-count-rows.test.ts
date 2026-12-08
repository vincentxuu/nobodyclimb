import { describe, expect, it, vi } from 'vitest'
import { textToSqlStep } from '../steps/text-to-sql'
import type { PipelineContext } from '../types'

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

vi.mock('../../../agent/tools/route-sources', () => ({
  fetchLatestVideoMap: vi.fn(async () => new Map()),
}))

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
    await textToSqlStep.execute(makeCtx('龍洞有多少條路線？', 'COUNT_ROUTES_AT_CRAG', aiRun))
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
