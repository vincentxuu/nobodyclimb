import { OMIT_MISSING_FIELDS_RULE } from '../../utils/ai-prompts'
import { DEFAULT_SYSTEM_PROMPT_LEAKAGE_PATTERNS } from '../../utils/guardrails'
import type { PipelineConfig } from '../orchestrators/pipeline/types'
import { normalizeFallbackModel } from './model-fallback'

export const DEFAULT_TOP_K = 5
export const MIN_VECTOR_SCORE = 0.5
export const DEFAULT_LLM_MODEL = '@cf/zai-org/glm-5.3-flash'
export const DEFAULT_LIGHTWEIGHT_MODEL = '@cf/zai-org/glm-4.7-flash'

// 後台可設定的 RAG 策略白名單（Pipeline 模式用）。
// 必須與 apps/web/src/components/admin/ai-settings/sections.ts 的 rag_strategy options
// 及 ai-graph/index.ts 的 graphMap 一致，否則後台存的值會被靜默降回 baseline。
// 注意：'react' 已被 ai_mode = 'agent' 取代，讀到時由 config loader 向後相容處理。
export const RAG_STRATEGIES = [
  'baseline',
  'fast',
  'thorough',
  'corrective',
  'deep',
  'custom',
  'agentic',
  'plan-execute',
  'react', // 向後相容：舊資料可能仍有此值，config loader 會將其映射到 ai_mode = 'agent'
  'auto',
] as const
export type RagStrategy = (typeof RAG_STRATEGIES)[number]

export function num(v: string | undefined, fallback: number, min?: number, max?: number): number {
  const parsed = v !== undefined && v !== '' ? parseFloat(v) : NaN
  const result = Number.isNaN(parsed) ? fallback : parsed
  if (min !== undefined && result < min) return min
  if (max !== undefined && result > max) return max
  return result
}

