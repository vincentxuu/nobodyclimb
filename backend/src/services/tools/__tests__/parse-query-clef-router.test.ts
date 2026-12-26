import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../../../types'
import { routeWithClef } from '../../core/clef-router'
import toolRegistry from '../../orchestrators/tool-registry'
import { type ParsedQueryResult, parseQuery } from '../parse-query'

// 模擬 D1 預載清單（tool-selection 從 crags / areas 表讀出）
const CRAGS = ['龍洞', '壽山', '關子嶺', '德芙蘭', '墾丁']
const AREAS = ['校門口', '鐘塔', '音樂廳']
const REGIONS = ['北部', '南部']

const LLM_RESULT: ParsedQueryResult = {
  tool: 'search_routes',
  query_type: 'complex',
  confidence: 0.9,
  params: {},
}

type ClefAnswers = Record<string, { choice?: string; probabilities?: Record<string, number> }>

/** Clef 答案：tool / complexity / template 三題；probabilities 只給選中項 */
function answers(tool: string, opts: { complexity?: string; template?: string; p?: number } = {}) {
  const a: ClefAnswers = {
    tool: { choice: tool, probabilities: { [tool]: opts.p ?? 0.92 } },
    complexity: { choice: opts.complexity ?? 'simple' },
  }
  if (opts.template) a.template = { choice: opts.template, probabilities: { [opts.template]: 0.8 } }
  else a.template = { choice: 'GRADE_DISTRIBUTION' }
  return { answers: a, usage: { input_tokens: 900 } }
}

/** 假 env.AI：Clef 模型回傳 clef()，其他模型不該被呼叫 */
function fakeEnv(clef: (body: unknown) => Promise<unknown>) {
  const run = vi.fn(async (model: string, body: unknown) => {
    if (model.startsWith('@cf/cloudflare/clef')) return clef(body)
    throw new Error(`unexpected model ${model}`)
  })
  return { env: { AI: { run } } as unknown as Env, run }
}

function setup(
  clef: (body: unknown) => Promise<unknown>,
  opts: {
    routerModel?: string
    timeoutMs?: number
    ragStrategy?: string
    llm?: ParsedQueryResult
  } = {}
) {
  const { env, run } = fakeEnv(clef)
  const llm = vi.fn(async () => ({ result: opts.llm ?? LLM_RESULT }))
  const routeWithClefDep = vi.fn(
    (q: string, m: 'clef' | 'clef-flash', c: string[], a: string[], r: string[]) =>
      routeWithClef(env, q, m, c, a, r, { timeoutMs: opts.timeoutMs ?? 2000 })
  )
  const exec = (query: string) =>
    parseQuery(
      { parseQueryWithLLM: llm, routeWithClef: routeWithClefDep },
      {
        query,
        llmModel: 'main',
        cragNames: CRAGS,
        areaNames: AREAS,
        regionNames: REGIONS,
        gatewayOptions: undefined,
        toolSelectionPromptTemplate: '{tools}',
        config: {
          lightweight_model: 'light',
          simple_model: 'simple',
          rag_strategy: opts.ragStrategy ?? 'baseline',
          tool_confidence_threshold: 0.7,
          ...(opts.routerModel !== undefined ? { router_model: opts.routerModel } : {}),
        },
      }
    )
  return { exec, llm, run, routeWithClefDep }
}

describe('router_model 關閉（預設）', () => {
  it.each([undefined, 'llm', 'nope'])('router_model=%s → 只走 LLM，trace 不多欄位', async (rm) => {
    const { exec, llm, routeWithClefDep, run } = setup(async () => answers('search_sql'), {
      routerModel: rm,
    })
    const out = await exec('龍洞適合初學者的路線')
    expect(llm).toHaveBeenCalledOnce()
    expect(routeWithClefDep).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
    expect(out.router).toBe('llm')
    expect(out.trace.query_parsing).toEqual({
      tool: 'search_routes',
      query_type: 'complex',
      confidence: 0.9,
      params: {},
      fallback_used: false,
      confidence_fallback: false,
    })
  })
})

