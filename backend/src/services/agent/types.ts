import type { AISource, Env } from '../../types'
import type { LangfuseParent } from '../../utils/langfuse'
import type { AgentCache } from './cache'

// ---------------------------------------------------------------------------
// Model Configuration
// ---------------------------------------------------------------------------

export type ProviderName =
  | 'workers-ai'
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'openrouter'
  | 'opencode'
  | 'opencode-go'

export interface ModelConfig {
  provider: ProviderName
  model: string
  temperature?: number
  maxTokens?: number
  /**
   * 推理模型的 thinking 開關。orchestrator 預設 false：
   * GLM-4.7-flash thinking 預設開啟，在 1024 max_tokens 下會吃光預算讓正文為空。
   */
  thinking?: boolean
  /** 失敗時的備援配置（可鏈式） */
  fallback?: ModelConfig
}

/** 7 LLM 觸點，每個可獨立配置 provider + model */
export interface ModelMap {
  orchestrator: ModelConfig
  hyde: ModelConfig
  multiQuery: ModelConfig
  textToSql: ModelConfig
  rerank: ModelConfig
  judge: ModelConfig
  embedding: ModelConfig
}

// ---------------------------------------------------------------------------
// Token Tracking
// ---------------------------------------------------------------------------

export interface ModelTokenUsage {
  provider: ProviderName
  model: string
  inputTokens: number
  outputTokens: number
  calls: number
}

export interface TurnRecord {
  turn: number
  orchestratorUsage: { inputTokens: number; outputTokens: number }
  toolCalls: Array<{
    name: string
    latencyMs: number
    internalLLMTokens?: number
  }>
}

export interface TokenTracker {
  /** 記錄某 provider+model 的 token 用量 */
  record(provider: ProviderName, model: string, input: number, output: number): void
  /** 開始新的 turn 記錄 */
  startTurn(turn: number): void
  /** 記錄本 turn 的 orchestrator usage */
  recordOrchestratorUsage(input: number, output: number): void
  /** 記錄本 turn 的 tool call */
  recordToolCall(name: string, latencyMs: number, internalLLMTokens?: number): void
  /** 取得累計 input tokens */
  getTotalInputTokens(): number
  /** 取得累計 output tokens */
  getTotalOutputTokens(): number
  /** 取得累計總 tokens */
  getTotalTokens(): number
  /** 取得 per-model 統計 */
  getPerModelStats(): ModelTokenUsage[]
  /** 取得 per-turn 記錄 */
  getTurnRecords(): TurnRecord[]
}

// ---------------------------------------------------------------------------
// Tool System
// ---------------------------------------------------------------------------

export interface ToolResult {
  content: string
  /**
   * Structured metadata from tool execution.
   * Convention: `resultCount` = number of results returned.
   * `_trace` = pipeline-compatible trace object (embedding, retrieval, filter, text_to_sql keys)
   * for reuse by admin UI stage detail components.
   */
  metadata?: Record<string, unknown>
}

export type GoalBatchItem =
  | {
      operation_id: string
      action: 'create'
      title: string | null
      target: string | null
      goal_type: string | null
      target_date: string | null
      notes: string | null
    }
  | { operation_id: string; action: 'progress' | 'achieve'; goal_id: string }

export interface ToolContext {
  /** 只傳遞時間精度與明確指定的單一難度，不把原始對話交給工具。 */
  goalYearOnly?: boolean
  goalGrade?: string
  /** 只送往當前使用者的獨立 SSE 事件，不進入模型或追蹤紀錄。 */
  onDraft?: (draft: import('@nobodyclimb/schemas').GoalDraftCard) => Promise<void>
  /** 同一次送出的操作識別與本輪已使用的批次項目。 */
  draftOperations?: {
    prefix: string
    seen: Record<string, number>
    previousBatch?: Promise<GoalBatchItem[]>
  }
  env: Env
  userId: string | null
  locale: string
  models: ModelMap
  langfuseTrace?: LangfuseParent | null
  tracker: TokenTracker
  cache: AgentCache
  /** 當前已註冊的 tool 名稱列表（供 prompt() 跨 tool 組合提示） */
  availableTools: string[]
}

// ---------------------------------------------------------------------------
// Model Helpers
// ---------------------------------------------------------------------------

const SMALL_MODEL_KEYWORDS = ['8b', '7b', '3b', '1b', 'scout', 'mini', 'flash', 'haiku', 'nano']

/** 判斷 ModelConfig 是否為小模型（基於 model 名稱關鍵字） */
export function isSmallModel(config: ModelConfig): boolean {
  const name = config.model.toLowerCase()
  return SMALL_MODEL_KEYWORDS.some((kw) => name.includes(kw))
}

