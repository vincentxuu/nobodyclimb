import { getMemoriesSummary } from '../repositories/memory'
import {
  AIAskRequest,
  AIAskResponse,
  AIChatMessage,
  AIDocument,
  AISearchRequest,
  AISource,
  AiLocale,
  Env,
  ParsedQuery,
} from '../types'
import { canCacheAnswer, privateTurn } from '../utils/ai-privacy'
import {
  AGENTIC_DECISION_PROMPT,
  buildGeneralKnowledgePrompt,
  HYDE_PROMPT,
  JUDGE_PROMPT,
  MULTI_QUERY_EXPANSION_PROMPT,
  PLANNING_PROMPT,
  QUERY_TEMPLATE,
  SQL_RESULT_ASSEMBLY_PROMPT,
  SYNTHESIS_PROMPT,
  SYSTEM_PROMPT,
  TOOL_SELECTION_PROMPT,
} from '../utils/ai-prompts'
import { CircuitBreaker } from '../utils/circuit-breaker'
import type { LangfuseParent } from '../utils/langfuse'
import {
  createLangfuseClient,
  createTrace,
  flushLangfuse,
  settleBackgroundWork,
} from '../utils/langfuse'
import { toTraditionalChinese } from '../utils/opencc'
import { TimeoutError, withTimeout } from '../utils/timeout'
import { goalDraftNotice } from './agent/grade-request'
import { type SafetyRule, safetyOutputText } from './agent/safety'
import { agentTrace, trackDraftDelivery } from './agent/trace'
import type { ProgressEvent } from './agent/types'
import {
  ANSWER_CACHE_PREFIX,
  checkSemanticCache,
  flagResponse,
  hashQuery,
  logQuery,
  storeSemanticCache,
} from './core/cache-log'
import { type ClefModel, isClefModel } from './core/clef'
import { detectFollowUp, type FollowupDecision, parseFollowupModel } from './core/clef-followup'
import { type ClefGuardrailTrace, logClefGuardrailScores } from './core/clef-guardrail'
import { runClefJudgeShadow } from './core/clef-judge'
import { routeWithClef } from './core/clef-router'
import { DEFAULT_TOP_K, loadPipelineConfig, loadPrompts, resolvePrompt } from './core/config'
import {
  buildCarryOverContext,
  buildCarryOverSummary,
  findPreviousTurnSources,
  isFollowUpQuery,
  loadCarryOverDocuments,
  rewriteFollowUpQuery,
} from './core/conversation-context'
import {
  buildExcerpt,
  buildUrl,
  extractTitle,
  getDocuments,
  injectRouteLinks,
  normalizeResponseFormat,
} from './core/documents'
import { EmbeddingService } from './core/embedding'
import { buildFilter, buildFiltersFromParsed } from './core/filters'
import {
  generateHyDE,
  generateMultipleQueries,
  parseQueryWithLLM,
  runJudge,
  streamLLMGeneration,
} from './core/llm'
import {
  extractGradeFilter,
  extractLocationFilter,
  extractRouteReference,
  extractRouteReferences,
  extractTypeFilter,
  hasSimilarRouteIntent,
  isContextDependentQuery,
  similarGradeRange,
} from './core/nlp'
import { executePlan, planQuery, synthesize } from './core/plan-execute'
import { limitRouteRecommendations } from './core/recommendation-count'
import { agenticRetrieve, applyMMR, mergeResults, searchBM25 } from './core/retrieval'
import { enrichRouteSources } from './core/route-details'
import type { SearchResult } from './core/types'
import { goalCardEvent } from './domain/goal-card-response'
import {
  buildAscentContext,
  estimateAbilityLevel,
  getRecentAscents,
} from './domain/personalization'
import { runAIGraph } from './orchestrators/ai-graph'
import { createPipelineContext } from './orchestrators/pipeline/context'
import { PipelineEngine } from './orchestrators/pipeline/engine'
import type {
  AgenticStepTrace,
  PipelineConfig,
  StageTokenUsage,
} from './orchestrators/pipeline/types'
import { isAssistantVoiceQuestion, parseSuggestedQuestions } from './orchestrators/pipeline/utils'
import { routeAlternatives } from './orchestrators/route-alternatives'

/** ask() 的串流控制選項 */
export interface AskStreamOptions {
  onDraft?: import('./agent/types').ToolContext['onDraft']
  /** client 中斷訊號（SSE 連線關閉） */
  signal?: AbortSignal
  /** 作廢已推送的 token（agent 該輪改為呼叫工具、或 LLM 呼叫重試時） */
  onTokenReset?: () => Promise<void>
}

/** QueryService 從 pipeline context 讀的欄位（Langfuse parent、shadow judge 開關、waitUntil） */
interface QueryServicePipelineCtx {
  currentLfSpan?: import('../utils/langfuse').LangfuseSpanClient | null
  langfuseTrace?: import('../utils/langfuse').LangfuseTraceClient | null
  pipelineConfig?: { judge_shadow_model?: string }
  waitUntilCtx?: { waitUntil(promise: Promise<unknown>): void }
}

export class QueryService {
  private embeddingService: EmbeddingService

  private _pipelineCtx: QueryServicePipelineCtx | null = null

