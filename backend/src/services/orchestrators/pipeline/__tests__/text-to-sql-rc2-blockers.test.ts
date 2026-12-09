import { describe, expect, it, vi } from 'vitest'
import type { AIDocument, Env } from '../../../../types'
import { popularityRerank } from '../../../tools/popularity-rerank'
import { textToSqlStep } from '../steps/text-to-sql'
import type { PipelineContext } from '../types'

// rc2 阻擋項在 pipeline 組答案 / 組 context 這一層的行為
let RESULT: { rows: Record<string, unknown>[]; total?: number; sort?: 'asc' | 'desc' } = {
  rows: [],
}
const executeCalls: Array<{ template: string; params: Record<string, unknown> }> = []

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
    async execute(template: string, params: Record<string, unknown>) {
      executeCalls.push({ template, params })
      return { ...RESULT, template }
    }
  }
  return { SqlExecutionError, TextToSqlService }
})

vi.mock('../../../agent/tools/route-sources', () => ({
  fetchLatestVideoMap: vi.fn(async () => new Map()),
}))

function makeCtx(
  query: string,
  template: string,
  aiRun: (...args: unknown[]) => Promise<unknown>,
  sqlParams: Record<string, unknown> = { crag_name: '龍洞' }
) {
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
      extractLocationFilter: vi.fn(() => ({ cragIds: ['kenting'] })),
    },
    queryType: 'sql',
    sqlTemplate: template,
    sqlParams,
    startTime: Date.now(),
    cacheKey: 'k',
    cacheTtl: 60,
  } as unknown as PipelineContext
}

function promptData(aiRun: ReturnType<typeof vi.fn>): string {
  const input = aiRun.mock.calls[0][1] as { messages: Array<{ content: string }> }
  const content = input.messages[0].content
  return content.slice(content.lastIndexOf('<data>'), content.lastIndexOf('</data>'))
}

const tenRows = Array.from({ length: 10 }, (_, i) => ({
  id: `KT-${i}`,
  crag_id: 'kenting',
  name: `路線${i}`,
  grade: '5.11a',
  route_type: 'sport',
  description: 'desc',
}))

describe('GT-019：組答案資料帶真實總數', () => {
  it('<data> 第一行是「共 58 條，以下只列出前 10 條」', async () => {
    RESULT = { rows: tenRows, total: 58, sort: 'asc' }
    const aiRun = vi.fn(async () => ({ response: 'ok' }))
    await textToSqlStep.execute(
      makeCtx('墾丁 5.11 到 5.12 的路線有哪些？', 'LIST_ROUTES_BY_CRITERIA', aiRun)
    )
    const data = promptData(aiRun)
    expect(data.split('\n')[1]).toContain('共 58 條，以下只列出前 10 條')
  })

  it('D1 覆寫的舊版 prompt 也拿得到總數（摘要放在 {results} 裡）', async () => {
    RESULT = { rows: tenRows, total: 58, sort: 'asc' }
    const aiRun = vi.fn(async () => ({ response: 'ok' }))
    const ctx = makeCtx('墾丁 5.11 到 5.12 的路線有哪些？', 'LIST_ROUTES_BY_CRITERIA', aiRun)
    ;(ctx as unknown as { prompts: Record<string, string> }).prompts = {
      SQL_RESULT_ASSEMBLY_PROMPT: '舊版 {count} 筆\n<data>\n{results}\n</data>',
    }
    await textToSqlStep.execute(ctx)
    expect(promptData(aiRun)).toContain('共 58 條')
  })

  it('組答案 LLM 回空字串時，程式化回答寫真實總數', async () => {
    RESULT = { rows: tenRows, total: 58, sort: 'asc' }
    const aiRun = vi.fn(async () => ({ response: '' }))
    const result = await textToSqlStep.execute(
      makeCtx('墾丁 5.11 到 5.12 的路線有哪些？', 'LIST_ROUTES_BY_CRITERIA', aiRun)
    )
    expect(result.earlyReturn?.answer).toContain('共有 58 條路線，以下列出前 10 條')
  })
})