export interface Tool {
  /** 包裝成工具的子助理會直接呼叫這些工具，缺少任一必要權限時不可註冊。 */
  innerTools?: readonly string[]
  name: string
  tags: string[]
  alwaysLoad: boolean
  concurrencySafe: boolean
  maxResultChars: number
  /** Cache TTL（秒），0 表示不快取 */
  cacheTTL: number
  /**
   * 快取範圍。預設 'user'：依使用者分開快取，避免把 A 的個人資料回給 B。
   * 只有結果與登入者無關的公開資料工具才可設 'shared'（如路線搜尋、岩場、天氣）。
   */
  cacheScope?: 'user' | 'shared'
  parameters: Record<string, unknown>
  prompt(ctx: ToolContext): string
  execute(input: unknown, ctx: ToolContext): Promise<unknown>
  formatResult(raw: unknown): ToolResult
}

// ---------------------------------------------------------------------------
// Provider Tool-Use Response (unified format)
// ---------------------------------------------------------------------------

export interface ToolCall {
  id: string
  name: string
  input: unknown
}

export interface ToolUseResponse {
  content?: string
  /** 推理模型的思考內容；只供 trace，絕不可當作回答 */
  reasoning?: string
  toolCalls: ToolCall[]
  stopReason: 'tool_use' | 'end_turn'
  usage: { input: number; output: number }
}

export interface ChatWithToolsOptions {
  model?: string
  maxTokens?: number
  temperature?: number
  system?: string
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export interface ProgressEvent {
  type: 'progress'
  /** Tool call invocation id（對應 LLM 回傳的 tool_call.id，同名 tool 並行時以此區分） */
  id: string
  tool: string
  status: 'executing' | 'done'
  /** 呼叫參數（僅 executing 事件帶，前端 Tool 元件顯示用） */
  input?: unknown
  /** 工具回傳內容（僅 done 事件帶，已截斷至 PROGRESS_OUTPUT_MAX_CHARS，前端 Response 區顯示用） */
  output?: string
  /** 工具執行是否失敗（僅 done 事件帶） */
  is_error?: boolean
  /** 工具執行耗時（僅 done 事件帶） */
  duration_ms?: number
}

/** progress done 事件的 output 截斷長度（SSE 事件不宜過大） */
export const PROGRESS_OUTPUT_MAX_CHARS = 2000

/** 截斷 tool output 供 progress 事件使用 */
export function truncateProgressOutput(content: string): string {
  if (content.length <= PROGRESS_OUTPUT_MAX_CHARS) return content
  return `${content.slice(0, PROGRESS_OUTPUT_MAX_CHARS)}
…[已截斷，原始長度 ${content.length} 字元]`
}

export interface AgentOptions {
  query: string
  chatHistory?: Array<{ role: 'user' | 'assistant'; content: string }>
  systemPrompt: string
  maxTurns: number
  tokenBudget: number
  stream?: boolean
  onToken?: (token: string) => Promise<void>
  /**
   * 作廢已透過 onToken 推送的正文（前端清空串流累積的文字）。
   * 觸發時機：該輪推了前導文字後才發現要呼叫工具、正文被判定不是答案、或 LLM 呼叫重試。
   */
  onTokenReset?: () => Promise<void>
  onProgress?: (event: ProgressEvent) => Promise<void>
  /** client 中斷：停止後續 turn、工具與進行中的 LLM 呼叫 */
  signal?: AbortSignal
}

export interface ToolCallTrace {
  outcome?: 'success' | 'error' | 'rejected'
  name: string
  durationMs: number
  resultCount?: number
  cacheHit?: boolean
  /** Pipeline-compatible trace from tool (embedding, retrieval, filter, text_to_sql keys) */
  trace?: Record<string, unknown>
}

export interface AgentTurnTrace {
  turn: number
  llmDurationMs: number
  tools: ToolCallTrace[]
  provider: string
  model: string
  usedFallback: boolean
}

export interface SkillContextTrace {
  estimated_tokens: number
  entries: Array<{
    index: number
    mode: 'body' | 'summary' | 'omitted' | 'builtin'
    reason?: 'missing' | 'unavailable' | 'body_limit' | 'section_limit'
    omission?: 'summary_limit' | 'section_limit'
  }>
}

export interface AgentResult {
  routing?: import('./trace').RoutingTrace
  answer: string
  sources: Array<{
    /** 來源的真實 id，供下一輪追問找回文件 */
    id?: string
    title: string
    url: string
    excerpt?: string
    type?: AISource['type']
    latestVideoUrl?: string
  }>
  totalTokens: number
  turnCount: number
  toolCallCount: number
  perModelStats: ModelTokenUsage[]
  turnTraces?: AgentTurnTrace[]
  skillContext?: SkillContextTrace
  costUSD?: number
  costTWD?: number
  /** post_loop gate 攔下回答時的紀錄（回答已被換成 fallback 訊息），供 admin log 追查原因 */
  guard?: AgentGuardTrace
}

export interface AgentGuardTrace {
  /** HookBus 給的原因，格式 `<hook name>: <reason>`，例如 `output_guard: too_short` */
  reason: string
  /** 被攔下的原始回答長度（0 = 模型根本沒有正文，多半是 thinking 吃光預算） */
  original_answer_length: number
}
