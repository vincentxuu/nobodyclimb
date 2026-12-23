/**
 * parse-query 共用工具
 *
 * 從 pipeline/steps/tool-selection.ts 與 ai-graph/nodes/tool-selection.ts 的
 * 共用邏輯抽取而來：regex 安全網 + LLM 查詢分類 + queryType 判定 + 信心三層邏輯。
 *
 * 不包含 sim-route intent 處理（pipeline 用單條、graph 用多條，邏輯不同，留在 wrapper）。
 */

import type { ModelCallMeta } from '../core/model-fallback'
import { parseYdsFilter } from '../core/yds-filter'
import toolRegistry from '../orchestrators/tool-registry'
import { detectUnknownPlace } from './unknown-place-guard'

// ---------------------------------------------------------------------------
// 共用 regex + helper（原本在兩個檔案各複製一份）
// ---------------------------------------------------------------------------

/** 個人查詢偵測 pattern */
export const PERSONAL_QUERY_PATTERN =
  /我.{0,6}(爬過|完攀|攀了|爬了|評了)|我(有幾條|的路線|的紀錄|的完攀|最高|最難)/

export const SQL_COUNT_PATTERN = /有幾條|幾條路線|多少條|共有幾|路線數量|路線數|數量統計/
const SQL_LIST_PATTERN = /有哪些.*路線|列出.*路線|有什麼.*路線|路線有哪些|路線有什麼/
/** 跨岩場統計（「各岩場」「每個岩場」「哪個岩場最多」）→ 不綁單一岩場，改用 RANK_CRAGS_BY_ROUTES */
const CROSS_CRAG_PATTERN =
  /各(個)?岩場|每(一)?個岩場|所有岩場|哪(一)?個岩場.*(最多|最少)|岩場.*排名/
const CROSS_CRAG_STAT_PATTERN = /幾條|多少|數量|統計|最多|最少|排名/
const GRADE_DISTRIBUTION_PATTERN = /各難度|難度分佈|難度分布|每個難度/

/** 推薦/類似意圖偵測 */
/**
 * 問「其他使用者」的個人完攀紀錄（隱私資料，只能查自己的）。
 * 熱門、人氣、最多人爬這類彙總問題不算，交給一般路徑回答。
 */
const OTHER_USERS_PATTERN = /(其他|別的|其它)(使用者|用戶|會員|岩友|人)|別人|他人/
const OTHER_USERS_RECORD_PATTERN = /(完攀|爬過|爬了|攀了|送了|紀錄|記錄|爬哪些|爬了哪些)/
const AGGREGATE_PATTERN = /熱門|人氣|最多人|最常|推薦|排行|排名/

export function isOtherUsersRecordQuery(query: string): boolean {
  return (
    OTHER_USERS_PATTERN.test(query) &&
    OTHER_USERS_RECORD_PATTERN.test(query) &&
    !AGGREGATE_PATTERN.test(query)
  )
}

export const OTHER_USERS_RECORD_MESSAGE =
  '完攀紀錄屬於個人資料，我只能查你自己的紀錄，沒辦法查看其他使用者爬過哪些路線。想找大家常爬的路線，可以問我某個岩場的熱門路線。'

export const RECOMMENDATION_PATTERN = /推薦|建議|類似|相似|差不多|下一條|下一個|suggest/i

/**
 * 從 query 擷取難度 / 類型條件；「5.11 以上」→ grade_min、「5.10 以下」→ grade_max、
 * 「5.11 到 5.12」→ grade_min + grade_max（text-to-sql 以數值比較，基礎難度上限含 a–d）
 */
export function extractRouteFilters(query: string): Record<string, unknown> {
  const params: Record<string, unknown> = { ...parseYdsFilter(query) }
  // 已有 YDS 級數時，「抱石難關/抱石式/抱石風格」是風格描述，不是抱石類型；
  // 只有名詞用法（抱石路線/抱石場/抱石區）才設 route_type=boulder。
  // 無 YDS 時維持原行為（「推薦抱石路線」「V5 抱石」仍判抱石）。
  const hasYds = Boolean(params.grade || params.grade_min || params.grade_max)
  const boulderPattern = hasYds
    ? /抱石(?:路線|場|區|牆)|\bbouldering routes?\b/i
    : /抱石|\bboulder(?:ing)?\b/i
  // 同時提到多個類型時，不以第一個類型限制整批推薦。
  const types = [
    ['sport', /運動攀|運攀|\bsport\b/i],
    ['trad', /傳統攀|傳攀|\btrad(?:itional)?\b/i],
    ['boulder', boulderPattern],
    ['mixed', /混合攀登|\bmixed\b/i],
  ] as const
  const matched = types.filter(([, pattern]) => pattern.test(query))
  if (matched.length === 1) params.route_type = matched[0][0]
  return params
}

