import { canCacheAnswer, privateTurn } from '../../../../utils/ai-privacy'
import { OMIT_MISSING_FIELDS_RULE, SQL_RESULT_ASSEMBLY_PROMPT } from '../../../../utils/ai-prompts'
import { logGeneration } from '../../../../utils/langfuse'
import { TimeoutError, withTimeout } from '../../../../utils/timeout'
import {
  buildSqlResultHeader,
  formatSqlFallback,
  formatSqlRowForLLM,
} from '../../../core/documents'
import {
  type NormalizedLLMResult,
  normalizeAIResult,
  toLangfuseUsage,
  warnIfOutputStarved,
} from '../../../core/llm-response'
import {
  callWithModelFallback,
  type ModelCallMeta,
  modelCallMetaOf,
} from '../../../core/model-fallback'
import { buildThinkingParams } from '../../../core/model-params'
import { recommendationLimit } from '../../../core/recommendation-count'
import { isRecommendationQuery } from '../../../core/route-closure'
import { isTransientAIError } from '../../../core/transient-retry'
import {
  buildClaimedAscentsBlock,
  CLAIM_AWARE_TEMPLATES,
  findClaimedAscentMessages,
} from '../../../domain/claimed-ascents'
import { applyGradeSortIntent } from '../../../domain/grade-order'
import { SqlExecutionError, TextToSqlService } from '../../../domain/text-to-sql'
import { recommendationCandidates } from '../../recommendation-candidates'
import { compareGrades, noMatchingGrade, videoAnswer } from '../sql-facts'
import { PipelineContext, PipelineStep } from '../types'
import { prepareSqlAnswer } from '../utils'

export const textToSqlStep: PipelineStep = {
  id: 'text-to-sql',
  name: 'Text-to-SQL 直查',
  description: '對計算/統計/篩選問題執行 SQL 模板查詢，或撈取 Hybrid 候選集',
  phase: 'pre-retrieval',
  defaultEnabled: true,
  defaultOrder: 2,
  requires: ['queryType', 'parsedQuery'],
  provides: ['earlyReturn', 'sqlCandidates', 'sqlContext'],
  skipWhen: [
    {
      field: 'queryType',
      operator: 'in',
      value: ['simple', 'complex', 'general-knowledge', 'multi-tool'],
    },
  ],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    const { env } = ctx

    const sqlService = new TextToSqlService(env.DB)

    // 個人完攀模板：未登入時直接回傳
    if (ctx.sqlTemplate && TextToSqlService.isPersonalTemplate(ctx.sqlTemplate) && !ctx.userId) {
      return await loginRequiredResponse(ctx)
    }

    // === SQL 路徑 ===
    if (ctx.queryType === 'sql') {
      return await handleSqlPath(ctx, sqlService)
    }

    // === Hybrid 路徑 ===
    if (ctx.queryType === 'hybrid') {
      return await handleHybridPath(ctx, sqlService)
    }

    // === Clarification-needed 路徑 ===
    if (ctx.queryType === 'clarification-needed') {
      return await handleClarificationPath(ctx)
    }

    return ctx
  },
}