describe('router_model=clef：Clef 一次問工具 + 複雜度 + 模板', () => {
  it('送出的請求：state 含規則與岩場清單，questions 為 tool / complexity / template，tool criteria 用改良判準', async () => {
    let body:
      | { state: string; questions: Record<string, { criteria: Record<string, string> }> }
      | undefined
    const { exec, run } = setup(
      async (b) => {
        body = b as typeof body
        return answers('search_crags')
      },
      { routerModel: 'clef' }
    )
    await exec('龍洞怎麼去？')
    expect(run).toHaveBeenCalledOnce()
    expect(run.mock.calls[0][0]).toBe('@cf/cloudflare/clef')
    expect(Object.keys(body!.questions)).toEqual(['tool', 'complexity', 'template'])
    expect(body!.state).toContain('重要規則：')
    expect(body!.state).toContain('已知岩場：龍洞、壽山、關子嶺、德芙蘭、墾丁')
    expect(body!.state).toContain('使用者問題：龍洞怎麼去？')
    expect(body!.questions.tool.criteria).toEqual(toolRegistry.clefCriteria())
    expect(body!.questions.tool.criteria.search_sql).toMatch(
      /^要精確數字、清單、排名或極值的問題都選這個/
    )
  })

  it('clef-flash 用 @cf/cloudflare/clef-flash', async () => {
    const { exec, run } = setup(async () => answers('search_crags'), { routerModel: 'clef-flash' })
    const out = await exec('龍洞怎麼去？')
    expect(run.mock.calls[0][0]).toBe('@cf/cloudflare/clef-flash')
    expect(out.router).toBe('clef-flash')
  })

  it('search_sql：模板用 Clef 選的，params 由規則補（岩場 + 難度）', async () => {
    const { exec, llm } = setup(
      async () => answers('search_sql', { template: 'LIST_ROUTES_BY_CRITERIA' }),
      { routerModel: 'clef' }
    )
    const out = await exec('龍洞有哪些 5.10 的路線？')
    expect(llm).not.toHaveBeenCalled()
    expect(out.queryType).toBe('sql')
    expect(out.sqlTemplate).toBe('LIST_ROUTES_BY_CRITERIA')
    expect(out.sqlParams).toEqual({ crag_name: '龍洞', grade: '5.10' })
    expect(out.effectiveLlmModel).toBe('light')
    expect(out.router).toBe('clef')
  })

  it('search_sql：規則推不出模板的問題也採用 Clef 的模板選擇（最難 → GRADE_DISTRIBUTION）', async () => {
    const { exec } = setup(async () => answers('search_sql', { template: 'GRADE_DISTRIBUTION' }), {
      routerModel: 'clef',
    })
    const out = await exec('關子嶺最難的路線是幾級？')
    expect(out.sqlTemplate).toBe('GRADE_DISTRIBUTION')
    expect(out.sqlParams).toEqual({ crag_name: '關子嶺' })
    expect(out.queryType).toBe('sql')
  })

  it('search_sql：COUNT 帶類型條件', async () => {
    const { exec } = setup(
      async () => answers('search_sql', { template: 'COUNT_ROUTES_AT_CRAG' }),
      { routerModel: 'clef' }
    )
    const out = await exec('墾丁有幾條運攀路線？')
    expect(out.sqlTemplate).toBe('COUNT_ROUTES_AT_CRAG')
    expect(out.sqlParams).toEqual({ crag_name: '墾丁', route_type: 'sport' })
  })

  it('search_sql：跨岩場統計選了單一岩場模板，correctSqlTemplate 仍改成 RANK_CRAGS_BY_ROUTES', async () => {
    const { exec } = setup(
      async () => answers('search_sql', { template: 'COUNT_ROUTES_AT_CRAG' }),
      { routerModel: 'clef' }
    )
    const out = await exec('各岩場 5.11 以上的路線數量統計')
    expect(out.queryType).toBe('sql')
    expect(out.sqlTemplate).toBe('RANK_CRAGS_BY_ROUTES')
    expect(out.sqlParams).toEqual({ grade_min: '5.11', limit: 20 })
  })

  it('search_sql：單一岩場模板但問題沒有岩場 → clarification-needed（missing-crag），比照 LLM 規則', async () => {
    const { exec } = setup(
      async () => answers('search_sql', { template: 'LIST_ROUTES_BY_CRITERIA' }),
      { routerModel: 'clef' }
    )
    const out = await exec('列出 5.11 以上的運攀路線')
    expect(out.queryType).toBe('clarification-needed')
    expect(out.clarificationType).toBe('missing-crag')
  })

  it.each([
    ['太魯閣有 5.15a 的路線嗎？', 'COUNT_ROUTES_AT_CRAG', '太魯閣'],
    ['太魯閣岩場最難的路線是幾級？', 'GRADE_DISTRIBUTION', '太魯閣'],
    ['柴山猴岩大概有幾條路線？', 'COUNT_ROUTES_AT_CRAG', '柴山猴岩大概'],
  ])('search_sql：指名資料庫沒有的地點「%s」→ 不反問岩場，未知地點防護改走 search_crags', async (q, template, place) => {
    const { exec, llm } = setup(async () => answers('search_sql', { template }), {
      routerModel: 'clef',
    })
    const out = await exec(q)
    expect(llm).not.toHaveBeenCalled()
    expect(out.queryType).toBe('simple')
    expect(out.clarificationType).toBeUndefined()
    expect(out.sqlTemplate).toBeUndefined()
    expect(out.parsedQuery?.tool).toBe('search_crags')
    expect(out.parsedQuery?.template).toBeUndefined()
    expect(out.parsedQuery?.params).toEqual({ crag_name: place })
    expect(out.trace.query_parsing.unknown_place_guard).toMatchObject({
      place,
      rerouted_from: 'clarification-needed',
    })
  })

  it('search_sql：LIST_ROUTES_AT_GRADE 一律改用 LIST_ROUTES_BY_CRITERIA（同 LLM 規則），不會因基礎難度失敗退回重路徑', async () => {
    const { exec } = setup(
      async () => answers('search_sql', { template: 'LIST_ROUTES_AT_GRADE' }),
      { routerModel: 'clef' }
    )
    const out = await exec('龍洞有哪些 5.10 的路線？')
    expect(out.queryType).toBe('sql')
    expect(out.sqlTemplate).toBe('LIST_ROUTES_BY_CRITERIA')
    expect(out.sqlParams).toEqual({ crag_name: '龍洞', grade: '5.10' })
    expect(out.trace.query_parsing.clef).toMatchObject({
      template: 'LIST_ROUTES_AT_GRADE',
      adjust: { from: 'LIST_ROUTES_AT_GRADE', reason: 'list_template' },
    })
  })

  it('search_sql：只指定區域、沒有條件的路線清單 → search_routes（SQL 沒有區域篩選）', async () => {
    const { exec } = setup(
      async () => answers('search_sql', { template: 'LIST_ROUTES_BY_CRITERIA' }),
      { routerModel: 'clef' }
    )
    const out = await exec('龍洞鐘塔有哪些路線？')
    expect(out.parsedQuery?.tool).toBe('search_routes')
    expect(out.queryType).toBe('simple')
    expect(out.parsedQuery?.params).toEqual({ crag_name: '龍洞', area_name: '鐘塔' })
    expect(out.sqlTemplate).toBeUndefined()
    expect(out.trace.query_parsing.clef).toMatchObject({
      adjust: { from: 'search_sql:LIST_ROUTES_BY_CRITERIA', reason: 'area_list' },
    })
  })

  it.each([
    ['龍洞鐘塔有哪些 5.11 以上的路線？', 'LIST_ROUTES_BY_CRITERIA'],
    ['龍洞鐘塔有幾條路線？', 'COUNT_ROUTES_AT_CRAG'],
  ])('search_sql：區域問題帶條件或是計數（「%s」）→ 維持 SQL', async (q, template) => {
    const { exec } = setup(async () => answers('search_sql', { template }), {
      routerModel: 'clef',
    })
    const out = await exec(q)
    expect(out.parsedQuery?.tool).toBe('search_sql')
    expect(out.queryType).toBe('sql')
    expect(out.sqlTemplate).toBe(template)
  })

  it('search_routes：query_type 用 Clef 的複雜度，params 帶岩場 / 區域，strategy_hint 固定 baseline', async () => {
    const { exec, llm } = setup(
      async () => answers('search_routes', { complexity: 'complex', p: 0.55 }),
      { routerModel: 'clef', ragStrategy: 'auto' }
    )
    const out = await exec('龍洞校門口適合初學者的路線')
    expect(llm).not.toHaveBeenCalled()
    expect(out.parsedQuery?.tool).toBe('search_routes')
    expect(out.queryType).toBe('complex')
    expect(out.parsedQuery?.params).toEqual({ crag_name: '龍洞', area_name: '校門口' })
    expect(out.strategyHint).toBe('baseline')
    // Clef 的機率 0.55 < 0.7，但 Clef 路徑不套信心門檻改走 GK
    expect(out.toolConfidence).toBe(1)
    expect(out.trace.query_parsing.confidence_fallback).toBe(false)
    expect(out.trace.query_parsing).toMatchObject({
      router: 'clef',
      clef: { model: 'clef', tool: 'search_routes', tool_top_prob: 0.55, complexity: 'complex' },
    })
    expect(typeof (out.trace.query_parsing.clef as { latency_ms: number }).latency_ms).toBe(
      'number'
    )
    expect(out.trace.tool_selection.router).toBe('clef')
  })

  it('search_routes 選錯但是清單問題：#471 regex 安全網照樣改送 SQL', async () => {
    const { exec } = setup(async () => answers('search_routes'), { routerModel: 'clef' })
    const out = await exec('墾丁 5.11 到 5.12 的路線有哪些？')
    expect(out.queryType).toBe('sql')
    expect(out.sqlTemplate).toBe('LIST_ROUTES_BY_CRITERIA')
    expect(out.sqlParams).toEqual({ crag_name: '墾丁', grade_min: '5.11', grade_max: '5.12' })
    expect(out.trace.query_parsing.sql_query_fallback).toBe(true)
  })

  it('search_crags：simple，params 只帶岩場', async () => {
    const { exec } = setup(async () => answers('search_crags', { complexity: 'simple' }), {
      routerModel: 'clef',
    })
    const out = await exec('壽山岩場怎麼去？5.10 適合嗎')
    expect(out.parsedQuery?.tool).toBe('search_crags')
    expect(out.queryType).toBe('simple')
    expect(out.effectiveLlmModel).toBe('simple')
    expect(out.parsedQuery?.params).toEqual({ crag_name: '壽山' })
  })

  it.each([
    ['推薦我墾丁可以爬什麼12的路線', { grade: '5.12' }],
    ['墾丁 12A 路線推薦', { grade: '5.12a' }],
    ['推薦墾丁 11 到 12 的路線', { grade_min: '5.11', grade_max: '5.12' }],
    ['墾丁 12 以上的路線', { grade_min: '5.12' }],
    ['推薦墾丁 12 條路線', {}],
    ['推薦墾丁 12 米的路線', {}],
    ['推薦墾丁 V12 的路線', {}],
    ['推薦墾丁 12/12 的路線', {}],
    ['推薦墾丁 12 條 5.10 的路線', { grade: '5.10' }],
  ])('hybrid：%s', async (query, filters) => {
    const { exec } = setup(async () => answers('hybrid'), { routerModel: 'clef' })
    const out = await exec(query)
    expect(out.sqlParams).toEqual({ crag_name: '墾丁', ...filters })
  })

  it('hybrid：query_type hybrid，params 帶岩場與難度', async () => {
    const { exec } = setup(async () => answers('hybrid'), { routerModel: 'clef' })
    const out = await exec('推薦我幾條龍洞 5.9 的路線')
    expect(out.queryType).toBe('hybrid')
    expect(out.sqlParams).toEqual({ crag_name: '龍洞', grade: '5.9' })
  })

  it('general_knowledge：走 GK、輕量模型', async () => {
    const { exec, llm } = setup(async () => answers('general_knowledge'), { routerModel: 'clef' })
    const out = await exec('什麼是 redpoint？和 onsight 有什麼不同？')
    expect(llm).not.toHaveBeenCalled()
    expect(out.queryType).toBe('general-knowledge')
    expect(out.effectiveLlmModel).toBe('light')
  })

  it('未知地點防護（#467）在 Clef 路徑照樣套用：Clef 選 GK 也改走 search_crags', async () => {
    const { exec } = setup(async () => answers('general_knowledge'), { routerModel: 'clef' })
    const out = await exec('阿里山攀岩場有什麼路線可以爬？')
    expect(out.queryType).toBe('simple')
    expect(out.parsedQuery?.tool).toBe('search_crags')
    expect(out.parsedQuery?.params).toEqual({ crag_name: '阿里山' })
    expect(out.trace.query_parsing.unknown_place_guard).toMatchObject({
      place: '阿里山',
      rerouted_from: 'general_knowledge',
    })
  })
})