/**
 * 從 query + 岩場名稱推斷 SQL 模板（regex 安全網）
 *
 * 岩場內依難度 / 類型列路線（「龍洞有哪些 5.10 的路線」）走 SQL：回傳該岩場全部符合條件的路線
 * （最多 50 條、依難度排序），比 search_routes 的語義搜尋（前 10 筆相近文件）完整且精確。
 * 問到岩場區域（「龍洞校門口有什麼路線」）的清單不覆寫：SQL 模板沒有區域篩選，
 * 會退化成整個岩場的難度分佈，交給 search_routes（filter-build 有 area 篩選）。
 */
export function inferSqlQuery(
  query: string,
  cragNames: string[],
  areaNames: string[] = []
): { template: string; params: Record<string, unknown> } | null {
  const sorted = [...cragNames].sort((a, b) => b.length - a.length)
  const cragName = sorted.find((name) => query.includes(name))

  // 跨岩場統計：「各岩場 5.11 以上的路線數量統計」
  if (!cragName && CROSS_CRAG_PATTERN.test(query) && CROSS_CRAG_STAT_PATTERN.test(query)) {
    return {
      template: 'RANK_CRAGS_BY_ROUTES',
      params: { ...extractRouteFilters(query), limit: 20 },
    }
  }

  const isCount = SQL_COUNT_PATTERN.test(query)
  const isList = SQL_LIST_PATTERN.test(query)
  if (!isCount && !isList) return null
  if (!cragName) return null
  if (!isCount && areaNames.some((name) => name && query.includes(name))) return null

  const params: Record<string, unknown> = { crag_name: cragName, ...extractRouteFilters(query) }

  if (isCount && GRADE_DISTRIBUTION_PATTERN.test(query))
    return { template: 'GRADE_DISTRIBUTION', params }
  if (isCount) return { template: 'COUNT_ROUTES_AT_CRAG', params }
  if (!params.grade && !params.grade_min && !params.grade_max && !params.route_type)
    return { template: 'GRADE_DISTRIBUTION', params }
  return { template: 'LIST_ROUTES_BY_CRITERIA', params }
}

/** 需要單一岩場的模板：LLM 對跨岩場問題選了這些模板時，缺 crag 會直接失敗退回 RAG */
const SINGLE_CRAG_TEMPLATES = new Set([
  'COUNT_ROUTES_AT_CRAG',
  'GRADE_DISTRIBUTION',
  'ROUTE_TYPE_DISTRIBUTION',
  'LIST_ROUTES_BY_CRITERIA',
  'LIST_ROUTES_AT_GRADE',
])

/**
 * 校正 LLM 選的 SQL 模板：跨岩場統計問題卻選了單一岩場模板（如 GRADE_DISTRIBUTION 沒有 crag_name），
 * 改用 regex 推斷的 RANK_CRAGS_BY_ROUTES；其餘情況維持 LLM 的選擇。
 */
export function correctSqlTemplate(
  query: string,
  cragNames: string[],
  template: string | undefined,
  params: Record<string, unknown> | undefined
): { template: string; params: Record<string, unknown> } | null {
  if (template && !SINGLE_CRAG_TEMPLATES.has(template)) return null
  if (params?.crag_name || params?.crag_id) return null
  const inferred = inferSqlQuery(query, cragNames)
  if (inferred?.template !== 'RANK_CRAGS_BY_ROUTES') return null
  return inferred
}

/** 從個人查詢推斷 SQL 模板 */
export function inferPersonalTemplate(query: string): string {
  if (/幾條|幾次|多少條/.test(query)) return 'MY_ASCENT_COUNT'
  if (/最高|最難/.test(query)) return 'MY_HIGHEST_GRADE'
  if (/評|星/.test(query)) return 'MY_RATED_ROUTES'
  if (/哪個岩場|在.+爬/.test(query)) return 'MY_ASCENT_AT_CRAG'
  return 'MY_ASCENT_LIST'
}

// ---------------------------------------------------------------------------
// Input / Output
// ---------------------------------------------------------------------------

