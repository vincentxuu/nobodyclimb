import { canCacheAnswer, privateTurn } from '../../../../utils/ai-privacy'
import { SQL_RESULT_ASSEMBLY_PROMPT } from '../../../../utils/ai-prompts'
import { endSpan, startSpan } from '../../../../utils/langfuse'
import {
  buildSqlResultHeader,
  formatSqlFallback,
  formatSqlRowForLLM,
} from '../../../core/documents'
import { applyGradeSortIntent } from '../../../domain/grade-order'
import { SqlExecutionError, TextToSqlService } from '../../../domain/text-to-sql'
import { prepareSqlAnswer } from '../../pipeline/utils'
import { recommendationCandidates } from '../../recommendation-candidates'
import { GraphState } from '../state'

export async function textToSqlNode(state: GraphState): Promise<Partial<GraphState>> {
  // skipWhen：queryType in ['simple', 'complex', 'general-knowledge', 'multi-tool']
  if (
    state.queryType === 'simple' ||
    state.queryType === 'complex' ||
    state.queryType === 'general-knowledge' ||
    state.queryType === 'multi-tool'
  ) {
    return {}
  }

  const span = startSpan(state.langfuseTrace ?? null, 'text-to-sql', {
    query: state.request.query,
    queryType: state.queryType,
  })

  try {
    const sqlService = new TextToSqlService(state.env.DB)

    // 個人完攀模板：未登入時直接回傳
    if (
      state.sqlTemplate &&
      TextToSqlService.isPersonalTemplate(state.sqlTemplate) &&
      !state.userId
    ) {
      const result = await handleLoginRequired(state)
      endSpan(span, { output: { path: 'login_required' } })
      return result
    }

    // === SQL 路徑 ===
    if (state.queryType === 'sql') {
      const result = await handleSqlPath(state, sqlService, span)
      return result
    }

    // === Hybrid 路徑 ===
    if (state.queryType === 'hybrid') {
      const result = await handleHybridPath(state, sqlService, span)
      return result
    }

    // === Clarification-needed 路徑 ===
    if (state.queryType === 'clarification-needed') {
      const result = await handleClarificationPath(state, span)
      return result
    }

    endSpan(span, { output: { path: 'noop' } })
    return {}
  } catch (err) {
    endSpan(span, { level: 'ERROR', metadata: { error: String(err) } })
    throw err
  }
}

