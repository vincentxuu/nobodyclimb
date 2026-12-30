import { AI_LOCALES } from '@nobodyclimb/types'
import { z } from 'zod'
import type { AIAskResponse, AISource, AiLocale, Env } from '../../types'
import { hasPrivateText } from '../../utils/ai-privacy'
import type { SafetyRule } from '../agent/safety'

// 回答格式或引用規則不相容時遞增。KV 與語意索引同步切換，舊回答由原 TTL 到期。
// v5 可能含共用工具快取的跨帳號資料，v6 尚未套用本版隱私過濾。
const ANSWER_CACHE_VERSION = 'v7'
export const ANSWER_CACHE_PREFIX = `ai:ask:${ANSWER_CACHE_VERSION}:`
const SEMANTIC_CACHE_TYPE = `query_cache:${ANSWER_CACHE_VERSION}`

// 只有匿名、無歷史的單輪問題可進入語意索引。即使索引指向同版本的私人鍵也不能讀取。
function anonymousLocale(key: unknown): AiLocale | null {
  if (typeof key !== 'string' || !key.startsWith(ANSWER_CACHE_PREFIX)) return null
  const match = /^[a-z0-9]+(?::l([a-zA-Z-]+))?$/.exec(key.slice(ANSWER_CACHE_PREFIX.length))
  if (!match) return null
  if (!match[1]) return 'zh'
  // 預設繁中沒有後綴，不接受其他非標準鍵。
  return AI_LOCALES.find((locale) => locale !== 'zh' && locale === match[1]) ?? null
}

// 語義快取查詢：用 queryVector 在 VECTOR_INDEX 比對近似問題，命中時回傳快取回應
export async function checkSemanticCache(
  env: Env,
  queryVector: number[],
  threshold: number,
  locale: AiLocale = 'zh'
): Promise<AIAskResponse | null> {
  try {
    const result = await env.VECTOR_INDEX.query(queryVector, {
      topK: 1,
      returnMetadata: 'all',
      filter: { type: { $eq: `${SEMANTIC_CACHE_TYPE}:${locale}` } },
    })
    const top = result.matches[0]
    if (!top || top.score < threshold) return null
    const cacheKey = top.metadata?.cache_key as string | undefined
    if (!cacheKey || anonymousLocale(cacheKey) !== locale) return null
    const cached = await env.CACHE.get(cacheKey)
    if (!cached) return null
    return JSON.parse(cached) as AIAskResponse
  } catch {
    return null
  }
}

// 語義快取寫入：將 queryVector 寫入 VECTOR_INDEX，metadata 記錄對應的 KV cache key
export async function storeSemanticCache(
  env: Env,
  vectorId: string,
  queryVector: number[],
  cacheKey: string
): Promise<void> {
  const locale = anonymousLocale(cacheKey)
  if (!locale) return
  try {
    await env.VECTOR_INDEX.upsert([
      {
        id: `${vectorId}:${locale}`,
        values: queryVector,
        metadata: { type: `${SEMANTIC_CACHE_TYPE}:${locale}`, cache_key: cacheKey },
      },
    ])
  } catch {
    // 靜默忽略，不影響主流程
  }
}

// 生成查詢快取鍵（簡單雜湊）
export function hashQuery(query: string): string {
  let hash = 0
  for (let i = 0; i < query.length; i++) {
    const char = query.charCodeAt(i)
    hash = (hash << 5) - hash + char
    hash = hash & hash // 轉為 32-bit integer
  }
  return Math.abs(hash).toString(36)
}

// 只允許固定分類與非負整數。各段獨立驗證，排除未定義欄位，避免外部工具、個人技能和例外訊息帶入原文。
const metric = z.number().int().nonnegative().safe()
const privateSkills = z.object({
  estimated_tokens: metric,
  entries: z.array(
    z.object({
      index: metric,
      mode: z.enum(['body', 'summary', 'omitted', 'builtin']),
      reason: z.enum(['missing', 'unavailable', 'body_limit', 'section_limit']).optional(),
      omission: z.enum(['summary_limit', 'section_limit']).optional(),
    })
  ),
})
const goalTools = ['list_goals', 'draft_goal_change'] as const

// 保留內建目標操作及技能位置，區分「未載入」與「載入但未呼叫」。不保存其他名稱或工具參數。
function privateGoalRouting(routing: { skills?: unknown; tools?: unknown }) {
  const available = routing.tools
  const tools = Array.isArray(available)
    ? goalTools.filter((name) => available.includes(name))
    : undefined
  const skills =
    Array.isArray(routing.skills) && routing.skills.includes('goals')
      ? routing.skills.map((name) => (name === 'goals' ? 'goals' : ''))
      : undefined
  return skills || tools?.length ? { skills, tools } : {}
}

const privateTurns = z.array(
  z
    .object({
      turn: metric,
      llmDurationMs: metric,
      usedFallback: z.boolean(),
      tools: z.array(
        z.object({
          name: z
            .string()
            .transform((name) => goalTools.find((known) => known === name) ?? 'redacted'),
          durationMs: metric,
          outcome: z.enum(['success', 'error', 'rejected']).optional(),
          cacheHit: z.boolean().optional(),
        })
      ),
    })
    .transform((turn) => ({ ...turn, provider: 'redacted', model: 'redacted' }))
)
// 僅保留分類器實際選擇的公開類別，不複製參數、提示詞或工具輸出。
const privateQueryParsing = z.object({
  tool: z.enum([
    'search_routes',
    'search_crags',
    'general_knowledge',
    'search_sql',
    'hybrid',
    'multi_tool',
  ]),
})
const privateGuard = z.object({
  reason: z.enum([
    'too_short',
    'empty_route_results',
    'tool_call_leak',
    'thinking_leak',
    'repetition',
    'replaced',
    'denied',
  ]),
  original_answer_length: metric,
})