describe('router_model=clef：退回 LLM', () => {
  it('Clef 選 multi_tool → 退回 LLM（多步計畫要 LLM 產生）', async () => {
    const { exec, llm } = setup(async () => answers('multi_tool'), { routerModel: 'clef' })
    const out = await exec('龍洞有幾條路線，另外推薦幾條適合新手的')
    expect(llm).toHaveBeenCalledOnce()
    expect(out.router).toBe('llm')
    expect(out.trace.query_parsing).toMatchObject({
      router: 'llm',
      clef_fallback: 'multi_tool',
      tool: 'search_routes',
      confidence: 0.9,
    })
  })

  it('Clef 呼叫失敗 → 退回 LLM', async () => {
    const { exec, llm } = setup(
      async () => {
        throw new Error('5xx')
      },
      { routerModel: 'clef' }
    )
    const out = await exec('龍洞怎麼去？')
    expect(llm).toHaveBeenCalledOnce()
    expect(out.trace.query_parsing).toMatchObject({ router: 'llm', clef_fallback: 'error' })
    expect((out.trace.query_parsing.clef as { error: string }).error).toContain('5xx')
  })

  it('Clef 逾時 → 退回 LLM，不等 Clef', async () => {
    const { exec, llm } = setup(() => new Promise(() => {}), { routerModel: 'clef', timeoutMs: 30 })
    const out = await exec('龍洞怎麼去？')
    expect(llm).toHaveBeenCalledOnce()
    expect(out.trace.query_parsing).toMatchObject({ router: 'llm', clef_fallback: 'timeout' })
  })

  it('回應沒有 answers → 退回 LLM', async () => {
    const { exec, llm } = setup(async () => ({ error: 'bad' }), { routerModel: 'clef' })
    const out = await exec('龍洞怎麼去？')
    expect(llm).toHaveBeenCalledOnce()
    expect(out.trace.query_parsing.clef_fallback).toBe('error')
  })

  it('需要路線名稱的模板（FA / 路線資訊 / 影片）規則補不出 route_name → 退回 LLM', async () => {
    const { exec, llm } = setup(
      async () => answers('search_sql', { template: 'ROUTE_FIRST_ASCENT' }),
      { routerModel: 'clef' }
    )
    const out = await exec('飛簷的 FA 是誰？')
    expect(llm).toHaveBeenCalledOnce()
    expect(out.trace.query_parsing.clef_fallback).toBe('route_name_template')
  })

  it('LLM 退回後仍套信心門檻（LLM 自評 0.5 → GK fallback）', async () => {
    const { exec } = setup(async () => answers('multi_tool'), {
      routerModel: 'clef',
      llm: { tool: 'search_crags', query_type: 'simple', confidence: 0.5, params: {} },
    })
    const out = await exec('有什麼好玩的')
    expect(out.queryType).toBe('general-knowledge')
    expect(out.trace.query_parsing.confidence_fallback).toBe(true)
  })
})

describe('LLM hybrid 保留明確條件', () => {
  it('補回遺漏的簡寫難度及運攀類型', async () => {
    const { exec } = setup(async () => answers('hybrid'), {
      llm: { tool: 'hybrid', params: { crag_name: '墾丁' } },
    })
    const out = await exec('墾丁12的運攀路線')
    expect(out.sqlParams).toEqual({ crag_name: '墾丁', grade: '5.12', route_type: 'sport' })
  })
  it('更正模型誤把抱石難關解析為抱石路線', async () => {
    const { exec } = setup(async () => answers('hybrid'), {
      llm: { tool: 'hybrid', params: { route_type: 'boulder' } },
    })
    const out = await exec('推薦墾丁 5.12 有抱石難關的路線')
    expect(out.sqlParams).toEqual({ crag_name: '墾丁', grade: '5.12' })
  })
  it('不覆蓋個人化區間', async () => {
    const params = { grade_min: '5.12a', grade_max: '5.12b' }
    const { exec } = setup(async () => answers('hybrid'), { llm: { tool: 'hybrid', params } })
    const out = await exec('我爬過5.11，推薦12的路線')
    expect(out.sqlParams).toEqual(params)
  })
})