// SQL 路徑：執行 SQL 模板，組裝自然語言回答
async function handleSqlPath(
  ctx: PipelineContext,
  sqlService: TextToSqlService
): Promise<PipelineContext> {
  const { env, request, pipelineConfig, gatewayOptions, trace, queryService } = ctx
  const { query } = request

  if (!ctx.sqlTemplate || !TextToSqlService.isSupported(ctx.sqlTemplate)) {
    return fallbackToRag(ctx, 'no_template')
  }

  // 「最難 / 最簡單的路線」：清單依數值難度排序，必要時從分佈模板改成清單（GT-078）
  const sorted = applyGradeSortIntent(
    ctx.sqlTemplate,
    { ...(ctx.sqlParams || {}) } as Record<string, unknown>,
    query
  )
  const template = sorted.template

  try {
    const params = sorted.params

    // 個人完攀模板注入 user_id
    if (TextToSqlService.isPersonalTemplate(template)) {
      params.user_id = ctx.userId
    }

    const crags = (ctx.preloadedCrags ?? []).filter((c) => query.includes(c.name))
    if (
      crags.length > 1 &&
      (template === 'GRADE_DISTRIBUTION' ||
        (template === 'RANK_CRAGS_BY_ROUTES' && /難度分[布佈]/.test(query)))
    ) {
      const grades = await sqlService.gradeDistributions(crags.map((c) => c.id))
      const answer = compareGrades(crags, grades)
      return await finishSql(
        ctx,
        'GRADE_DISTRIBUTION',
        params,
        { rows: grades },
        prepareSqlAnswer(answer, 'GRADE_DISTRIBUTION', []),
        'sql'
      )
    }

    // 需要岩場 ID 的模板：解析 crag_name → crag_id
    if (params.crag_name && !params.crag_id) {
      const crags = ctx.preloadedCrags ?? []
      const areas = ctx.preloadedAreas ?? []
      const locationFilter = queryService.extractLocationFilter(query, crags, areas)
      if (locationFilter?.cragIds?.length) {
        params.crag_id = locationFilter.cragIds[0]
      } else {
        // 嘗試用預載的 crags 匹配
        const crag = crags.find(
          (c) => c.name === params.crag_name || c.name.includes(params.crag_name as string)
        )
        if (crag) params.crag_id = crag.id
      }
    }

    // 需要路線名稱驗證的模板
    if (TextToSqlService.requiresRouteValidation(template) && params.route_name) {
      const cragId = params.crag_id as string | undefined
      const route = await sqlService.validateRouteName(params.route_name as string, cragId)
      if (!route) {
        return fallbackToRag(ctx, 'route_not_found')
      }
      params.route_id = route.id
    }

    // 清單模板：限制回傳筆數（避免一次輸出過長）
    const isListTemplate = [
      'LIST_ROUTES_BY_CRITERIA',
      'LIST_ROUTES_AT_GRADE',
      'ROUTES_WITH_VIDEOS',
    ].includes(template)
    if (isListTemplate && params.limit == null) {
      params.limit = pipelineConfig.list_response_limit
    }

    if (template === 'ROUTES_WITH_VIDEOS' && isRecommendationQuery(query)) {
      params.limit = recommendationLimit(query)
      params.excluded_ids = ctx.climbed_route_ids
      params.preferred_ids = ctx.recommendationIntent?.preferred
    }

    // 執行 SQL 模板
    const result = await sqlService.execute(template, params)
    if (
      template === 'RANK_CRAGS_BY_ROUTES' &&
      params.grade &&
      result.rows.length &&
      (trace.query_parsing as { catalog_lookup?: boolean } | undefined)?.catalog_lookup
    ) {
      const counts = result.rows.map((r) => `${r.name} ${r.route_count} 條`).join('、')
      const answer = `各岩場 ${params.grade} 路線數為${counts}。`
      return await finishSql(
        ctx,
        template,
        params,
        result,
        prepareSqlAnswer(answer, template, result.rows),
        'sql'
      )
    }
    if (template === 'ROUTES_WITH_VIDEOS') {
      const rows = result.rows
        .filter((r) => !r.route_status)
        .map((r) => ({ ...r, latestVideoUrl: `https://youtube.com/watch?v=${r.youtube_id}` }))
      const answer = (ctx.recommendationIntent?.notice ?? '') + videoAnswer(result, query)
      const prepared = prepareSqlAnswer(answer, template, rows)
      return await finishSql(ctx, template, params, result, prepared, 'sql')
    }
    // 指定難度查無路線時，必須保留篩選條件，不能誤答整座岩場共 0 條。
    if (
      template === 'COUNT_ROUTES_AT_CRAG' &&
      result.rows[0]?.count === 0 &&
      typeof params.crag_id === 'string' &&
      (params.grade || params.grade_min || params.grade_max)
    ) {
      const grades = await sqlService.gradeDistributions([params.crag_id])
      const answer = noMatchingGrade(result.rows[0], params, grades)
      return await finishSql(
        ctx,
        template,
        params,
        result,
        prepareSqlAnswer(answer, template, result.rows),
        'sql'
      )
    }

    // 使用者在對話中說過的完攀（資料庫可能還沒記錄），組答案時一併列出
    const claimedAscents = CLAIM_AWARE_TEMPLATES.has(template)
      ? findClaimedAscentMessages(ctx.recentHistory)
      : []
    if (claimedAscents.length > 0) {
      trace.claimed_ascent_messages = claimedAscents.length
    }

    if (result.rows.length === 0) {
      // 個人模板空結果：對話中沒提過完攀就直接回傳友善訊息，不 fallback 到 RAG（避免幻覺）；
      // 對話中提過完攀時仍交給 LLM，才能列出對話裡的路線，而不是回「你還沒有完攀紀錄」
      if (TextToSqlService.isPersonalTemplate(template)) {
        if (claimedAscents.length === 0) {
          return await emptyPersonalResponse(ctx, template)
        }
      } else {
        return fallbackToRag(ctx, 'empty_result')
      }
    }

    // 用輕量 LLM 組裝自然語言回答
    // 清單模板：去除 description 避免 payload 過大，並動態調整 max_tokens
    // 每筆資料先用 formatSqlRowForLLM 統一成與 pipeline/agent 共用的一段式格式，
    // 避免 SQL 路徑與其他 RAG 模式的回覆格式不一致。
    const assemblyRows = isListTemplate
      ? result.rows.map(({ description, ...rest }) => rest)
      : result.rows
    const assemblyMaxTokens = Math.min(
      200 + (result.rows.length + claimedAscents.length) * 30,
      2000
    )

    const resultMeta = { total: result.total, sort: result.sort }
    // 第一行是查詢摘要（真實總數 / 數量已套用的條件 / 封閉路線提醒），D1 覆寫的 prompt 也會拿到
    const resultHeader = buildSqlResultHeader({
      template,
      rows: assemblyRows,
      params,
      meta: resultMeta,
    })
    const formattedRows =
      assemblyRows.length > 0
        ? [resultHeader, ...assemblyRows.map((r) => formatSqlRowForLLM(r))]
            .filter(Boolean)
            .join('\n')
        : '（個人紀錄中沒有符合的完攀紀錄）'

    const assemblyPromptTemplate =
      ctx.prompts['SQL_RESULT_ASSEMBLY_PROMPT'] ?? SQL_RESULT_ASSEMBLY_PROMPT
    const assemblyPrompt =
      assemblyPromptTemplate
        .replace('{query}', query)
        .replace('{count}', String(result.rows.length))
        .replace('{total}', String(result.total ?? result.rows.length))
        .replace('{results}', formattedRows) +
      (assemblyRows.length > 0 || claimedAscents.length > 0
        ? `\n\n補充格式規則：${OMIT_MISSING_FIELDS_RULE}`
        : '') +
      buildClaimedAscentsBlock(claimedAscents)

    const assemblyStartedAt = new Date()
    // 組答案的模型呼叫沒有自己的 timeout 時，卡住會一路拖到 pipeline_timeout_ms 回 408；
    // 這裡以 generation_timeout_ms 為上限，逾時改用程式化格式化結果，使用者仍拿得到答案。
    // Workers AI 容量不足（3040）等暫時性錯誤：時間夠就重試一次，仍失敗則跟逾時一樣改用格式化結果
    // 主模型帶 rejectIfBusy 重試一次仍失敗時改用備援模型（fallback_model），備援也失敗才用格式化結果
    let llmNorm: NormalizedLLMResult
    let assemblyTimedOut = false
    let assemblyMeta: ModelCallMeta | undefined
    try {
      const assemblyDeadline = Date.now() + pipelineConfig.generation_timeout_ms
      const { result: llmResult, meta } = await withTimeout(
        callWithModelFallback(
          (model, runOptions) =>
            (env.AI.run as Function)(
              model,
              {
                messages: [{ role: 'user', content: assemblyPrompt }],
                max_tokens: assemblyMaxTokens,
                ...buildThinkingParams(model, false),
              },
              runOptions
            ) as Promise<unknown>,
          {
            primaryModel: pipelineConfig.lightweight_model,
            fallbackModel: pipelineConfig.fallback_model,
            runOptions: gatewayOptions,
            deadlineAt: assemblyDeadline,
            onRetry: () => {
              trace.sql_assembly_retry = true
            },
          }
        ),
        pipelineConfig.generation_timeout_ms,
        'text-to-sql-assembly'
      )
      assemblyMeta = meta
      llmNorm = normalizeAIResult(llmResult)
      warnIfOutputStarved(llmNorm, 'text-to-sql', meta.model_used)
    } catch (err) {
      assemblyMeta = modelCallMetaOf(err)
      if (err instanceof TimeoutError) {
        trace.sql_assembly_timeout = true
      } else if (isTransientAIError(err)) {
        trace.sql_assembly_unavailable = true
      } else {
        throw err
      }
      assemblyTimedOut = true
      llmNorm = normalizeAIResult(undefined)
    }
    if (assemblyMeta) trace.sql_assembly_model = assemblyMeta
    const assemblyModel =
      assemblyMeta && !assemblyTimedOut ? assemblyMeta.model_used : pipelineConfig.lightweight_model

    const answer =
      llmNorm.text ||
      (result.rows.length > 0
        ? formatSqlFallback(result.rows, template, resultMeta)
        : emptyPersonalMessage(template))
    const prepared = prepareSqlAnswer(answer, template, result.rows)
    logGeneration(ctx.currentLfSpan ?? ctx.langfuseTrace ?? null, {
      name: 'text-to-sql',
      startTime: assemblyStartedAt,
      model: assemblyModel,
      input: [{ role: 'user', content: assemblyPrompt }],
      output: prepared.answer,
      usage: toLangfuseUsage(llmNorm.usage),
      ...(assemblyTimedOut
        ? {
            level: 'WARNING' as const,
            metadata: {
              timeout: trace.sql_assembly_unavailable !== true,
              ...(trace.sql_assembly_unavailable === true ? { unavailable: true } : {}),
              timeout_ms: pipelineConfig.generation_timeout_ms,
              fallback: 'format',
              ...(assemblyMeta ?? {}),
            },
          }
        : assemblyMeta
          ? { metadata: { ...assemblyMeta } }
          : {}),
    })

    // 追蹤 token 使用
    if (llmNorm.usage) {
      ctx.tokenBreakdown.text_to_sql = {
        prompt_tokens: llmNorm.usage.prompt_tokens,
        completion_tokens: llmNorm.usage.completion_tokens,
        total_tokens: llmNorm.usage.total_tokens,
        model: assemblyModel,
        estimated: false,
      }
    } else {
      const estP = Math.ceil(assemblyPrompt.length / 2)
      const estC = assemblyTimedOut ? 0 : Math.ceil(answer.length / 2)
      ctx.tokenBreakdown.text_to_sql = {
        prompt_tokens: estP,
        completion_tokens: estC,
        total_tokens: estP + estC,
        model: assemblyModel,
        estimated: true,
      }
    }

    return await finishSql(ctx, template, params, result, prepared, assemblyModel, assemblyTimedOut)
  } catch (err) {
    if (err instanceof Error && err.message === 'LOGIN_REQUIRED') {
      return await loginRequiredResponse(ctx)
    }
    ctx.trace.sql_error = err instanceof Error ? err.message : String(err)
    return fallbackToRag(ctx, err instanceof SqlExecutionError ? 'sql_error' : 'unknown_error')
  }
}