export interface ParseQueryDeps {
  parseQueryWithLLM: (
    query: string,
    model: string,
    cragNames: string[],
    areaNames: string[],
    regionNames: string[],
    gatewayOptions: { gateway: { id: string } } | undefined,
    prompt: string,
    fallbackModel?: string
  ) => Promise<{
    result: ParsedQueryResult | null
    usage?: TokenUsageInfo
    modelMeta?: ModelCallMeta
  }>
  /**
   * Clef router（ai_config router_model = clef | clef-flash 時才會呼叫）。
   * result 為 null 表示要退回 LLM（multi_tool、失敗、逾時、需要 route_name 的模板）。
   */
  routeWithClef?: (
    query: string,
    model: 'clef' | 'clef-flash',
    cragNames: string[],
    areaNames: string[],
    regionNames: string[]
  ) => Promise<{
    result: ParsedQueryResult | null
    fallbackReason?: string
    meta: Record<string, unknown>
  }>
}

export interface ParsedQueryResult {
  tool: string
  query_type?: string
  confidence?: number
  alternative?: string
  template?: string
  params?: Record<string, unknown>
  clarification_type?: string
  retrieval_method?: string
  strategy_hint?: string
  multi_tool?: {
    steps: Array<{ tool: string; purpose?: string; query?: string; params?: unknown }>
    execution_mode?: string
  }
}

interface TokenUsageInfo {
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
}

export interface ParseQueryInput {
  query: string
  llmModel: string
  cragNames: string[]
  areaNames: string[]
  regionNames: string[]
  gatewayOptions: { gateway: { id: string } } | undefined
  toolSelectionPromptTemplate: string
  config: {
    lightweight_model: string
    simple_model: string
    rag_strategy: string
    tool_confidence_threshold: number
    /** ai_config router_model：llm（預設）| clef | clef-flash */
    router_model?: string
    /** ai_config fallback_model（已正規化）：LLM router 主模型容量不足時的備援 */
    fallback_model?: string
  }
}

export interface ParseQueryOutput {
  parsedQuery: ParsedQueryResult | null
  queryType: string
  effectiveLlmModel: string
  sqlTemplate?: string
  sqlParams?: Record<string, unknown>
  clarificationType?: string
  toolConfidence: number
  alternativeTool?: string
  strategyHint?: string
  retrievalMethod?: string
  fallbackEnabled: boolean
  multiToolPlan?: {
    steps: Array<{ tool: string; purpose: string; query: string; params?: unknown }>
    execution_mode: 'parallel' | 'sequential'
  }
  trace: {
    query_parsing: Record<string, unknown>
    tool_selection: Record<string, unknown>
  }
  usage?: TokenUsageInfo
  /** LLM router 實際使用的模型（沒走 LLM 時為 undefined） */
  routerModelUsed?: string
  /** 這次實際由誰選工具：llm 或 clef / clef-flash（Clef 退回 LLM 時為 llm） */
  router: string
}

// ---------------------------------------------------------------------------
// 主函式：LLM 分類 + queryType 判定 + 信心邏輯
// ---------------------------------------------------------------------------