  setPipelineCtx(pipelineCtx: QueryServicePipelineCtx): void {
    this._pipelineCtx = pipelineCtx
  }

  private get langfuseParent(): LangfuseParent | null {
    return this._pipelineCtx?.currentLfSpan ?? this._pipelineCtx?.langfuseTrace ?? null
  }

  private lastTokenCount: number | null = null
  private lastTraceId: string | null = null

  private outputBlocked = false

  constructor(
    private env: Env,
    private readonly beforeStorage?: (output: string) => Promise<SafetyRule | null>
  ) {
    this.embeddingService = new EmbeddingService(env)
  }

  // 所有生成及快取路徑都在這裡補齊來源。只有繁中介面需要轉換字形。
  private async finalizeResponse(
    response: AIAskResponse,
    query: string,
    locale?: AiLocale
  ): Promise<AIAskResponse> {
    const sources = await enrichRouteSources(this.env.DB, response.sources)
    const linked = injectRouteLinks(response.answer, sources, { existingLinksOnly: true })
    const answer = limitRouteRecommendations(linked, query, sources)
    const traditional = (locale ?? 'zh') === 'zh'
    return {
      ...response,
      sources,
      answer: normalizeResponseFormat(traditional ? toTraditionalChinese(answer) : answer),
      suggested_questions: traditional
        ? response.suggested_questions.map(toTraditionalChinese)
        : response.suggested_questions,
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Pipeline-based RAG 流程
  // ──────────────────────────────────────────────────────────────────────────
  async ask(
    request: AIAskRequest,
    userId?: string,
    ctx?: { waitUntil(promise: Promise<unknown>): void },
    onToken?: (token: string) => Promise<void>,
    extraTrace?: Record<string, unknown>,
    onProgress?: (event: ProgressEvent) => Promise<void>,
    streamOpts?: AskStreamOptions
  ): Promise<AIAskResponse> {
    const streamingMode = !!onToken
    const { query, chat_history } = request
    const privateContext = privateTurn(query, chat_history)
    this.outputBlocked = false
    let no_cache = request.no_cache || privateContext

    // 換批依整段對話排除已展示的路線，不能用只有最近六則訊息的快取鍵。
    const started = Date.now()
    const alternatives = await routeAlternatives(this.env.DB, request, userId)
    if (alternatives) {
      const { answer, sources, trace } = alternatives
      const queryId = await this.logQuery({
        userId: userId ?? null,
        query,
        response: answer,
        privateContext,
        sources,
        latencyMs: Date.now() - started,
        tokenCount: 0,
        queryType: 'sql',
        modelUsed: 'sql',
        pipelineTrace: JSON.stringify({ ...extraTrace, route_alternatives: trace }),
      })
      return this.finalizeResponse(
        {
          answer,
          sources,
          query_id: queryId,
          query_route: 'sql',
          suggested_questions: [],
        },
        query,
        request.locale
      )
    }

    // 對話歷史
    const recentHistory: AIChatMessage[] = chat_history ? chat_history.slice(-6) : []
    const historyHash =
      recentHistory.length > 0
        ? `:h${this.hashQuery(recentHistory.map((m) => m.content).join('|'))}`
        : ''

    // 個人化 context
    let memorySummary: string | null = null
    let ascentContext: string | null = null
    let abilityLevel: number | null = null
    let personalityType: string | null = null
    if (userId) {
      const [memories, ascents, ptRow] = await Promise.all([
        getMemoriesSummary(userId, this.env.DB),
        getRecentAscents(userId, this.env.DB),
        this.env.DB.prepare(
          'SELECT personality_type, EXISTS(SELECT 1 FROM user_goals WHERE user_id = users.id) AS has_goals FROM users WHERE id = ?'
        )
          .bind(userId)
          .first<{ personality_type: string | null; has_goals: number }>(),
      ])
      memorySummary = memories
      ascentContext = buildAscentContext(ascents)
      abilityLevel = estimateAbilityLevel(ascents)
      personalityType = ptRow?.personality_type ?? null
      // 進度或達成狀態可能隨時改變，教練與主動提示都會使用目標。
      if (ptRow?.has_goals) {
        no_cache = true
        request = { ...request, no_cache: true }
      }
    }

    // 快取鍵
    const personalizedContext = [memorySummary, ascentContext].filter(Boolean).join('|')
    const personalizedHash = personalizedContext ? `:p${this.hashQuery(personalizedContext)}` : ''
    const userPrefix = userId ? `${userId}:g0:${streamOpts?.onDraft ? 'cards:' : ''}` : ''
    // 除預設繁中外，快取鍵加 locale 後綴，避免跨語系誤用。
    const localeSuffix = request.locale && request.locale !== 'zh' ? `:l${request.locale}` : ''
    const cacheKey = `${ANSWER_CACHE_PREFIX}${userPrefix}${this.hashQuery(query)}${historyHash}${personalizedHash}${localeSuffix}`
    const startTime = Date.now()

    // KV 快取前置檢查
    if (!no_cache) {
      const cached = await this.env.CACHE.get(cacheKey)
      if (cached) {
        this.logQuery({
          userId: userId ?? null,
          query,
          response: '',
          sources: [],
          latencyMs: Date.now() - startTime,
          tokenCount: 0,
          cacheHit: true,
          pipelineTrace: JSON.stringify({ cache: { type: 'kv' } }),
        }).catch(() => {})
        return this.finalizeResponse(JSON.parse(cached) as AIAskResponse, query, request.locale)
      }
    }

    const isAnonymousNoHistory = !userId && recentHistory.length === 0 && !no_cache

    // 追問偵測：有對話歷史且 query 含指代詞（這些／其中／哪一條…）
    // ai_config followup_model = clef | clef-flash 時改由 Clef 判斷（core/clef-followup.ts），
    // 失敗或逾時退回 regex。regex 命中時照舊立刻找上一輪來源，Clef 結果出來再決定要不要用；
    // regex 沒命中、Clef 判為追問時才補查。預設 regex 時行為與原本相同。
    const regexFollowUp = isFollowUpQuery(query, recentHistory)
    const pipelineCfgPromise = loadPipelineConfig(this.env.DB)
    const followupDecisionPromise: Promise<FollowupDecision> =
      recentHistory.length === 0
        ? Promise.resolve({
            isFollowUp: false,
            detector: 'regex',
            configured: 'regex',
            regex: false,
          })
        : pipelineCfgPromise.then(
            (cfg) =>
              detectFollowUp({
                env: this.env,
                model: parseFollowupModel(cfg.followup_model),
                query,
                recentHistory,
                assistantTruncate: cfg.assistant_history_truncate,
              }),
            () => ({
              isFollowUp: regexFollowUp,
              detector: 'regex' as const,
              configured: 'regex' as const,
              regex: regexFollowUp,
            })
          )
    const earlySourcesPromise = regexFollowUp
      ? findPreviousTurnSources(this.env.DB, userId, recentHistory)
      : null
    const previousSourcesPromise = followupDecisionPromise.then((d) =>
      d.isFollowUp
        ? (earlySourcesPromise ?? findPreviousTurnSources(this.env.DB, userId, recentHistory))
        : ([] as AISource[])
    )

    // 批次讀取 pipeline 設定 + 提前 embed query + prompts + 追問時找回上一輪來源
    const [pipelineCfg, earlyQueryVector, dbPrompts, previousSources, followupDecision] =
      await Promise.all([
        pipelineCfgPromise,
        isAnonymousNoHistory
          ? this.embeddingService.embed(query)
          : Promise.resolve(null as number[] | null),
        loadPrompts(this.env.DB),
        previousSourcesPromise,
        followupDecisionPromise,
      ])
    const isFollowUp = followupDecision.isFollowUp

    const p = {
      SYSTEM_PROMPT:
        resolvePrompt(dbPrompts['system_prompt'], SYSTEM_PROMPT, []) +
        (dbPrompts['format_rules'] ? `\n\n${dbPrompts['format_rules']}` : ''),
      FORMAT_RULES: dbPrompts['format_rules'] ?? '',
      TOOL_SELECTION_PROMPT: resolvePrompt(
        dbPrompts['tool_selection_prompt'],
        TOOL_SELECTION_PROMPT,
        ['query', 'crags', 'areas', 'regions']
      ),
      GENERAL_KNOWLEDGE_SYSTEM_PROMPT: buildGeneralKnowledgePrompt(
        dbPrompts['general_knowledge_system_prompt']
      ),
      HYDE_PROMPT: resolvePrompt(dbPrompts['hyde_prompt'], HYDE_PROMPT, ['query']),
      JUDGE_PROMPT: resolvePrompt(dbPrompts['judge_prompt'], JUDGE_PROMPT, [
        'context',
        'query',
        'response',
      ]),
      MULTI_QUERY_EXPANSION_PROMPT: resolvePrompt(
        dbPrompts['multi_query_expansion_prompt'],
        MULTI_QUERY_EXPANSION_PROMPT,
        ['query', 'count']
      ),
      AGENTIC_DECISION_PROMPT: resolvePrompt(
        dbPrompts['agentic_decision_prompt'],
        AGENTIC_DECISION_PROMPT,
        ['query', 'count', 'evidence_summary', 'min_docs', 'remaining_steps']
      ),
      PLANNING_PROMPT: resolvePrompt(dbPrompts['planning_prompt'], PLANNING_PROMPT, [
        'query',
        'crags',
        'areas',
        'max_steps',
      ]),
      SYNTHESIS_PROMPT: resolvePrompt(dbPrompts['synthesis_prompt'], SYNTHESIS_PROMPT, [
        'query',
        'step_results',
      ]),
      QUERY_TEMPLATE: resolvePrompt(dbPrompts['query_template'], QUERY_TEMPLATE, [
        'context',
        'query',
      ]),
      SQL_RESULT_ASSEMBLY_PROMPT: resolvePrompt(
        dbPrompts['sql_result_assembly_prompt'],
        SQL_RESULT_ASSEMBLY_PROMPT,
        ['query', 'count', 'results']
      ),
    }
    const gatewayOptions = this.env.AI_GATEWAY_SLUG
      ? { gateway: { id: this.env.AI_GATEWAY_SLUG } }
      : undefined

    // Circuit Breaker 檢查
    const circuitBreaker = new CircuitBreaker(this.env.CACHE, {
      threshold: pipelineCfg.circuit_breaker_threshold,
      resetMs: pipelineCfg.circuit_breaker_reset_ms,
    })
    const cbCheck = await circuitBreaker.checkState()
    if (cbCheck.action === 'reject') {
      const cbError = new Error('AI 服務暫時不可用，請稍後再試')
      ;(cbError as any).code = 'CIRCUIT_BREAKER_OPEN'
      ;(cbError as any).circuitBreaker = { state: 'open', action: 'rejected' }
      throw cbError
    }

    if (extraTrace) {
      extraTrace.circuit_breaker = {
        state: cbCheck.state.state,
        action: cbCheck.action,
        failure_count: cbCheck.state.failureCount,
      }
    }

    // Langfuse observability
    const langfuseClient = privateContext ? null : createLangfuseClient(this.env)
    const langfuseTrace = createTrace(langfuseClient, {
      name: 'ai-ask',
      userId,
      input: { query_length: query.length, chat_history_length: recentHistory.length },
      metadata: {
        streaming: streamingMode,
        cache_key: cacheKey,
      },
    })
    // 路由層以 X-Trace-Id 回給呼叫端（eval 腳本據此把回答連到 Langfuse dataset run）
    this.lastTraceId = langfuseTrace?.id ?? null

    // 路由層跑過的 Clef 輸入防護（ai_config guardrail_model）：分數送成 guardrail_shadow.* score
    logClefGuardrailScores(
      langfuseTrace,
      extraTrace?.guardrails_clef as ClefGuardrailTrace | undefined
    )

    // 回應後才跑的背景工作（post_response 的 judge 等）也會寫 Langfuse：
    // 記下這些 promise，最後的 flush 等它們結束再送一次，避免 span 與分數遺失
    const backgroundWork: Promise<unknown>[] = []
    const trackedCtx = ctx
      ? {
          waitUntil(promise: Promise<unknown>) {
            backgroundWork.push(promise)
            ctx.waitUntil(promise)
          },
        }
      : undefined

    const controller = new AbortController()
    // client 中斷（SSE 連線關閉）→ 連動中止 pipeline / agent
    const clientSignal = streamOpts?.signal
    if (clientSignal) {
      if (clientSignal.aborted) controller.abort()
      else clientSignal.addEventListener('abort', () => controller.abort(), { once: true })
    }

    // eval_mode_override 覆寫 ai_mode（eval A/B 測試用，需 X-Eval-Mode header）
    if (
      extraTrace?.eval_mode_override === 'agent' ||
      extraTrace?.eval_mode_override === 'pipeline'
    ) {
      pipelineCfg.ai_mode = extraTrace.eval_mode_override
    }

    // request.rag_strategy 覆寫 DB 設定（eval/A/B 測試用）
    if (request.rag_strategy) {
      pipelineCfg.rag_strategy = request.rag_strategy
    }

    // ragTools: request 層覆寫 DB 預設值（custom 模式）
    if (request.rag_tools) {
      pipelineCfg.rag_tools_default = {
        ...pipelineCfg.rag_tools_default,
        ...request.rag_tools,
      }
    }

    // 追問支援：上一輪來源的完整文件帶進 context + 把追問改寫成獨立問題供檢索
    // 「這些路線哪一條看得到風景」單獨拿去檢索只會撈到描述含「風景」的路線。
    // 改寫結果只給檢索用（retrievalQuery）；生成、judge、log 仍用使用者原句
    let carryOverContext: string | null = null
    let retrievalQuery: string | null = null
    let followupTrace: Record<string, unknown> | undefined
    if (isFollowUp) {
      // agent 模式的 LLM 自己拿著完整歷史決定工具參數，一般不需要改寫；
      // 例外：使用者送回的是助理口吻的反問句（多半是點了違規的建議問題），agent 對這種句子
      // 無法決定意圖，會跑滿 max turns。此時改寫成獨立問題，但只當意圖提示，不取代原句
      const needsAgentRewrite = pipelineCfg.ai_mode === 'agent' && isAssistantVoiceQuestion(query)
      const [carryDocs, rewrite] = await Promise.all([
        loadCarryOverDocuments(this.env.DB, previousSources),
        pipelineCfg.followup_rewrite_enabled &&
        (pipelineCfg.ai_mode !== 'agent' || needsAgentRewrite)
          ? rewriteFollowUpQuery({
              env: this.env,
              query,
              recentHistory,
              previousSources,
              model: pipelineCfg.lightweight_model,
              fallbackModel: pipelineCfg.fallback_model,
              gatewayOptions,
              langfuseParent: langfuseTrace,
              assistantTruncate: pipelineCfg.assistant_history_truncate,
              locale: request.locale,
            })
          : Promise.resolve(null),
      ])
      carryOverContext = buildCarryOverContext(carryDocs)
      retrievalQuery = rewrite?.rewritten ?? null
      followupTrace = {
        detected: true,
        matched_log: previousSources.length > 0,
        previous_source_count: previousSources.length,
        carry_over_doc_count: carryDocs.length,
        rewritten_query: rewrite?.rewritten ?? null,
        rewrite_usage: rewrite?.usage ?? null,
        ...(rewrite?.modelMeta ? { rewrite_model: rewrite.modelMeta } : {}),
      }
    }
    // 設定為 Clef 時不論判斷結果都記錄偵測細節（偵測器、機率、延遲、退回原因、regex 對照）；
    // 預設 regex 時 trace 與原本相同
    if (followupDecision.configured !== 'regex') {
      followupTrace = {
        ...(followupTrace ?? { detected: false }),
        detector: followupDecision.detector,
        configured: followupDecision.configured,
        regex: followupDecision.regex,
        clef_prob: followupDecision.clef_prob ?? null,
        latency_ms: followupDecision.latency_ms ?? null,
        fallback_reason: followupDecision.fallback_reason ?? null,
      }
    }

    const pipelineCtx = createPipelineContext({
      env: this.env,
      queryService: this,
      request,
      userId,
      pipelineConfig: pipelineCfg,
      prompts: p,
      gatewayOptions,
      cacheKey,
      recentHistory,
      carryOverContext,
      carryOverSources: previousSources,
      retrievalQuery,
      isAnonymousNoHistory,
      earlyQueryVector,
      memorySummary,
      ascentContext,
      abilityLevel,
      personalityType,
      streamingMode,
      onToken,
      waitUntilCtx: trackedCtx,
      extraTrace,
      abortSignal: controller.signal,
      circuitBreaker,
      langfuseTrace,
    })

    if (followupTrace) {
      pipelineCtx.trace.followup = followupTrace
      const rewriteUsage = followupTrace.rewrite_usage as StageTokenUsage | null
      if (rewriteUsage) {
        pipelineCtx.tokenBreakdown.followup_rewrite = {
          ...rewriteUsage,
          model:
            (followupTrace.rewrite_model as { model_used?: string } | undefined)?.model_used ??
            pipelineCfg.lightweight_model,
        }
      }
    }

    this.setPipelineCtx(pipelineCtx)

    try {
      // Agent 模式（ai_mode = 'agent' 或向後相容 rag_strategy = 'react'）
      if (pipelineCfg.ai_mode === 'agent') {
        try {
          const { runAgent } = await import('./agent')
          const { drafts, onDraft } = trackDraftDelivery(streamOpts?.onDraft)
          const reactResult = await withTimeout(
            runAgent({
              query: request.query,
              climbedRouteIds: request.climbed_route_ids,
              chatHistory: recentHistory.map((h) => ({
                role: h.role as 'user' | 'assistant',
                content: h.content,
              })),
              carryOverContext:
                [
                  buildCarryOverSummary(previousSources),
                  retrievalQuery
                    ? `使用者這句話是接續上一輪的追問，等價的獨立問題是：「${retrievalQuery}」。請以此理解意圖並呼叫工具；回答時仍以使用者原句為對象。`
                    : null,
                ]
                  .filter(Boolean)
                  .join('\n\n') || null,
              userId: userId ?? null,
              env: this.env,
              locale: request.locale,
              langfuseTrace,
              waitUntilCtx: trackedCtx,
              stream: streamingMode,
              // 草稿產生後先等輸出檢查完成，避免先送出遭攔截的短答或模型原文。
              onToken: onToken
                ? async (token) => {
                    if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
                    if (!drafts.length) await onToken(token)
                  }
                : undefined,
              draftOperationPrefix: request.client_request_id,
              onDraft,
              onTokenReset: streamOpts?.onTokenReset,
              onProgress,
              signal: controller.signal,
              formatRules: p.FORMAT_RULES,
            }),
            pipelineCfg.pipeline_timeout_ms,
            'pipeline'
          )
          // 寫入 query log
          const reactSources: AISource[] = reactResult.sources.map((s, i) => ({
            id: s.id || `react-${i}`,
            type: s.type ?? 'route',
            title: s.title,
            url: s.url,
            excerpt: s.excerpt ?? '',
            score: 0,
            latestVideoUrl: s.latestVideoUrl,
          }))

          // 短答仍由輸出防護攔下。只有草稿全數排入回應時才提供固定提示，不重用模型原文。
          const agentAnswer =
            reactResult.guard?.reason === 'too_short' &&
            drafts.length > 0 &&
            drafts.every((draft) => draft.delivery === 'queued')
              ? goalDraftNotice[request.locale ?? 'zh']
              : reactResult.answer
          const triedDraft = (reactResult.turnTraces ?? []).some((t) =>
            t.tools.some((tool) => tool.name === 'draft_goal_change')
          )
          const queryId = await this.logQuery({
            userId: userId ?? null,
            query,
            response: agentAnswer,
            privateContext: privateContext || drafts.length > 0 || triedDraft,
            sources: reactSources,
            latencyMs: Date.now() - startTime,
            tokenCount: reactResult.totalTokens,
            modelUsed: 'agent',
            pipelineTrace: JSON.stringify(agentTrace(reactResult, drafts, followupTrace)),
          })

          // 解析 suggested_questions（與 pipeline 路徑一致）
          const { answer: parsedReactAnswer, suggested_questions: reactSuggestions } =
            parseSuggestedQuestions(agentAnswer)

          // Langfuse trace 最終更新（與 pipeline 路徑一致）：記錄回答與 metadata
          langfuseTrace?.update({
            output: { answer_length: parsedReactAnswer.length },
            metadata: {
              latency_ms: Date.now() - startTime,
              strategy: 'agent',
              turn_count: reactResult.turnCount,
              tool_call_count: reactResult.toolCallCount,
              query_id: queryId,
            },
          })

          // KV cache 寫入
          const response: AIAskResponse = await this.finalizeResponse(
            {
              answer: parsedReactAnswer,
              sources: reactSources,
              query_id: queryId,
              suggested_questions: reactSuggestions,
            },
            query,
            request.locale
          )

          // 與 runAgent 的延後輸出搭配，移除建議問題標記後只送一次最終文字。
          if (
            (drafts.length || reactResult.routing?.tools.includes('draft_goal_change')) &&
            onToken &&
            response.answer
          ) {
            await onToken(response.answer)
          }

          // 草稿票證屬於本次操作，不能重播只剩文字的回答；起草失敗的回答也不快取，避免一小時內重複同樣的錯誤
          if (
            !no_cache &&
            !this.outputBlocked &&
            !drafts.length &&
            !triedDraft &&
            reactResult.guard?.reason !== 'tool_call_leak' &&
            reactResult.guard?.reason !== 'empty_route_results' &&
            ctx &&
            canCacheAnswer(request, response)
          ) {
            ctx.waitUntil(
              this.env.CACHE.put(cacheKey, JSON.stringify(response), { expirationTtl: 3600 })
            )
          }

          return response
        } catch (reactErr) {
          if (
            reactErr instanceof TimeoutError ||
            (reactErr as any)?.code === 'CIRCUIT_BREAKER_OPEN' ||
            // client 已中斷：不要退回 pipeline 再跑一次
            clientSignal?.aborted
          ) {
            throw reactErr
          }
          console.error('[query] Agent failed, falling back to baseline:', reactErr)
          // agent 可能已推送半句正文（串流到一半 provider 出錯且無 fallback），pipeline 的回答不能接在後面
          await streamOpts?.onTokenReset?.()
          pipelineCtx.pipelineConfig.rag_strategy = 'baseline'
          pipelineCtx.pipelineConfig.ai_mode = 'pipeline'
          pipelineCtx.trace.agent_fallback = {
            triggered: true,
            reason: reactErr instanceof Error ? reactErr.message : String(reactErr),
          }
        }
      }

      if (pipelineCfg.use_langgraph_engine === true) {
        // 新引擎：LangGraph pipeline
        const result = await withTimeout(
          runAIGraph(pipelineCtx),
          pipelineCfg.pipeline_timeout_ms,
          'pipeline'
        )
        return this.finalizeResponse(
          result.earlyReturn ?? result.finalResponse!,
          query,
          request.locale
        )
      } else {
        // 原有引擎（feature flag 預設 false）
        const engine = new PipelineEngine(this.env)
        const result = await withTimeout(
          engine.run(pipelineCtx),
          pipelineCfg.pipeline_timeout_ms,
          'pipeline'
        )
        return this.finalizeResponse(
          result.earlyReturn ?? result.finalResponse!,
          query,
          request.locale
        )
      }
    } catch (err) {
      controller.abort()
      throw err
    } finally {
      // Langfuse flush：不阻塞回應，在 waitUntil 中執行
      if (langfuseClient && ctx) {
        ctx.waitUntil(
          flushLangfuse(langfuseClient)
            .then(() => settleBackgroundWork(backgroundWork))
            .then(() => flushLangfuse(langfuseClient))
        )
      }
    }
  }

  // SSE 串流問答
  async askStream(
    request: AIAskRequest,
    userId: string | undefined,
    write: (data: string) => Promise<void>,
    ctx?: { waitUntil(promise: Promise<unknown>): void },
    extraTrace?: Record<string, unknown>,
    onProgress?: (event: ProgressEvent) => Promise<void>,
    signal?: AbortSignal
  ): Promise<AIAskResponse> {
    const onToken = async (token: string) => {
      // client 已中斷：丟 AbortError 打斷 provider 的串流讀取迴圈，不再繼續生成
      if (signal?.aborted) throw new DOMException('The operation was aborted', 'AbortError')
      const text = (request.locale ?? 'zh') === 'zh' ? toTraditionalChinese(token) : token
      await write(JSON.stringify({ type: 'token', token: text }))
    }
    const onTokenReset = async () => {
      await write(JSON.stringify({ type: 'token_reset' }))
    }
    try {
      return await this.ask(request, userId, ctx, onToken, extraTrace, onProgress, {
        signal,
        onTokenReset,
        onDraft: async (draft) => {
          if (signal?.aborted) throw new DOMException('The operation was aborted', 'AbortError')
          await write(JSON.stringify(goalCardEvent(draft, request.supports_preview)))
        },
      })
    } catch (error) {
      // client 中斷時連線已關，不需要（也無法）再寫 error 事件
      if (signal?.aborted) throw error
      const [code, message] =
        error instanceof TimeoutError
          ? (['timeout', '查詢處理超時，請稍後再試'] as const)
          : (error as any)?.code === 'CIRCUIT_BREAKER_OPEN'
            ? (['circuit_open', 'AI 服務暫時不可用，請稍後再試'] as const)
            : (['internal', '抱歉，AI 服務暫時無法使用，請稍後再試。'] as const)
      await write(JSON.stringify({ type: 'error', code, message }))
      throw error
    }
  }

  // 純語義搜尋（不呼叫 LLM）
  async search(request: AISearchRequest): Promise<{ results: AISource[]; count: number }> {
    const { query, limit = DEFAULT_TOP_K } = request

    const [queryVector, cfg] = await Promise.all([
      this.embeddingService.embed(query),
      loadPipelineConfig(this.env.DB),
    ])
    const filter = this.buildFilter(request)

    const searchResults = await this.env.VECTOR_INDEX.query(queryVector, {
      topK: Math.min(limit, 50),
      filter: Object.keys(filter).length > 0 ? filter : undefined,
      returnMetadata: 'all',
    })

    const relevantMatches = searchResults.matches.filter((m) => m.score >= cfg.min_vector_score)
    const documents = await this.getDocuments(relevantMatches.map((m) => m.id))

    const results: AISource[] = relevantMatches
      .map((match) => {
        const doc = documents.get(match.id)
        if (!doc) return null
        return {
          id: doc.source_id,
          type: doc.type,
          title: this.extractTitle(doc),
          excerpt: this.buildExcerpt(doc),
          url: this.buildUrl(doc),
          score: match.score,
        } as AISource
      })
      .filter((s): s is AISource => s !== null)

    return { results, count: results.length }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // QueryServiceStepMethods 委派
  // ──────────────────────────────────────────────────────────────────────────

  // 快取
  checkSemanticCache(queryVector: number[], threshold: number, locale?: AiLocale) {
    return checkSemanticCache(this.env, queryVector, threshold, locale)
  }
  storeSemanticCache(vectorId: string, queryVector: number[], cacheKey: string) {
    return storeSemanticCache(this.env, vectorId, queryVector, cacheKey)
  }
  hashQuery(query: string) {
    return hashQuery(query)
  }

  // Query 處理
  parseQueryWithLLM(
    query: string,
    llmModel: string,
    crags: string[],
    areas: string[],
    regions: string[],
    gatewayOptions?: { gateway: { id: string } },
    promptTemplate?: string,
    fallbackModel?: string
  ) {
    return parseQueryWithLLM(
      this.env,
      query,
      llmModel,
      crags,
      areas,
      regions,
      gatewayOptions,
      promptTemplate,
      this.langfuseParent,
      fallbackModel
    )
  }
  routeWithClef(
    query: string,
    model: ClefModel,
    crags: string[],
    areas: string[],
    regions: string[]
  ) {
    return routeWithClef(this.env, query, model, crags, areas, regions, {}, this.langfuseParent)
  }
  generateHyDE(
    query: string,
    llmModel: string,
    gatewayOptions?: { gateway: { id: string } },
    promptTemplate?: string
  ) {
    return generateHyDE(
      this.env,
      query,
      llmModel,
      gatewayOptions,
      promptTemplate,
      this.langfuseParent
    )
  }
  generateMultipleQueries(
    query: string,
    count: number,
    model: string,
    gatewayOptions?: { gateway: { id: string } },
    promptTemplate?: string
  ) {
    return generateMultipleQueries(
      this.env,
      query,
      count,
      model,
      gatewayOptions,
      promptTemplate,
      this.langfuseParent
    )
  }

  // 過濾
  buildFiltersFromParsed(parsed: ParsedQuery) {
    return buildFiltersFromParsed(this.env.DB, parsed)
  }
  extractLocationFilter(
    query: string,
    crags: Array<{ id: string; name: string; region: string | null }>,
    areas: Array<{ id: string; name: string }>
  ) {
    return extractLocationFilter(query, crags, areas)
  }
  extractGradeFilter(query: string) {
    return extractGradeFilter(query)
  }
  extractTypeFilter(query: string) {
    return extractTypeFilter(query)
  }
  isContextDependentQuery(query: string) {
    return isContextDependentQuery(query)
  }
  hasSimilarRouteIntent(query: string) {
    return hasSimilarRouteIntent(query)
  }
  similarGradeRange(gradeNumeric: number, steps?: number) {
    return similarGradeRange(gradeNumeric, steps)
  }
  extractRouteReference(query: string) {
    return extractRouteReference(this.env.DB, query)
  }
  extractRouteReferences(query: string) {
    return extractRouteReferences(this.env.DB, query)
  }

  // 搜尋
  mergeResults(results: SearchResult[][], limit?: number) {
    return mergeResults(results, limit)
  }
  searchBM25(query: string, topK: number) {
    return searchBM25(this.env.DB, query, topK)
  }
  agenticRetrieve(
    query: string,
    vectorFilter: Record<string, unknown>,
    cfg: PipelineConfig,
    steps: AgenticStepTrace[],
    agenticPromptTemplate?: string,
    decisionUsages?: Array<StageTokenUsage & { step: number }>
  ) {
    return agenticRetrieve(
      { env: this.env, embeddingService: this.embeddingService },
      query,
      vectorFilter,
      cfg,
      steps,
      agenticPromptTemplate,
      decisionUsages,
      this.langfuseParent
    )
  }

  // Plan-and-Execute
  planQuery(
    query: string,
    cfg: PipelineConfig,
    crags: string[],
    areas: string[],
    promptTemplate?: string,
    gatewayOptions?: { gateway: { id: string } }
  ) {
    return planQuery(
      this.env,
      query,
      cfg,
      crags,
      areas,
      promptTemplate,
      gatewayOptions,
      this.langfuseParent
    )
  }
  executePlan(
    plan: {
      steps: Array<{
        id: number
        query: string
        tool: string
        filters: Record<string, unknown>
        depends_on: number[]
      }>
      execution_mode: string
    },
    cfg: PipelineConfig,
    gatewayOptions?: { gateway: { id: string } }
  ) {
    return executePlan(
      { env: this.env, embeddingService: this.embeddingService },
      plan as any,
      cfg,
      gatewayOptions
    )
  }
  synthesize(
    query: string,
    stepResults: Array<{
      stepId: number
      query: string
      tool: string
      candidates: SearchResult[]
      documents: Map<string, { title: string; excerpt: string; url?: string }>
      sqlContext?: string
      durationMs: number
      error?: string
    }>,
    cfg: PipelineConfig,
    promptTemplate?: string,
    gatewayOptions?: { gateway: { id: string } }
  ) {
    return synthesize(
      this.env,
      query,
      stepResults,
      cfg,
      promptTemplate,
      gatewayOptions,
      this.langfuseParent
    )
  }
  getDocuments(ids: string[]) {
    return getDocuments(this.env.DB, ids)
  }

  // Ranking
  applyMMR(
    candidates: SearchResult[],
    documents: Map<string, AIDocument>,
    lambda: number,
    k: number
  ) {
    return applyMMR(candidates, documents, lambda, k)
  }

  // 文件處理
  extractTitle(doc: AIDocument) {
    return extractTitle(doc)
  }
  buildExcerpt(doc: AIDocument) {
    return buildExcerpt(doc)
  }
  buildUrl(doc: AIDocument) {
    return buildUrl(doc)
  }

  // 生成
  streamLLMGeneration(
    model: string,
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    maxTokens: number,
    gatewayOptions: unknown,
    onToken: (token: string) => Promise<void>
  ) {
    return streamLLMGeneration(
      this.env,
      model,
      messages,
      maxTokens,
      gatewayOptions,
      onToken,
      this.langfuseParent
    )
  }
  injectRouteLinks(text: string, sources: AISource[]) {
    return injectRouteLinks(text, sources)
  }

  // 評估
  runJudge(
    query: string,
    context: string,
    response: string,
    opts?: {
      model?: string
      timeoutMs?: number
      contextTruncate?: number
      promptTemplate?: string
      scoreNamePrefix?: string
    }
  ) {
    const parent = this.langfuseParent
    const primary = runJudge(this.env, query, context, response, opts, parent)
    // Shadow judge（ai_config judge_shadow_model）：原 judge 結束後才跑、不改它的結果；
    // 在呼叫當下就註冊 waitUntil（trackedCtx），ask() 最後的 flushLangfuse 一定等得到它（#468）。
    // 重生成後的第二次 judge（scoreNamePrefix = judge.regen）不跑，shadow 只對照首次 judge。
    const shadowModel = this._pipelineCtx?.pipelineConfig?.judge_shadow_model
    const waitUntilCtx = this._pipelineCtx?.waitUntilCtx
    if (isClefModel(shadowModel) && waitUntilCtx && !opts?.scoreNamePrefix) {
      waitUntilCtx.waitUntil(
        primary
          .catch(() => null)
          .then(() =>
            runClefJudgeShadow(
              this.env,
              shadowModel,
              { query, context, response, contextTruncate: opts?.contextTruncate },
              parent
            )
          )
      )
    }
    return primary
  }

  // 日誌
  async logQuery(params: {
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
  }) {
    // 快取命中沒有呼叫 LLM，實際消耗記 0：路由層會據此退還預扣的 token（次數仍扣）。
    // 舊版是回頭查快取來源那筆 log 的 token 數再扣一次，等於同一筆生成被收兩次費。
    this.lastTokenCount = params.cacheHit ? 0 : params.tokenCount
    const rule =
      !params.cacheHit && this.beforeStorage
        ? await this.beforeStorage(safetyOutputText(params.response, params.sources))
        : null
    if (rule) this.outputBlocked = true
    return logQuery(this.env.DB, params, rule)
  }

  /** 本次 ask() 實際消耗的 token 數（尚未寫過 query log 時為 null），供路由層修正配額預扣量 */
  getLastTokenCount(): number | null {
    return this.lastTokenCount
  }

  /** 本次 ask() 建立的 Langfuse trace id（未啟用 Langfuse 或快取命中時為 null） */
  getLastTraceId(): string | null {
    return this.lastTraceId
  }
  flagResponse(
    queryLogId: string,
    reason: 'low_groundedness' | 'low_feedback' | 'score_discrepancy'
  ) {
    return flagResponse(this.env.DB, queryLogId, reason)
  }

  // search() 內部使用的 buildFilter
  buildFilter(request: AISearchRequest) {
    return buildFilter(request)
  }
}