// SQL 直接回答與 LLM 組裝都必須保留同一套紀錄、來源和快取行為。
async function finishSql(
  ctx: PipelineContext,
  template: string,
  params: Record<string, unknown>,
  result: { rows: Record<string, unknown>[]; total?: number },
  prepared: ReturnType<typeof prepareSqlAnswer>,
  assemblyModel: string,
  assemblyTimedOut = false
) {
  const {
    env,
    queryService,
    trace,
    request: { query },
  } = ctx
  trace.text_to_sql = {
    template,
    row_count: result.rows.length,
    ...(result.total !== undefined ? { total_count: result.total } : {}),
    ...(params.sort ? { sort: params.sort } : {}),
    ...(template !== ctx.sqlTemplate ? { template_rerouted_from: ctx.sqlTemplate } : {}),
    path: 'sql',
    ...(assemblyTimedOut ? { assembly_timeout: true } : {}),
  }

  // 將 tokenBreakdown 寫入 trace（earlyReturn 不經過 engine 的 postPipelineProcessing）
  if (Object.keys(ctx.tokenBreakdown).length > 0) {
    trace.token_breakdown = ctx.tokenBreakdown
  }

  // logQuery（使用所有 stage 的 token 總和）
  const totalTokens = Object.values(ctx.tokenBreakdown).reduce((sum, v) => {
    if (v && typeof v === 'object' && 'total_tokens' in v)
      return sum + ((v as { total_tokens: number }).total_tokens ?? 0)
    return sum
  }, 0)
  const queryId = await queryService.logQuery({
    privateContext: privateTurn(ctx.request.query, ctx.request.chat_history),
    userId: ctx.userId ?? null,
    query,
    response: prepared.answer,
    // 與回應的 sources 相同；下一輪追問（findPreviousTurnSources）靠這欄找回上一輪列出的路線
    sources: prepared.sources,
    latencyMs: Date.now() - ctx.startTime,
    tokenCount: totalTokens > 0 ? totalTokens : null,
    queryType: 'sql',
    modelUsed: assemblyModel,
    retrievalScore: 0,
    selfReflectionTriggered: 0,
    pipelineTrace: Object.keys(trace).length > 0 ? JSON.stringify(trace) : undefined,
  })

  // KV 快取
  const response = {
    ...prepared,
    query_id: queryId,
    query_route: 'sql' as const,
  }
  // 個人模板不快取（資料因使用者不同）；組答案逾時的降級結果也不快取，下次再試 LLM
  if (
    canCacheAnswer(ctx.request, response) &&
    !TextToSqlService.isPersonalTemplate(template) &&
    !assemblyTimedOut
  ) {
    await env.CACHE.put(ctx.cacheKey, JSON.stringify(response), { expirationTtl: ctx.cacheTtl })
  }

  ctx.earlyReturn = response
  return ctx
}