export async function parseQuery(
  deps: ParseQueryDeps,
  input: ParseQueryInput
): Promise<ParseQueryOutput> {
  const { query, llmModel, cragNames, areaNames, regionNames, gatewayOptions, config } = input

  // 動態注入工具描述到 prompt
  const prompt = (input.toolSelectionPromptTemplate || '').replace(
    '{tools}',
    toolRegistry.generatePromptBlock()
  )

  // Clef router（ai_config router_model）：選到 multi_tool 或失敗 / 逾時就退回 LLM
  let parsedQuery: ParsedQueryResult | null = null
  let usage: TokenUsageInfo | undefined
  let llmModelMeta: ModelCallMeta | undefined
  let routerTrace: Record<string, unknown> | undefined
  const routerModel = config.router_model
  if ((routerModel === 'clef' || routerModel === 'clef-flash') && deps.routeWithClef) {
    const clef = await deps.routeWithClef(query, routerModel, cragNames, areaNames, regionNames)
    parsedQuery = clef.result
    routerTrace = clef.result
      ? { router: routerModel, clef: clef.meta }
      : { router: 'llm', clef_fallback: clef.fallbackReason ?? 'unknown', clef: clef.meta }
  }
  if (!parsedQuery) {
    const llm = await deps.parseQueryWithLLM(
      query,
      llmModel,
      cragNames,
      areaNames,
      regionNames,
      gatewayOptions,
      prompt,
      config.fallback_model
    )
    parsedQuery = llm.result
    // LLM 漏掉明確條件時才補上，保留既有的個人化區間與類型。
    if (parsedQuery?.tool === 'hybrid') {
      const params = { ...parsedQuery.params }
      if (!params.crag_name) {
        const crag = cragNames
          .filter((name) => name && query.includes(name))
          .sort((a, b) => b.length - a.length)[0]
        if (crag) params.crag_name = crag
      }
      const { route_type, ...explicitGrade } = extractRouteFilters(query)
      if (!params.grade && !params.grade_min && !params.grade_max) {
        Object.assign(params, explicitGrade)
      }
      if (!params.route_type && route_type) params.route_type = route_type
      parsedQuery = { ...parsedQuery, params }
    }
    usage = llm.usage
    llmModelMeta = llm.modelMeta
  }
  const router = (routerTrace?.router as string | undefined) ?? 'llm'

  // 預設值
  const output: ParseQueryOutput = {
    parsedQuery,
    queryType: 'complex',
    effectiveLlmModel: llmModel,
    toolConfidence: parsedQuery?.confidence ?? 1.0,
    alternativeTool: parsedQuery?.alternative,
    fallbackEnabled: false,
    trace: {
      query_parsing: parsedQuery
        ? {
            tool: parsedQuery.tool,
            query_type: parsedQuery.query_type ?? 'complex',
            confidence: parsedQuery.confidence ?? 1.0,
            params: (parsedQuery.params ?? {}) as Record<string, unknown>,
            fallback_used: false,
            confidence_fallback: false,
            ...(routerTrace ?? {}),
            ...(llmModelMeta ? { llm_model: llmModelMeta } : {}),
          }
        : { ...(routerTrace ?? {}), ...(llmModelMeta ? { llm_model: llmModelMeta } : {}) },
      tool_selection: parsedQuery
        ? {
            selected_tool: parsedQuery.tool,
            confidence: parsedQuery.confidence ?? 1.0,
            ...(parsedQuery.alternative ? { alternative: parsedQuery.alternative } : {}),
            fallback: { triggered: false },
            ...(routerTrace ? { router } : {}),
          }
        : {},
    },
    usage,
    ...(llmModelMeta?.fallback_used && usage ? { routerModelUsed: llmModelMeta.model_used } : {}),
    router,
  }

  // --- queryType 判定 ---
  if (parsedQuery?.tool === 'general_knowledge') {
    output.queryType = 'general-knowledge'
    output.effectiveLlmModel = config.lightweight_model
  } else if (parsedQuery?.tool === 'search_sql') {
    output.queryType = parsedQuery.query_type ?? 'sql'
    output.sqlTemplate = parsedQuery.template
    output.sqlParams = parsedQuery.params as Record<string, unknown>
    const corrected = correctSqlTemplate(query, cragNames, parsedQuery.template, output.sqlParams)
    if (corrected) {
      output.queryType = 'sql'
      output.sqlTemplate = corrected.template
      output.sqlParams = corrected.params
      output.trace.query_parsing = {
        ...output.trace.query_parsing,
        sql_template_corrected: { from: parsedQuery.template ?? null, to: corrected.template },
      }
    }
    output.clarificationType = parsedQuery.clarification_type
    output.effectiveLlmModel = config.lightweight_model
  } else if (parsedQuery?.tool === 'hybrid') {
    output.queryType = 'hybrid'
    output.sqlParams = parsedQuery.params as Record<string, unknown>
    output.effectiveLlmModel = llmModel
  } else if (parsedQuery?.tool === 'multi_tool') {
    const mt = parsedQuery.multi_tool
    const validToolNames = toolRegistry
      .getValidToolNames()
      .filter((t) => t !== 'multi_tool' && t !== 'general_knowledge')
    if (mt?.steps && Array.isArray(mt.steps) && mt.steps.length > 0) {
      const validSteps = mt.steps
        .slice(0, 3)
        .filter((s) => s.tool && validToolNames.includes(s.tool))
      if (validSteps.length > 0) {
        output.queryType = 'multi-tool'
        output.multiToolPlan = {
          steps: validSteps.map((s) => ({
            tool: s.tool,
            purpose: s.purpose || '',
            query: s.query || query,
            params: s.params,
          })),
          execution_mode: mt.execution_mode === 'sequential' ? 'sequential' : 'parallel',
        }
      }
    }
    // validSteps 為空或無 steps → 留 complex
  } else {
    // regex 安全網
    if (PERSONAL_QUERY_PATTERN.test(query) && !RECOMMENDATION_PATTERN.test(query)) {
      output.queryType = 'sql'
      output.sqlTemplate = inferPersonalTemplate(query)
      output.sqlParams = {}
      output.effectiveLlmModel = config.lightweight_model
      output.trace.query_parsing = {
        ...output.trace.query_parsing,
        personal_query_fallback: true,
      }
    } else {
      const sqlOverride = inferSqlQuery(query, cragNames, areaNames)
      if (sqlOverride) {
        output.queryType = 'sql'
        output.sqlTemplate = sqlOverride.template
        output.sqlParams = sqlOverride.params
        output.effectiveLlmModel = config.lightweight_model
        output.trace.query_parsing = {
          ...output.trace.query_parsing,
          sql_query_fallback: true,
        }
      } else {
        output.queryType = parsedQuery?.query_type ?? 'complex'
        output.effectiveLlmModel = output.queryType === 'simple' ? config.simple_model : llmModel
      }
    }
  }

  // --- auto 模式 strategy_hint ---
  if (config.rag_strategy === 'auto' && parsedQuery) {
    const VALID_HINTS = ['baseline', 'agentic', 'plan-execute'] as const
    const raw = parsedQuery as unknown as Record<string, unknown>
    const rawHint = raw['strategy_hint']
    if (typeof rawHint === 'string' && (VALID_HINTS as readonly string[]).includes(rawHint)) {
      output.strategyHint = rawHint
    }
  }

  // --- retrievalMethod ---
  if (parsedQuery?.retrieval_method) {
    const VALID_METHODS = ['vector', 'bm25', 'hybrid'] as const
    if ((VALID_METHODS as readonly string[]).includes(parsedQuery.retrieval_method)) {
      output.retrievalMethod = parsedQuery.retrieval_method
    }
  }

  // --- 信心三層邏輯 ---
  const regexUsed =
    output.trace.query_parsing.personal_query_fallback ||
    output.trace.query_parsing.sql_query_fallback
  if (!regexUsed && output.queryType !== 'general-knowledge') {
    const confidence = output.toolConfidence
    if (confidence < config.tool_confidence_threshold) {
      const originalTool = parsedQuery?.tool
      output.queryType = 'general-knowledge'
      output.effectiveLlmModel = config.lightweight_model
      if (output.parsedQuery)
        output.parsedQuery = { ...output.parsedQuery, tool: 'general_knowledge' }
      output.trace.query_parsing = {
        ...output.trace.query_parsing,
        confidence_fallback: true,
        original_tool: originalTool,
      }
    } else if (confidence < 0.8) {
      output.fallbackEnabled = true
    }
  }

  applyUnknownPlaceGuard(output, query, [...cragNames, ...areaNames, ...regionNames], config)

  return output
}