describe('GT-078：最難的路線', () => {
  it('LIST 模板帶 sort=desc 執行', async () => {
    executeCalls.length = 0
    RESULT = { rows: [{ name: 'Y2K出差', grade: '5.13a' }], total: 107, sort: 'desc' }
    const aiRun = vi.fn(async () => ({ response: 'ok' }))
    await textToSqlStep.execute(
      makeCtx('壽山最難的路線是哪一條？', 'LIST_ROUTES_BY_CRITERIA', aiRun, { crag_name: '壽山' })
    )
    expect(executeCalls[0].template).toBe('LIST_ROUTES_BY_CRITERIA')
    expect(executeCalls[0].params.sort).toBe('desc')
    expect(promptData(aiRun)).toContain('第一筆就是最難的路線')
  })

  it('GRADE_DISTRIBUTION 被改成清單模板（scout-clef 的情況）', async () => {
    executeCalls.length = 0
    RESULT = { rows: [{ name: 'Y2K出差', grade: '5.13a' }], total: 107, sort: 'desc' }
    const aiRun = vi.fn(async () => ({ response: 'ok' }))
    const ctx = makeCtx('壽山最難的路線是哪一條？', 'GRADE_DISTRIBUTION', aiRun, {
      crag_name: '壽山',
    })
    await textToSqlStep.execute(ctx)
    expect(executeCalls[0].template).toBe('LIST_ROUTES_BY_CRITERIA')
    expect(executeCalls[0].params.sort).toBe('desc')
    expect(ctx.trace.text_to_sql).toMatchObject({ template_rerouted_from: 'GRADE_DISTRIBUTION' })
  })
})

describe('GT-036：排名數量已套用條件', () => {
  it('<data> 寫明數量已套用「難度 5.11以上」', async () => {
    RESULT = { rows: [{ name: '龍洞', region: '北部', route_count: 243 }] }
    const aiRun = vi.fn(async () => ({ response: 'ok' }))
    await textToSqlStep.execute(
      makeCtx('各岩場 5.11 以上的路線數量統計', 'RANK_CRAGS_BY_ROUTES', aiRun, {
        grade: '5.11以上',
      })
    )
    const data = promptData(aiRun)
    expect(data).toContain('已套用條件（難度 5.11以上）')
    expect(data).toContain('龍洞，地區：北部，路線數量：243')
  })
})

describe('GT-085：RAG 推薦 context 排除封閉路線', () => {
  const doc = (id: string, text: string): AIDocument =>
    ({
      id,
      embedding_id: id,
      source_id: id,
      type: 'route',
      text,
      metadata: JSON.stringify({ crag_id: 'longdong' }),
    }) as unknown as AIDocument
  const documents = new Map<string, AIDocument>([
    [
      'LD-67',
      doc(
        'LD-67',
        '路線名稱：牛仔外角\n所屬岩場：龍洞\n難度等級：5.10a\n路線描述：路線上方於2016/06/04發生大規模落石，固定點已不存在，路線封閉'
      ),
    ],
    ['LD-1', doc('LD-1', '路線名稱：風平浪靜\n所屬岩場：龍洞\n難度等級：5.10a')],
  ])
  const env = {
    DB: {
      prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }) }) }),
    },
  } as unknown as Env
  const matches = [
    { id: 'LD-67', score: 0.9, finalScore: 0.9 },
    { id: 'LD-1', score: 0.8, finalScore: 0.8 },
  ]
  const config = { reranker_weight: 1, popularity_weight: 0 }

  it('推薦型問題：封閉路線從 context 與 sources 拿掉', async () => {
    const out = await popularityRerank(env, {
      rerankedMatches: matches,
      documents,
      excludeClosedRoutes: true,
      config,
    })
    expect(out.context).not.toContain('牛仔外角')
    expect(out.sources.map((s) => s.title)).toEqual(['風平浪靜'])
    expect(out.trace.popularity_rerank.excluded_closed_routes).toEqual(['牛仔外角'])
  })

  it('非推薦問題：保留但標上路線狀態', async () => {
    const out = await popularityRerank(env, { rerankedMatches: matches, documents, config })
    expect(out.context).toContain('牛仔外角')
    expect(out.context).toContain('路線狀態：已封閉，不可攀登')
  })
})