// Hybrid 路徑：撈取候選集（不支援 MY_* 個人模板）
async function handleHybridPath(
  ctx: PipelineContext,
  sqlService: TextToSqlService
): Promise<PipelineContext> {
  if (ctx.sqlTemplate && TextToSqlService.isPersonalTemplate(ctx.sqlTemplate)) {
    return fallbackToRag(ctx, 'personal_template_not_supported_in_hybrid')
  }

  const { trace, ...result } = await recommendationCandidates(ctx, sqlService)
  Object.assign(ctx.trace, trace)
  return Object.assign(ctx, result)
}

export {
  buildHybridContextHeader,
  HYBRID_MAX_RECOMMENDATIONS,
} from '../../recommendation-candidates'

// Clarification 路徑：組裝回問
async function handleClarificationPath(ctx: PipelineContext): Promise<PipelineContext> {
  const { request, trace, queryService } = ctx
  const { query } = request

  let answer: string
  let options: string[]

  if (ctx.clarificationType === 'intent') {
    answer = '你是想要：\nA. 列出符合條件的路線清單\n還是\nB. 根據你的程度個人化推薦？'
    options = ['A. 查詢清單', 'B. 個人化推薦']
  } else {
    // missing-crag
    answer = '請問是哪個岩場的路線？'
    options = []
  }

  trace.text_to_sql = {
    path: 'clarification',
    clarification_type: ctx.clarificationType,
  }

  const queryId = await queryService.logQuery({
    privateContext: privateTurn(ctx.request.query, ctx.request.chat_history),
    userId: ctx.userId ?? null,
    query,
    response: answer,
    sources: [],
    latencyMs: Date.now() - ctx.startTime,
    tokenCount: 0,
    queryType: 'clarification-needed',
    modelUsed: ctx.effectiveLlmModel,
    pipelineTrace: Object.keys(trace).length > 0 ? JSON.stringify(trace) : undefined,
  })

  // 澄清回應依賴問題脈絡，刻意不寫入 KV 快取
  ctx.earlyReturn = {
    answer,
    sources: [],
    query_id: queryId,
    suggested_questions: [],
    clarification_needed: true,
    clarification_options: options,
    query_route: 'clarification',
  }

  return ctx
}