export async function loadPipelineConfig(db: D1Database): Promise<PipelineConfig> {
  const rows = await db
    .prepare(`SELECT key, value FROM ai_config`)
    .all<{ key: string; value: string }>()
  const cfg: Record<string, string> = Object.fromEntries(rows.results.map((r) => [r.key, r.value]))
  return {
    // 模型
    llm_model: cfg['llm_model'] ?? DEFAULT_LLM_MODEL,
    simple_model: cfg['simple_model'] ?? DEFAULT_LIGHTWEIGHT_MODEL,
    lightweight_model: cfg['lightweight_model'] ?? DEFAULT_LIGHTWEIGHT_MODEL,
    // 主模型容量不足時的備援：不設定 = llama-4-scout；空字串或 none = 關閉
    fallback_model: normalizeFallbackModel(cfg['fallback_model']),
    // 搜尋與檢索
    max_results: num(cfg['max_results'], 5, 1, 20),
    list_response_limit: num(cfg['list_response_limit'], 10, 3, 50),
    merge_top_k: num(cfg['merge_top_k'], 10, 5, 50),
    min_rrf_score: num(cfg['min_rrf_score'], 0.005, 0, 1),
    min_rrf_score_filtered: num(cfg['min_rrf_score_filtered'], 0.002, 0, 1),
    min_vector_score: num(cfg['min_vector_score'], 0.5, 0, 1),
    // 排名與多樣性
    mmr_lambda: num(cfg['mmr_lambda'], 0.6, 0, 1),
    ...(() => {
      const rw = num(cfg['reranker_weight'], 0.7, 0, 1)
      const pw = num(cfg['popularity_weight'], 0.3, 0, 1)
      const total = rw + pw
      return total > 0
        ? { reranker_weight: rw / total, popularity_weight: pw / total }
        : { reranker_weight: 0.7, popularity_weight: 0.3 }
    })(),
    // Token 限制
    max_tokens_generation: num(cfg['max_tokens_generation'], 800, 200, 2000),
    max_tokens_gk: num(cfg['max_tokens_gk'], 600, 200, 2000),
    high_consumption_threshold: num(cfg['high_consumption_threshold'], 3000, 100, 10000),
    // 品質閾值
    groundedness_disclaimer_low: num(cfg['groundedness_disclaimer_low'], 0.6, 0, 1),
    groundedness_disclaimer_mid: num(cfg['groundedness_disclaimer_mid'], 0.8, 0, 1),
    groundedness_flag_threshold: num(cfg['groundedness_flag_threshold'], 0.5, 0, 1),
    // Judge
    judge_timeout_ms: num(cfg['judge_timeout_ms'], 8000, 1000, 30000),
    judge_context_truncate: num(cfg['judge_context_truncate'], 2000, 200, 5000),
    // 追問時上一輪回答的路線名稱多半落在 500 字後段，預設放寬避免被截掉
    assistant_history_truncate: num(cfg['assistant_history_truncate'], 1200, 100, 2000),
    judge_regen_quality_max: num(cfg['judge_regen_quality_max'], 2, 1, 3),
    // Self-reflection
    self_reflection_min_length: num(cfg['self_reflection_min_length'], 50, 10, 500),
    // 對話與快取
    chat_history_depth: num(cfg['chat_history_depth'], 6, 2, 20),
    // 追問改寫：有對話歷史且 query 含指代詞時，用輕量模型改寫成獨立問題再檢索（預設開）
    followup_rewrite_enabled: cfg['followup_rewrite_enabled'] !== '0',
    cache_ttl: num(cfg['cache_ttl'], 3600, 60, 86400),
    // 語義快取
    semantic_cache_enabled: cfg['semantic_cache_enabled'] === '1',
    semantic_cache_threshold: num(cfg['semantic_cache_threshold'], 0.95, 0.8, 1),
    // BM25 混合搜尋
    bm25_top_k: num(cfg['bm25_top_k'], 10, 5, 50),
    // Multi-Query Expansion
    multi_query_count: num(cfg['multi_query_count'], 3, 1, 5),
    // 防護設定
    max_output_length: num(cfg['max_output_length'], 3000, 500, 10000),
    system_prompt_leakage_patterns: (() => {
      try {
        if (cfg['system_prompt_leakage_patterns']) {
          const parsed = JSON.parse(cfg['system_prompt_leakage_patterns'])
          if (Array.isArray(parsed)) return parsed as string[]
        }
      } catch {
        /* fallback */
      }
      return DEFAULT_SYSTEM_PROMPT_LEAKAGE_PATTERNS
    })(),
    // 執行模式
    ai_mode: (() => {
      const v = cfg['ai_mode']
      // 向後相容：rag_strategy = react 等同 ai_mode = agent
      if (!v && cfg['rag_strategy'] === 'react') return 'agent' as const
      return v === 'agent' ? ('agent' as const) : ('pipeline' as const)
    })(),
    // RAG 策略（pipeline 模式用）
    rag_strategy: (() => {
      const v = cfg['rag_strategy'] ?? 'baseline'
      return (RAG_STRATEGIES as readonly string[]).includes(v) ? v : 'baseline'
    })(),
    agentic_max_steps: num(cfg['agentic_max_steps'], 3, 1, 5),
    agentic_min_docs_to_answer: num(cfg['agentic_min_docs_to_answer'], 3, 1, 10),
    agentic_min_quality_score: num(cfg['agentic_min_quality_score'], 0.012, 0, 1),
    // Plan-and-Execute 模式
    plan_execute_max_steps: num(cfg['plan_execute_max_steps'], 4, 2, 6),
    plan_execute_min_entities: num(cfg['plan_execute_min_entities'], 2, 2, 5),
    planning_timeout_ms: num(cfg['planning_timeout_ms'], 5000, 3000, 10000),
    synthesis_timeout_ms: num(cfg['synthesis_timeout_ms'], 8000, 5000, 15000),
    plan_step_timeout_ms: num(cfg['plan_step_timeout_ms'], 6000, 3000, 10000),
    adaptive_plan_enabled: cfg['adaptive_plan_enabled'] !== '0',
    // Pipeline 迴圈上限
    max_pipeline_loops: num(cfg['max_pipeline_loops'], 2, 1, 3),
    // Pipeline 超時
    pipeline_timeout_ms: num(cfg['pipeline_timeout_ms'], 40000, 10000, 45000),
    embedding_timeout_ms: num(cfg['embedding_timeout_ms'], 3000, 1000, 10000),
    search_timeout_ms: num(cfg['search_timeout_ms'], 4000, 1000, 10000),
    generation_timeout_ms: num(cfg['generation_timeout_ms'], 18000, 5000, 20000),
    hyde_timeout_ms: num(cfg['hyde_timeout_ms'], 5000, 2000, 10000),
    multi_query_timeout_ms: num(cfg['multi_query_timeout_ms'], 5000, 2000, 10000),
    // Circuit Breaker 熔斷器
    circuit_breaker_threshold: num(cfg['circuit_breaker_threshold'], 5, 1, 20),
    circuit_breaker_reset_ms: num(cfg['circuit_breaker_reset_ms'], 30000, 5000, 120000),
    // Personality Rerank
    personality_weight: num(cfg['personality_weight'], 0.15, 0, 1),
    personality_mode: (() => {
      const v = cfg['personality_mode'] ?? 'balanced'
      return v === 'anti_style' ? ('anti_style' as const) : ('balanced' as const)
    })(),
    personality_anti_ratio: num(cfg['personality_anti_ratio'], 0.4, 0, 1),
    personality_anti_retrieve_count: num(cfg['personality_anti_retrieve_count'], 10, 1, 50),
    // Reranker 閾值過濾
    reranker_relevance_threshold: num(cfg['reranker_relevance_threshold'], 0.3, 0, 1),
    reranker_min_keep: num(cfg['reranker_min_keep'], 2, 1, 20),
    // Tool Selection 信心
    tool_confidence_threshold: num(cfg['tool_confidence_threshold'], 0.7, 0, 1),
    // Tool selection 由誰做：llm（預設，TOOL_SELECTION_PROMPT）| clef | clef-flash（Clef 決策模型，見 core/clef-router.ts）
    router_model: (() => {
      const v = cfg['router_model']
      return v === 'clef' || v === 'clef-flash' ? v : ('llm' as const)
    })(),
    // Shadow judge：空字串（預設）= 關；clef | clef-flash = 原 judge 跑完後在 waitUntil 另跑 Clef judge，只送 Langfuse score
    judge_shadow_model: (() => {
      const v = cfg['judge_shadow_model']
      return v === 'clef' || v === 'clef-flash' ? v : ('' as const)
    })(),
    // 追問偵測由誰做：regex（預設，指代詞規則）| clef | clef-flash（見 core/clef-followup.ts）
    followup_model: (() => {
      const v = cfg['followup_model']
      return v === 'clef' || v === 'clef-flash' ? v : ('regex' as const)
    })(),
    // LangGraph 引擎
    use_langgraph_engine: cfg['use_langgraph_engine'] === '1',
    // RAG 工具預設開關（custom 模式用）
    rag_tools_default: {
      textNormalize: cfg['rag_tool_textNormalize'] !== '0',
      hyde: cfg['rag_tool_hyde'] !== '0',
      queryExpansion: cfg['rag_tool_queryExpansion'] !== '0',
      semanticRerank: cfg['rag_tool_semanticRerank'] !== '0',
      diversityFilter: cfg['rag_tool_diversityFilter'] !== '0',
      domainRerank: cfg['rag_tool_domainRerank'] !== '0',
      responseQualityJudge: cfg['rag_tool_responseQualityJudge'] !== '0',
      retrievalQualityJudge: cfg['rag_tool_retrievalQualityJudge'] === '1',
      generationRetry: cfg['rag_tool_generationRetry'] !== '0',
      queryRewrite: cfg['rag_tool_queryRewrite'] !== '0',
      contextCompression: cfg['rag_tool_contextCompression'] === '1',
      conversationMemory: cfg['rag_tool_conversationMemory'] !== '0',
    },
  }
}

