/**
 * Clef router：用 Clef 一次問「工具 + 複雜度 + SQL 模板」，取代 tool-selection 的 LLM 呼叫
 *
 * 由 ai_config `router_model`（llm | clef | clef-flash）開關，預設 llm 不會走到這裡。
 * 離線評測（golden 59 題）：改良 criteria 的 Clef 86.4% vs llama 76.3%，p50 0.3s vs 2.8s；
 * 低信心升級給 llama 反而變差，所以只有 multi_tool / 失敗 / 逾時才退回 LLM。
 *
 * ParsedQuery 的組法：
 * - tool：Clef 選的工具；query_type：registry 的 queryType（search_routes / search_crags 用 Clef 的複雜度）
 * - params：沿用既有規則（inferSqlQuery、extractRouteFilters、岩場 / 區域 / 地區清單比對），不讓 Clef 填
 * - template：Clef 選的 SQL 模板（只在 search_sql 時使用）；需要路線名稱的模板規則補不出 route_name → 退回 LLM；
 *   LIST_ROUTES_AT_GRADE 一律改 LIST_ROUTES_BY_CRITERIA、只指定區域的無條件清單改走 search_routes（皆同 LLM prompt 規則）
 * - query_type：search_sql 固定 sql（缺岩場才是 clarification-needed），不看 Clef 的複雜度
 * - confidence 固定 1.0：信心 < 門檻改走 GK 的規則是為 LLM 自評分數設計的，不套在 Clef 路徑
 * - strategy_hint 固定 baseline：不採用 Clef 的策略判斷
 * 後續的 correctSqlTemplate、regex 安全網、未知地點防護（#467）都在 parseQuery 照常套用。
 */

import type { Env } from '../../types'
import { TOOL_SELECTION_PROMPT } from '../../utils/ai-prompts'
import type { LangfuseParent } from '../../utils/langfuse'
import { logGeneration } from '../../utils/langfuse'
import toolRegistry from '../orchestrators/tool-registry'
import {
  extractRouteFilters,
  inferSqlQuery,
  type ParsedQueryResult,
  SQL_COUNT_PATTERN,
} from '../tools/parse-query'
import { type ClefAnswer, type ClefModel, type ClefQuestion, runClef, topProbability } from './clef'

/** Clef 呼叫逾時（毫秒）；超過就退回 LLM，最壞情況比原本多等這麼久 */
export const CLEF_ROUTER_TIMEOUT_MS = 2000

/** SQL 模板判準（與離線評測 exp1c 相同） */
export const CLEF_SQL_TEMPLATE_CRITERIA: Record<string, string> = {
  COUNT_ROUTES_AT_CRAG: '計數：某岩場有幾條路線（可帶難度/類型條件）',
  LIST_ROUTES_BY_CRITERIA: '清單：某岩場依難度範圍或類型列出路線（需岩場）',
  LIST_ROUTES_AT_GRADE: '清單：某岩場特定單一難度（如 5.11b）的路線（需岩場）',
  ROUTE_INFO_LOOKUP: '單一路線資訊：XX 幾級、幾顆 bolt、長度',
  CRAG_INFO_LOOKUP: '單一岩場資訊：有幾個區域、難度範圍',
  RANK_CRAGS_BY_ROUTES: '跨岩場排名/統計：哪個岩場路線最多、各岩場幾條',
  GRADE_DISTRIBUTION: '某岩場各難度的分佈（各難度幾條、最難/最簡單的難度）',
  ROUTE_TYPE_DISTRIBUTION: '某岩場運攀/傳攀/抱石各幾條',
  ROUTE_FIRST_ASCENT: '路線首攀者（FA 是誰）',
  LIST_VIDEOS_FOR_ROUTE: '某條路線有哪些影片',
  ROUTES_WITH_VIDEOS: '哪些路線有影片',
  MY_ASCENT_COUNT: '使用者自己完攀了幾條',
  MY_ASCENT_BY_TYPE: '使用者自己 rp/os/flash 各幾條',
  MY_ASCENT_LIST: '使用者自己的完攀清單',
  MY_ASCENT_AT_CRAG: '使用者在某岩場的完攀',
  MY_ASCENT_BY_DATE: '使用者某段時間的完攀',
  MY_HIGHEST_GRADE: '使用者自己的最高難度',
  MY_RATED_ROUTES: '使用者評過星的路線',
}

