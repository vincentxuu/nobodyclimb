import { describe, expect, it, vi } from 'vitest'
import { textToSqlStep } from '../steps/text-to-sql'
import type { PipelineContext } from '../types'

const state = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }))

vi.mock('../../../domain/text-to-sql', () => {
  class SqlExecutionError extends Error {}
  class TextToSqlService {
    static isPersonalTemplate(t: string) {
      return t.startsWith('MY_')
    }
    static isSupported() {
      return true
    }
    static requiresRouteValidation() {
      return false
    }
    async execute() {
      return { rows: state.rows }
    }
  }
  return { SqlExecutionError, TextToSqlService }
})

vi.mock('../../../agent/tools/route-sources', () => ({
  fetchLatestVideoMap: vi.fn(async () => new Map()),
}))

const RECORDED = [
  {
    id: 'r1',
    crag_id: 'c1',
    name: '蛋頭小裂隙',
    grade: '5.10a',
    route_type: 'trad',
    height: '23m',
    ascent_type: 'redpoint',
    ascent_date: '2026-11-20',
    crag_name: '龍洞',
  },
]

function makeCtx(history: Array<{ role: 'user' | 'assistant'; content: string }>) {
  const aiRun = vi.fn(async () => ({ response: 'LLM 回答' }))
  const ctx = {
    env: { DB: {}, AI: { run: aiRun }, CACHE: { put: vi.fn() } },
    request: { query: '我爬過哪些路線？' },
    recentHistory: history,
    userId: 'u1',
    pipelineConfig: {
      lightweight_model: '@cf/test/light',
      generation_timeout_ms: 5000,
      list_response_limit: 10,
    },
    gatewayOptions: {},
    trace: {},
    tokenBreakdown: {},
    prompts: {},
    queryService: { logQuery: vi.fn(async () => 'q1'), extractLocationFilter: vi.fn(() => null) },
    queryType: 'sql',
    sqlTemplate: 'MY_ASCENT_LIST',
    sqlParams: {},
    startTime: Date.now(),
    cacheKey: 'k',
    cacheTtl: 60,
  } as unknown as PipelineContext
  return { ctx, aiRun }
}

function promptOf(aiRun: ReturnType<typeof vi.fn>): string {
  const input = aiRun.mock.calls[0][1] as { messages: Array<{ content: string }> }
  return input.messages[0].content
}

const CLAIM = { role: 'user' as const, content: '我上週在龍洞爬了懸岩外角，有完攀' }

describe('個人完攀查詢併入對話中的完攀', () => {
  it('0 筆紀錄、對話沒提過完攀：維持固定訊息，不呼叫 LLM', async () => {
    state.rows = []
    const { ctx, aiRun } = makeCtx([])
    const out = await textToSqlStep.execute(ctx)
    expect(aiRun).not.toHaveBeenCalled()
    expect(out.earlyReturn?.answer).toContain('還沒有完攀紀錄')
  })

  it('0 筆紀錄、對話提過完攀：交給 LLM，prompt 帶對話內容', async () => {
    state.rows = []
    const { ctx, aiRun } = makeCtx([CLAIM, { role: 'assistant', content: '恭喜！' }])
    const out = await textToSqlStep.execute(ctx)
    expect(aiRun).toHaveBeenCalledTimes(1)
    const prompt = promptOf(aiRun)
    expect(prompt).toContain('懸岩外角')
    expect(prompt).toContain('尚未記錄')
    expect(prompt).toContain('整段省略')
    expect(prompt).toContain('不可補上類型')
    expect(out.earlyReturn?.answer).toBe('LLM 回答')
    expect(ctx.trace.claimed_ascent_messages).toBe(1)
  })

  it('有紀錄、對話也提過：prompt 同時有資料與對話，且附上省略空欄位規則', async () => {
    state.rows = RECORDED
    const { ctx, aiRun } = makeCtx([CLAIM])
    await textToSqlStep.execute(ctx)
    const prompt = promptOf(aiRun)
    expect(prompt).toContain('蛋頭小裂隙')
    expect(prompt).toContain('懸岩外角')
    expect(prompt).toContain('整段省略')
    expect(prompt).not.toContain('r1')
  })

  it('有紀錄、對話沒提過：不附對話區塊', async () => {
    state.rows = RECORDED
    const { ctx, aiRun } = makeCtx([{ role: 'user', content: '我爬過哪些路線？' }])
    await textToSqlStep.execute(ctx)
    expect(promptOf(aiRun)).not.toContain('conversation_claims')
  })
})