// 未登入回應
async function loginRequiredResponse(ctx: PipelineContext): Promise<PipelineContext> {
  const { request, trace, queryService } = ctx
  const queryId = await queryService.logQuery({
    privateContext: privateTurn(ctx.request.query, ctx.request.chat_history),
    userId: null,
    query: request.query,
    response: '請先登入才能查詢個人完攀紀錄。',
    sources: [],
    latencyMs: Date.now() - ctx.startTime,
    tokenCount: 0,
    queryType: 'sql',
    modelUsed: ctx.effectiveLlmModel,
    pipelineTrace: Object.keys(trace).length > 0 ? JSON.stringify(trace) : undefined,
  })
  ctx.earlyReturn = {
    answer: '請先登入才能查詢個人完攀紀錄。',
    sources: [],
    query_id: queryId,
    suggested_questions: [],
    query_route: 'sql',
  }
  return ctx
}

const EMPTY_PERSONAL_MESSAGES: Record<string, string> = {
  MY_ASCENT_LIST: '你目前還沒有完攀紀錄喔！去紀錄你的第一條路線吧 🧗',
  MY_ASCENT_COUNT: '你目前還沒有完攀紀錄。',
  MY_ASCENT_BY_TYPE: '你目前還沒有完攀紀錄。',
  MY_ASCENT_AT_CRAG: '你在這個岩場還沒有完攀紀錄。',
  MY_ASCENT_BY_DATE: '你目前還沒有完攀紀錄。',
  MY_HIGHEST_GRADE: '你目前還沒有完攀紀錄，無法查詢最高難度。',
  MY_RATED_ROUTES: '你目前還沒有評分過任何路線。',
}