// 驗證 DB prompt 是否包含所有必要變數，缺少則 fallback 到硬編碼預設
export function resolvePrompt(
  dbContent: string | undefined,
  fallback: string,
  requiredVars: string[]
): string {
  if (!dbContent) return fallback
  if (requiredVars.length > 0 && requiredVars.some((v) => !dbContent.includes(`{${v}}`))) {
    return fallback
  }
  return dbContent
}

// Prompt 載入：DB 優先 + 硬編碼 fallback
export async function loadPrompts(db: D1Database): Promise<Record<string, string>> {
  try {
    const rows = await db
      .prepare(`SELECT name, content FROM ai_prompts WHERE status = 'active'`)
      .all<{ name: string; content: string }>()
    const prompts = Object.fromEntries(rows.results.map((r) => [r.name, r.content]))
    // 0082、0083 已寫入 D1，僅修正舊版範例與禁令，不覆寫管理者的其他設定。
    for (const name of ['format_rules', 'sql_result_assembly_prompt']) {
      const content = prompts[name]
      if (!content) continue
      const cleaned = content
        .replace(/。(?:路線描述或比較說明|描述)。」/g, '。」')
        .replaceAll('，也不可照抄範例裡的「描述」「路線描述或比較說明」字樣', '')
      if (cleaned !== content) prompts[name] = cleaned + '\n\n' + OMIT_MISSING_FIELDS_RULE
    }
    return prompts
  } catch {
    return {}
  }
}