/** 需要 route_name 的模板：規則抽不出路線名稱，交回 LLM */
const ROUTE_NAME_TEMPLATES = new Set([
  'ROUTE_INFO_LOOKUP',
  'ROUTE_FIRST_ASCENT',
  'LIST_VIDEOS_FOR_ROUTE',
])

/** 路線清單模板：問題指定岩場區域時改走 search_routes（SQL 沒有區域篩選） */
const LIST_TEMPLATES = new Set(['LIST_ROUTES_BY_CRITERIA', 'LIST_ROUTES_AT_GRADE'])

/** 需要單一岩場的模板：問題裡找不到岩場時比照 LLM 規則改成 clarification-needed（missing-crag） */
const SINGLE_CRAG_TEMPLATES = new Set([
  'COUNT_ROUTES_AT_CRAG',
  'LIST_ROUTES_BY_CRITERIA',
  'LIST_ROUTES_AT_GRADE',
  'CRAG_INFO_LOOKUP',
  'GRADE_DISTRIBUTION',
  'ROUTE_TYPE_DISTRIBUTION',
])

const COMPLEXITY_CRITERIA = {
  simple: '直接查詢特定岩場或路線的描述性資訊（如「墾丁的岩場類型」「龍洞怎麼去」「XX 路線在哪」）',
  complex:
    '需要比較、推薦、多條件分析或多個實體（如「比較台中幾個岩場的特色」「適合新手又風景好的路線」）',
}

export function buildClefRouterState(
  query: string,
  crags: string[],
  areas: string[],
  regions: string[]
): string {
  // 註：第一個「已知岩場」出現在規則第一行，所以實際只帶到「重要規則：- 若問題提及」。
  // 離線評測（golden 59 + holdout 20 + rc 96）帶完整規則反而少對 1 題，判準以 criteria 為主，維持原切法
  const rulesStart = TOOL_SELECTION_PROMPT.indexOf('重要規則：')
  const rulesEnd = TOOL_SELECTION_PROMPT.indexOf('已知岩場')
  return [
    'NobodyClimb 攀岩平台（台灣）的查詢路由。',
    TOOL_SELECTION_PROMPT.slice(rulesStart, rulesEnd).trim(),
    `已知岩場：${crags.join('、')}`,
    `已知區域：${areas.join('、')}`,
    `已知地區：${regions.join('、')}`,
    `使用者問題：${query}`,
  ].join('\n')
}

export function buildClefRouterQuestions(): Record<string, ClefQuestion> {
  return {
    tool: {
      type: 'choice',
      instructions: '根據使用者問題，選擇最合適的搜尋工具。',
      criteria: toolRegistry.clefCriteria(),
    },
    complexity: {
      type: 'choice',
      instructions: '這個問題需要多複雜的檢索？',
      criteria: COMPLEXITY_CRITERIA,
    },
    template: {
      type: 'choice',
      instructions: '若要用 SQL 查詢回答，選擇能回答這個問題的 SQL 模板',
      criteria: CLEF_SQL_TEMPLATE_CRITERIA,
    },
  }
}

/** 名單中出現在 query 裡的最長名稱（避免「龍洞」吃掉「龍洞南」之類的短名先命中） */
function longestMatch(query: string, names: string[]): string | undefined {
  return [...names].filter((n) => n && query.includes(n)).sort((a, b) => b.length - a.length)[0]
}

/** Clef 答案被規則改寫的紀錄（寫進 trace 的 query_parsing.clef.adjust，方便對照 Clef 原始選擇） */
export type ClefAdjust = { from: string; reason: 'area_list' | 'list_template' }

export type ClefRouteOutcome =
  | { kind: 'ok'; parsed: ParsedQueryResult; adjust?: ClefAdjust }
  | { kind: 'fallback'; reason: string }