function redactedTrace(
  raw?: string,
  blocked?: { reason: SafetyRule; original_answer_length: number }
) {
  const marker = JSON.stringify({ redacted: true, guard: blocked })
  if (!raw) return marker
  try {
    const trace = JSON.parse(raw)
    if (trace?.strategy !== 'agent') {
      const parsing = privateQueryParsing.safeParse(trace?.query_parsing)
      return parsing.success
        ? JSON.stringify({ redacted: true, guard: blocked, query_parsing: parsing.data })
        : marker
    }
    if (!Array.isArray(trace.drafts)) return marker
    const drafts = trace.drafts.flatMap((event: unknown) => {
      if (
        !event ||
        typeof event !== 'object' ||
        !('module' in event) ||
        event.module !== 'goals' ||
        !('draft_id' in event) ||
        typeof event.draft_id !== 'string' ||
        !/^[a-f0-9]{32}$/.test(event.draft_id) ||
        !('delivery' in event) ||
        (event.delivery !== 'queued' && event.delivery !== 'failed')
      )
        return []
      return [
        {
          module: 'goals',
          draft_id: event.draft_id,
          delivery: blocked && event.delivery === 'queued' ? 'blocked' : event.delivery,
        },
      ]
    })
    const path = trace.routing?.path
    return JSON.stringify({
      strategy: 'agent',
      redacted: true,
      skill_context: privateSkills.safeParse(trace.skill_context).data,
      turn_traces: privateTurns.safeParse(trace.turn_traces).data,
      guard: blocked ?? privateGuard.safeParse(trace.guard).data,
      drafts,
      routing: ['greeting', 'system', 'privacy', 'general_knowledge', 'direct', 'loop'].includes(
        path
      )
        ? { path, ...privateGoalRouting(trace.routing) }
        : undefined,
      turn_count: Number.isSafeInteger(trace.turn_count) ? trace.turn_count : undefined,
      tool_call_count: Number.isSafeInteger(trace.tool_call_count)
        ? trace.tool_call_count
        : undefined,
    })
  } catch {
    return marker
  }
}

// 記錄查詢日誌，回傳 query_id
export async function logQuery(
  db: D1Database,
  params: {
    userId: string | null
    query: string
    response: string
    sources: AISource[]
    latencyMs: number
    tokenCount: number | null
    groundednessScore?: number | null
    autoScore?: number | null
    embeddingMs?: number | null
    retrievalMs?: number | null
    generationMs?: number | null
    queryType?: string | null
    modelUsed?: string | null
    retrievalScore?: number | null
    selfReflectionTriggered?: number | null
    isHighConsumption?: boolean
    cacheHit?: boolean
    hydeTriggered?: boolean
    privateContext?: boolean
    pipelineTrace?: string
  },
  blockedBy?: SafetyRule | null
): Promise<string> {
  const id = crypto.randomUUID()
  try {
    const sources = JSON.stringify(params.sources)
    const guard = blockedBy
      ? { reason: blockedBy, original_answer_length: params.response.length }
      : undefined
    const redact =
      guard ||
      params.privateContext ||
      [params.query, params.response, sources, params.pipelineTrace ?? ''].some(hasPrivateText)
    await db
      .prepare(`
      INSERT INTO ai_query_logs (id, user_id, query, response, sources, latency_ms, token_count, groundedness_score, auto_score, embedding_ms, retrieval_ms, generation_ms, query_type, model_used, retrieval_score, self_reflection_triggered, is_high_consumption, cache_hit, hyde_triggered, pipeline_trace)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
      .bind(
        id,
        params.userId,
        redact ? '[redacted]' : params.query,
        redact ? '[redacted]' : params.response,
        redact ? '[]' : sources,
        params.latencyMs,
        params.tokenCount,
        params.groundednessScore ?? null,
        params.autoScore ?? null,
        params.embeddingMs ?? null,
        params.retrievalMs ?? null,
        params.generationMs ?? null,
        params.queryType ?? null,
        params.modelUsed ?? null,
        params.retrievalScore ?? null,
        params.selfReflectionTriggered ?? 0,
        params.isHighConsumption ? 1 : 0,
        params.cacheHit ? 1 : 0,
        params.hydeTriggered ? 1 : 0,
        redact ? redactedTrace(params.pipelineTrace, guard) : (params.pipelineTrace ?? null)
      )
      .run()
  } catch (error) {
    console.error('Failed to log AI query:', error)
  }
  return id
}

// 將低品質回應寫入審核佇列
export async function flagResponse(
  db: D1Database,
  queryLogId: string,
  reason: 'low_groundedness' | 'low_feedback' | 'score_discrepancy'
): Promise<void> {
  try {
    await db
      .prepare(`
      INSERT OR IGNORE INTO ai_flagged_responses (id, query_log_id, flag_reason)
      VALUES (?, ?, ?)
    `)
      .bind(crypto.randomUUID(), queryLogId, reason)
      .run()
  } catch (error) {
    console.error('Failed to flag response:', error)
  }
}