// SQL 路徑：執行 SQL 模板，組裝自然語言回答
async function handleSqlPath(
  state: GraphState,
  sqlService: TextToSqlService,
  span: ReturnType<typeof startSpan>
): Promise<Partial<GraphState>> {
  const { request, pipelineConfig, queryService } = state
  const { query } = request

  if (!state.sqlTemplate || !TextToSqlService.isSupported(state.sqlTemplate)) {
    endSpan(span, { output: { path: 'sql', fallback: 'no_template' } })
    return fallbackToRag('no_template')
  }

  // 「最難 / 最簡單的路線」：清單依數值難度排序，必要時從分佈模板改成清單（GT-078）
  const sorted = applyGradeSortIntent(
    state.sqlTemplate,
    { ...(state.sqlParams || {}) } as Record<string, unknown>,
    query
  )
  const template = sorted.template

  try {
    const params = sorted.params

    // 個人完攀模板注入 user_id
    if (TextToSqlService.isPersonalTemplate(template)) {
      params.user_id = state.userId
    }

    // 需要岩場 ID 的模板：解析 crag_name → crag_id
    if (params.crag_name && !params.crag_id) {
      const crags = state.preloadedCrags ?? []
      const areas = state.preloadedAreas ?? []
      const locationFilter = queryService.extractLocationFilter(query, crags, areas)
      if (locationFilter?.cragIds?.length) {
        params.crag_id = locationFilter.cragIds[0]
      } else {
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
        endSpan(span, { output: { path: 'sql', fallback: 'route_not_found' } })
        return fallbackToRag('route_not_found')
      }
      params.route_id = route.id
    }

    // 清單模板：限制回傳筆數
    const isListTemplate = [
      'LIST_ROUTES_BY_CRITERIA',
      'LIST_ROUTES_AT_GRADE',
      'ROUTES_WITH_VIDEOS',
    ].includes(template)
    if (isListTemplate && params.limit == null) {
      params.limit = pipelineConfig.list_response_limit
    }

    // 執行 SQL 模板
    const result = await sqlService.execute(template, params)

    if (result.rows.length === 0) {
      // 個人模板空結果：直接回傳友善訊息
      if (TextToSqlService.isPersonalTemplate(template)) {
        const emptyResult = await handleEmptyPersonalResponse(state, template, span)
        return emptyResult
      }
      endSpan(span, { output: { path: 'sql', fallback: 'empty_result' } })
      return fallbackToRag('empty_result')
    }

    // 用 LLM provider 組裝自然語言回答
    const assemblyRows = isListTemplate
      ? result.rows.map(({ description, ...rest }) => rest)
      : result.rows
    const assemblyMaxTokens = Math.min(200 + result.rows.length * 30, 2000)

    const resultMeta = { total: result.total, sort: result.sort }
    const resultHeader = buildSqlResultHeader({
      template,
      rows: assemblyRows,
      params,
      meta: resultMeta,
    })
    const formattedRows = [resultHeader, ...assemblyRows.map((r) => formatSqlRowForLLM(r))]
      .filter(Boolean)
      .join('\n')
    const assemblyPrompt = SQL_RESULT_ASSEMBLY_PROMPT.replace('{query}', query)
      .replace('{count}', String(result.rows.length))
      .replace('{total}', String(result.total ?? result.rows.length))
      .replace('{results}', formattedRows)

    let answer: string
    let tokenBreakdownUpdate: GraphState['tokenBreakdown'] = {}

    if (state.llmProvider) {
      const llmResult = await state.llmProvider.chat([{ role: 'user', content: assemblyPrompt }], {
        model: pipelineConfig.lightweight_model,
        thinking: false,
        maxTokens: assemblyMaxTokens,
      })
      answer = llmResult.content || formatSqlFallback(result.rows, template, resultMeta)
      if (llmResult.usage) {
        tokenBreakdownUpdate = {
          text_to_sql: {
            ...llmResult.usage,
            model: pipelineConfig.lightweight_model,
            estimated: false,
          },
        }
      } else {
        const estP = Math.ceil(assemblyPrompt.length / 2)
        const estC = Math.ceil(answer.length / 2)
        tokenBreakdownUpdate = {
          text_to_sql: {
            prompt_tokens: estP,
            completion_tokens: estC,
            total_tokens: estP + estC,
            model: pipelineConfig.lightweight_model,
            estimated: true,
          },
        }
      }
    } else {
      answer = formatSqlFallback(result.rows, template, resultMeta)
      const estP = Math.ceil(assemblyPrompt.length / 2)
      const estC = Math.ceil(answer.length / 2)
      tokenBreakdownUpdate = {
        text_to_sql: {
          prompt_tokens: estP,
          completion_tokens: estC,
          total_tokens: estP + estC,
          model: pipelineConfig.lightweight_model,
          estimated: true,
        },
      }
    }

    const traceUpdate = {
      text_to_sql: {
        template,
        row_count: result.rows.length,
        ...(result.total !== undefined ? { total_count: result.total } : {}),
        ...(params.sort ? { sort: params.sort } : {}),
        path: 'sql',
      },
    }

    // tokenBreakdown 寫入 trace（earlyReturn 不經過 engine 的 postPipelineProcessing）
    const mergedTokenBreakdown = {
      ...state.tokenBreakdown,
      ...tokenBreakdownUpdate,
    }
    if (Object.keys(mergedTokenBreakdown).length > 0) {
      Object.assign(traceUpdate, { token_breakdown: mergedTokenBreakdown })
    }

    // 計算 token 總和
    const allTokenBreakdown = mergedTokenBreakdown
    const totalTokens = Object.values(allTokenBreakdown).reduce((sum, v) => {
      if (v && typeof v === 'object' && 'total_tokens' in v)
        return sum + ((v as { total_tokens: number }).total_tokens ?? 0)
      return sum
    }, 0)

    const prepared = prepareSqlAnswer(answer, template, result.rows)
    const queryId = await queryService.logQuery({
      privateContext: privateTurn(state.request.query, state.request.chat_history),
      userId: state.userId ?? null,
      query,
      response: prepared.answer,
      sources: prepared.sources,
      latencyMs: Date.now() - state.startTime,
      tokenCount:
        totalTokens > 0 ? totalTokens : (tokenBreakdownUpdate.text_to_sql?.total_tokens ?? null),
      queryType: 'sql',
      modelUsed: pipelineConfig.lightweight_model,
      retrievalScore: 0,
      selfReflectionTriggered: 0,
      pipelineTrace: JSON.stringify({ ...state.trace, ...traceUpdate }),
    })

    const response = {
      ...prepared,
      query_id: queryId,
      query_route: 'sql' as const,
    }

    // 個人模板不快取
    if (canCacheAnswer(state.request, response) && !TextToSqlService.isPersonalTemplate(template)) {
      await state.env.CACHE.put(state.cacheKey, JSON.stringify(response), {
        expirationTtl: state.cacheTtl,
      })
    }

    endSpan(span, {
      output: { path: 'sql', template, rowCount: result.rows.length },
    })

    return {
      earlyReturn: response,
      tokenBreakdown: tokenBreakdownUpdate,
      trace: traceUpdate,
    }
  } catch (err) {
    if (err instanceof Error && err.message === 'LOGIN_REQUIRED') {
      const result = await handleLoginRequired(state)
      endSpan(span, { output: { path: 'login_required' } })
      return result
    }
    const errorMessage = err instanceof Error ? err.message : String(err)
    const fallbackReason = err instanceof SqlExecutionError ? 'sql_error' : 'unknown_error'
    endSpan(span, {
      level: 'ERROR',
      metadata: { error: errorMessage, fallback: fallbackReason },
    })
    return {
      ...fallbackToRag(fallbackReason),
      trace: { sql_error: errorMessage },
    }
  }
}