function emptyPersonalMessage(template: string): string {
  return EMPTY_PERSONAL_MESSAGES[template] ?? '你目前還沒有相關紀錄。'
}

// 個人模板空結果：直接回傳友善訊息，不走 RAG
async function emptyPersonalResponse(
  ctx: PipelineContext,
  template: string
): Promise<PipelineContext> {
  const { request, trace, queryService } = ctx

  const answer = emptyPersonalMessage(template)

  trace.text_to_sql = { template, row_count: 0, path: 'sql', empty_personal: true }

  const queryId = await queryService.logQuery({
    privateContext: privateTurn(ctx.request.query, ctx.request.chat_history),
    userId: ctx.userId ?? null,
    query: request.query,
    response: answer,
    sources: [],
    latencyMs: Date.now() - ctx.startTime,
    tokenCount: 0,
    queryType: 'sql',
    modelUsed: ctx.effectiveLlmModel,
    pipelineTrace: Object.keys(trace).length > 0 ? JSON.stringify(trace) : undefined,
  })

  ctx.earlyReturn = {
    answer,
    sources: [],
    query_id: queryId,
    suggested_questions: [],
    query_route: 'sql' as const,
  }
  return ctx
}

// Fallback：回復為 complex，讓 pipeline 繼續走 RAG
function fallbackToRag(ctx: PipelineContext, reason: string): PipelineContext {
  ctx.queryType = 'complex'
  ctx.trace.sql_fallback = true
  ctx.trace.sql_fallback_reason = reason
  return ctx
}