// ---------------------------------------------------------------------------
// 未知地點防護：指名資料庫沒有的地點時，不讓 GK 路徑憑空回答路線 / 難度
// ---------------------------------------------------------------------------

function applyUnknownPlaceGuard(
  output: ParseQueryOutput,
  query: string,
  knownNames: string[],
  config: ParseQueryInput['config']
): void {
  const unknownPlace = detectUnknownPlace(query, knownNames)
  if (!unknownPlace) return

  const guardTrace: Record<string, unknown> = { place: unknownPlace }

  // 1) 已落到 GK（LLM 直接選或信心 fallback）→ 改走 search_crags，讓 RAG 回報「找不到」
  // 1b) 被判成缺岩場要反問（missing-crag；未標 type 時 text-to-sql 也當 missing-crag 回「哪個岩場」）：
  //     問題其實已指名地點，只是不在資料庫，反問沒有意義，同樣改走 search_crags 回報找不到。
  //     Clef 路徑在 router 內就會把「單一岩場模板 + 找不到岩場」判成 missing-crag，所以這條要排在它之後
  const missingCragWithPlace =
    output.queryType === 'clarification-needed' && output.clarificationType !== 'intent'
  if (output.queryType === 'general-knowledge' || missingCragWithPlace) {
    guardTrace.rerouted_from = missingCragWithPlace
      ? 'clarification-needed'
      : (output.parsedQuery?.tool ?? 'general_knowledge')
    output.sqlTemplate = undefined
    output.sqlParams = undefined
    output.clarificationType = undefined
    output.queryType = 'simple'
    output.effectiveLlmModel = config.simple_model
    const { template: _t, clarification_type: _c, ...rest } = output.parsedQuery ?? {}
    output.parsedQuery = {
      ...rest,
      tool: 'search_crags',
      query_type: 'simple',
      params: { crag_name: unknownPlace },
    }
    output.fallbackEnabled = false
  }

  // 2) 空結果時的備援工具若是 GK，也一併關掉，避免檢索空了又繞回 GK 編造
  if (output.alternativeTool === 'general_knowledge') {
    guardTrace.alternative_dropped = 'general_knowledge'
    output.alternativeTool = undefined
    output.fallbackEnabled = false
  }

  output.trace.query_parsing = {
    ...output.trace.query_parsing,
    unknown_place_guard: guardTrace,
  }
}