// Hybrid 路徑：撈取候選集
async function handleHybridPath(
  state: GraphState,
  sqlService: TextToSqlService,
  span: ReturnType<typeof startSpan>
): Promise<Partial<GraphState>> {
  if (state.sqlTemplate && TextToSqlService.isPersonalTemplate(state.sqlTemplate)) {
    endSpan(span, {
      output: {
        path: 'hybrid',
        fallback: 'personal_template_not_supported_in_hybrid',
      },
    })
    return fallbackToRag('personal_template_not_supported_in_hybrid')
  }

  const result = await recommendationCandidates(state, sqlService)
  endSpan(span, { output: result.trace.text_to_sql })
  return result
}

// Clarification 路徑：組裝回問
async function handleClarificationPath(
  state: GraphState,
  span: ReturnType<typeof startSpan>
): Promise<Partial<GraphState>> {
  const { request, queryService } = state
  const { query } = request

  let answer: string
  let options: string[]

  if (state.clarificationType === 'intent') {
    answer = '你是想要：\nA. 列出符合條件的路線清單\n還是\nB. 根據你的程度個人化推薦？'
    options = ['A. 查詢清單', 'B. 個人化推薦']
  } else {
    // missing-crag
    answer = '請問是哪個岩場的路線？'
    options = []
  }

  const traceUpdate = {
    text_to_sql: {
      path: 'clarification',
      clarification_type: state.clarificationType,
    },
  }

  const queryId = await queryService.logQuery({
    privateContext: privateTurn(state.request.query, state.request.chat_history),
    userId: state.userId ?? null,
    query,
    response: answer,
    sources: [],
    latencyMs: Date.now() - state.startTime,
    tokenCount: 0,
    queryType: 'clarification-needed',
    modelUsed: state.effectiveLlmModel,
    pipelineTrace: JSON.stringify({ ...state.trace, ...traceUpdate }),
  })

  endSpan(span, {
    output: {
      path: 'clarification',
      clarificationType: state.clarificationType,
    },
  })

  return {
    earlyReturn: {
      answer,
      sources: [],
      query_id: queryId,
      suggested_questions: [],
      clarification_needed: true,
      clarification_options: options,
      query_route: 'clarification',
    },
    trace: traceUpdate,
  }
}