/**
 * Clef 答案 → ParsedQuery（純函式，方便測試）。
 * 回傳 fallback 表示這題應交回 LLM（multi_tool、無效工具、需要 route_name 的模板）。
 */
export function buildParsedQueryFromClef(
  answers: Record<string, ClefAnswer>,
  query: string,
  crags: string[],
  areas: string[],
  regions: string[]
): ClefRouteOutcome {
  const tool = answers.tool?.choice
  if (!tool || !toolRegistry.getValidToolNames().includes(tool)) {
    return { kind: 'fallback', reason: 'invalid_tool' }
  }
  if (tool === 'multi_tool') return { kind: 'fallback', reason: 'multi_tool' }

  const cragName = longestMatch(query, crags)
  const areaName = longestMatch(query, areas)
  const region = longestMatch(query, regions)
  const filters = extractRouteFilters(query)
  const base = {
    confidence: 1.0,
    strategy_hint: 'baseline',
  }

  if (tool === 'general_knowledge') {
    return {
      kind: 'ok',
      parsed: { ...base, tool, query_type: 'general-knowledge', params: {} },
    }
  }

  if (tool === 'search_sql') {
    let template = answers.template?.choice
    let adjust: ClefAdjust | undefined
    if (!template || !(template in CLEF_SQL_TEMPLATE_CRITERIA)) {
      return { kind: 'fallback', reason: 'invalid_template' }
    }
    if (ROUTE_NAME_TEMPLATES.has(template)) {
      return { kind: 'fallback', reason: 'route_name_template' }
    }
    // 只指定岩場區域、沒有難度 / 類型條件的路線清單（「龍洞鐘塔有哪些路線」）：SQL 模板沒有區域篩選，
    // 會退化成整個岩場不分條件的清單，比照 LLM 規則改走 search_routes（filter-build 有 area 篩選）。
    // 有難度 / 類型條件（「關子嶺終極岩有哪些 5.12 以上的路線」）或計數題維持 SQL
    if (
      LIST_TEMPLATES.has(template) &&
      areaName &&
      Object.keys(filters).length === 0 &&
      !SQL_COUNT_PATTERN.test(query)
    ) {
      const routeParams: Record<string, unknown> = { area_name: areaName }
      if (cragName) routeParams.crag_name = cragName
      return {
        kind: 'ok',
        parsed: {
          ...base,
          tool: 'search_routes',
          query_type: 'simple',
          params: routeParams,
        },
        adjust: { from: `search_sql:${template}`, reason: 'area_list' },
      }
    }
    // 岩場內依難度 / 類型列路線一律用 LIST_ROUTES_BY_CRITERIA（同 LLM prompt 規則）：
    // 它同時支援單一難度、基礎難度（5.10 → 5.10a–d）、範圍與類型，不必非得有精確 grade
    if (template === 'LIST_ROUTES_AT_GRADE') {
      template = 'LIST_ROUTES_BY_CRITERIA'
      adjust = { from: 'LIST_ROUTES_AT_GRADE', reason: 'list_template' }
    }
    let params: Record<string, unknown>
    const inferred = inferSqlQuery(query, crags, areas)
    if (template === 'RANK_CRAGS_BY_ROUTES') {
      params = { ...filters, limit: 20 }
    } else if (template.startsWith('MY_')) {
      params = template === 'MY_ASCENT_AT_CRAG' && cragName ? { crag_name: cragName } : {}
    } else if (inferred?.params.crag_name) {
      params = inferred.params
    } else {
      params = { ...(cragName ? { crag_name: cragName } : {}), ...filters }
    }
    // 跨岩場統計（「各岩場…幾條」）不算缺岩場：parseQuery 的 correctSqlTemplate 會改成 RANK_CRAGS_BY_ROUTES
    const missingCrag =
      SINGLE_CRAG_TEMPLATES.has(template) &&
      !params.crag_name &&
      inferred?.template !== 'RANK_CRAGS_BY_ROUTES'
    return {
      kind: 'ok',
      parsed: {
        ...base,
        tool,
        query_type: missingCrag ? 'clarification-needed' : 'sql',
        template,
        params,
        ...(missingCrag ? { clarification_type: 'missing-crag' } : {}),
      },
      ...(adjust ? { adjust } : {}),
    }
  }

  // search_routes / search_crags / hybrid：只帶問題裡明確出現的條件
  const params: Record<string, unknown> = {}
  if (cragName) params.crag_name = cragName
  if (region && !cragName) params.region = region
  if (tool === 'search_crags') {
    return {
      kind: 'ok',
      parsed: {
        ...base,
        tool,
        query_type: answers.complexity?.choice === 'complex' ? 'complex' : 'simple',
        params,
      },
    }
  }
  if (areaName) params.area_name = areaName
  Object.assign(params, filters)
  if (tool === 'hybrid') {
    return { kind: 'ok', parsed: { ...base, tool, query_type: 'hybrid', params } }
  }
  const registryType = toolRegistry.get(tool)?.queryType ?? 'simple'
  const complexity = answers.complexity?.choice
  return {
    kind: 'ok',
    parsed: {
      ...base,
      tool,
      query_type: complexity === 'simple' || complexity === 'complex' ? complexity : registryType,
      params,
    },
  }
}

export type ClefRouterMeta = {
  model: ClefModel
  latency_ms: number
  tool?: string
  tool_top_prob?: number | null
  complexity?: string
  template?: string
  template_top_prob?: number | null
  input_tokens?: number
  error?: string
  /** 規則改寫了 Clef 的選擇（區域清單改 search_routes、LIST_ROUTES_AT_GRADE 改 BY_CRITERIA） */
  adjust?: ClefAdjust
}

/**
 * 呼叫 Clef 並組出 ParsedQuery；任何失敗都回傳 result=null + fallbackReason，由 parseQuery 退回 LLM。
 */
export async function routeWithClef(
  env: Env,
  query: string,
  model: ClefModel,
  crags: string[],
  areas: string[],
  regions: string[],
  opts: { timeoutMs?: number } = {},
  langfuseParent?: LangfuseParent | null
): Promise<{ result: ParsedQueryResult | null; fallbackReason?: string; meta: ClefRouterMeta }> {
  const startedAt = new Date()
  const state = buildClefRouterState(query, crags, areas, regions)
  const questions = buildClefRouterQuestions()
  try {
    const res = await runClef(
      env,
      model,
      state,
      questions,
      opts.timeoutMs ?? CLEF_ROUTER_TIMEOUT_MS
    )
    const meta: ClefRouterMeta = {
      model,
      latency_ms: res.latencyMs,
      tool: res.answers.tool?.choice,
      tool_top_prob: topProbability(res.answers.tool),
      complexity: res.answers.complexity?.choice,
      template: res.answers.template?.choice,
      template_top_prob: topProbability(res.answers.template),
      input_tokens: res.usage?.input_tokens ?? res.usage?.prompt_tokens,
    }
    logGeneration(langfuseParent ?? null, {
      name: 'tool-selection-clef',
      startTime: startedAt,
      model: `@cf/cloudflare/${model}`,
      input: { state, questions: Object.keys(questions) },
      output: JSON.stringify(res.answers).slice(0, 2000),
      usage: meta.input_tokens ? { promptTokens: meta.input_tokens } : undefined,
      metadata: { ...meta },
    })
    const outcome = buildParsedQueryFromClef(res.answers, query, crags, areas, regions)
    if (outcome.kind === 'fallback') return { result: null, fallbackReason: outcome.reason, meta }
    if (outcome.adjust) meta.adjust = outcome.adjust
    return { result: outcome.parsed, meta }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const isTimeout = err instanceof Error && err.name === 'ClefTimeoutError'
    const meta: ClefRouterMeta = {
      model,
      latency_ms: Date.now() - startedAt.getTime(),
      error: message.slice(0, 200),
    }
    logGeneration(langfuseParent ?? null, {
      name: 'tool-selection-clef',
      startTime: startedAt,
      model: `@cf/cloudflare/${model}`,
      input: { state, questions: Object.keys(questions) },
      level: 'WARNING',
      metadata: { ...meta },
    })
    return { result: null, fallbackReason: isTimeout ? 'timeout' : 'error', meta }
  }
}