// 未登入回應
async function handleLoginRequired(state: GraphState): Promise<Partial<GraphState>> {
  const { request, queryService } = state
  const queryId = await queryService.logQuery({
    privateContext: privateTurn(state.request.query, state.request.chat_history),
    userId: null,
    query: request.query,
    response: '請先登入才能查詢個人完攀紀錄。',
    sources: [],
    latencyMs: Date.now() - state.startTime,
    tokenCount: 0,
    queryType: 'sql',
    modelUsed: state.effectiveLlmModel,
    pipelineTrace: Object.keys(state.trace).length > 0 ? JSON.stringify(state.trace) : undefined,
  })
  return {
    earlyReturn: {
      answer: '請先登入才能查詢個人完攀紀錄。',
      sources: [],
      query_id: queryId,
      suggested_questions: [],
      query_route: 'sql',
    },
  }
}

// 個人模板空結果：直接回傳友善訊息，不走 RAG
async function handleEmptyPersonalResponse(
  state: GraphState,
  template: string,
  span: ReturnType<typeof startSpan>
): Promise<Partial<GraphState>> {
  const { request, queryService } = state

  const messageMap: Record<string, string> = {
    MY_ASCENT_LIST: '你目前還沒有完攀紀錄喔！去紀錄你的第一條路線吧 🧗',
    MY_ASCENT_COUNT: '你目前還沒有完攀紀錄。',
    MY_ASCENT_BY_TYPE: '你目前還沒有完攀紀錄。',
    MY_ASCENT_AT_CRAG: '你在這個岩場還沒有完攀紀錄。',
    MY_ASCENT_BY_DATE: '你目前還沒有完攀紀錄。',
    MY_HIGHEST_GRADE: '你目前還沒有完攀紀錄，無法查詢最高難度。',
    MY_RATED_ROUTES: '你目前還沒有評分過任何路線。',
  }
  const answer = messageMap[template] ?? '你目前還沒有相關紀錄。'

  const traceUpdate = {
    text_to_sql: { template, row_count: 0, path: 'sql', empty_personal: true },
  }

  const queryId = await queryService.logQuery({
    privateContext: privateTurn(state.request.query, state.request.chat_history),
    userId: state.userId ?? null,
    query: request.query,
    response: answer,
    sources: [],
    latencyMs: Date.now() - state.startTime,
    tokenCount: 0,
    queryType: 'sql',
    modelUsed: state.effectiveLlmModel,
    pipelineTrace: JSON.stringify({ ...state.trace, ...traceUpdate }),
  })

  endSpan(span, { output: { path: 'sql', template, empty_personal: true } })

  return {
    earlyReturn: {
      answer,
      sources: [],
      query_id: queryId,
      suggested_questions: [],
      query_route: 'sql' as const,
    },
    trace: traceUpdate,
  }
}

// Fallback：回復為 complex，讓 pipeline 繼續走 RAG
function fallbackToRag(reason: string): Partial<GraphState> {
  return {
    queryType: 'complex',
    trace: { sql_fallback: true, sql_fallback_reason: reason },
  }
}
