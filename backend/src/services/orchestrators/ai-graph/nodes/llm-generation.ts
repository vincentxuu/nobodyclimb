import { canCacheAnswer, privateTurn } from '../../../../utils/ai-privacy'
import { checkOutput } from '../../../../utils/guardrails'
import { endSpan, startSpan } from '../../../../utils/langfuse'
import { limitRouteRecommendations } from '../../../core/recommendation-count'
import { buildPersonalizedSystemPrompt } from '../../../domain/personalization'
import { answerEquipmentQuestion } from '../../equipment-guide'
import {
  buildHybridCandidateSources,
  mergeCarryOverSources,
  parseSuggestedQuestions,
  pickMentionedSources,
} from '../../pipeline/utils'
import {
  gradeSelectionPrompt,
  needsGradeSelection,
  renderGradeSelection,
} from '../../recommendation-candidates'
import { ChatMessage } from '../providers/types'
import { GraphState } from '../state'

export async function llmGenerationNode(state: GraphState): Promise<Partial<GraphState>> {
  const { pipelineConfig, prompts, trace, tokenBreakdown, queryService, request } = state
  const { query } = request

  const effectiveLlmModel = state.effectiveLlmModel ?? pipelineConfig.llm_model

  if (state.queryType === 'general-knowledge') {
    const guide = await answerEquipmentQuestion(state)
    if (guide) {
      // 非串流圖會繼續評分，judge 必須收到與交付給使用者相同的正文。
      const { answer } = guide.earlyReturn
      return { ...guide, answer, parsedAnswer: answer, rawAnswer: answer, suggestedQuestions: [] }
    }
  }

  const span = startSpan(state.langfuseTrace ?? null, 'llm-generation', {
    model: effectiveLlmModel,
    queryType: state.queryType,
  })

  try {
    // GK 通識路徑
    if (state.queryType === 'general-knowledge') {
      const gkPersonalized = buildPersonalizedSystemPrompt(
        state.memorySummary ?? null,
        state.ascentContext ?? null,
        state.abilityLevel ?? null,
        prompts['GENERAL_KNOWLEDGE_SYSTEM_PROMPT']
      )

      const gkMessages: ChatMessage[] = [
        { role: 'system', content: gkPersonalized },
        { role: 'user', content: query },
      ]

      const llmResult = await state.llmProvider!.chat(gkMessages, {
        model: effectiveLlmModel,
        thinking: false,
        maxTokens: pipelineConfig.max_tokens_gk,
        gatewayOptions: state.gatewayOptions,
      })

      const rawAnswer = llmResult.content || '抱歉，無法生成回答，請稍後再試。'
      const { answer: rawGkAnswer, suggested_questions } = parseSuggestedQuestions(rawAnswer)
      const { output: gkFiltered, trace: gkOutputTrace } = checkOutput(
        rawGkAnswer,
        pipelineConfig.max_output_length,
        pipelineConfig.system_prompt_leakage_patterns
      )
      const answer = gkFiltered || '抱歉，無法生成回答，請稍後再試。'

      const newTokenBreakdown = { ...tokenBreakdown }
      if (llmResult.usage) {
        newTokenBreakdown.main_generation = {
          ...llmResult.usage,
          model: effectiveLlmModel,
          estimated: false,
        }
      } else {
        const estP = Math.ceil((gkPersonalized.length + query.length) / 2)
        const estC = Math.ceil(answer.length / 2)
        newTokenBreakdown.main_generation = {
          prompt_tokens: estP,
          completion_tokens: estC,
          total_tokens: estP + estC,
          model: effectiveLlmModel,
          estimated: true,
        }
      }

      const totalTokens = Object.values(newTokenBreakdown).reduce((sum, v) => {
        if (v && typeof v === 'object' && 'total_tokens' in v)
          return sum + ((v as { total_tokens: number }).total_tokens ?? 0)
        return sum
      }, 0)

      let memoryTrace: Record<string, unknown>
      if (state.userId && state.waitUntilCtx) {
        memoryTrace = { triggered: true, async: true }
      } else {
        memoryTrace = {
          triggered: false,
          async: false,
          reason: state.userId ? 'no_ctx' : 'anonymous',
        }
      }

      const queryId = await queryService.logQuery({
        privateContext: privateTurn(state.request.query, state.request.chat_history),
        userId: state.userId ?? null,
        query,
        response: answer,
        sources: [],
        latencyMs: Date.now() - state.startTime,
        tokenCount:
          totalTokens > 0
            ? totalTokens
            : (llmResult.usage?.total_tokens ??
              Math.ceil((gkPersonalized.length + query.length + answer.length) / 2)),
        queryType: 'general-knowledge',
        modelUsed: effectiveLlmModel,
        retrievalScore: 0,
        selfReflectionTriggered: 0,
        isHighConsumption: (totalTokens || 0) > pipelineConfig.high_consumption_threshold,
        hydeTriggered: false,
        pipelineTrace: Object.keys(trace).length > 0 ? JSON.stringify(trace) : undefined,
      })

      const sources: import('../../../../types').AISource[] = []
      const gkResponse = { answer, sources, query_id: queryId, suggested_questions }
      if (canCacheAnswer(state.request, gkResponse))
        await state.env.CACHE.put(state.cacheKey, JSON.stringify(gkResponse), {
          expirationTtl: state.cacheTtl,
        })

      // Circuit Breaker：LLM generation 成功
      if (state.circuitBreaker) {
        state.circuitBreaker.recordSuccess().catch(() => {})
      }

      // 非同步記憶體萃取
      if (state.userId && state.waitUntilCtx) {
        state.env.requestMemoryExtraction?.()
      }

      endSpan(span, { output: { answerLength: answer.length, queryType: 'general-knowledge' } })
      return {
        answer,
        rawAnswer,
        suggestedQuestions: suggested_questions,
        tokenBreakdown: newTokenBreakdown,
        trace: { guardrails_output: gkOutputTrace, memory_extraction: memoryTrace },
        earlyReturn: gkResponse,
      }
    }

    // RAG 路徑（含 hybrid 分支）
    const retrievedContext =
      state.queryType === 'hybrid' && state.sqlContext
        ? state.sqlContext
        : (state.context ?? '目前沒有找到相關資料。')
    // 追問時把上一輪來源的完整文件放在檢索結果前面，讓「這些路線」有東西可指
    // self-reflection loopBack 重跑時 state.context 可能已含該區塊，用 startsWith 避免重複 prepend
    const context =
      state.carryOverContext && !retrievedContext.startsWith(state.carryOverContext)
        ? `${state.carryOverContext}\n\n---\n\n${retrievedContext}`
        : retrievedContext
    const selectGrades = needsGradeSelection(state)
    const prompt = selectGrades
      ? `使用者問題：${query}\n本輪候選：\n${retrievedContext}`
      : prompts['QUERY_TEMPLATE'].replace('{context}', context).replace('{query}', query)

    const recentHistory = state.recentHistory
    const historyLLMMessages = recentHistory.slice(-pipelineConfig.chat_history_depth).map((m) => ({
      role: m.role as 'user' | 'assistant',
      content:
        m.role === 'assistant'
          ? m.content.slice(0, pipelineConfig.assistant_history_truncate)
          : m.content,
    }))

    const personalizedSystemPrompt = buildPersonalizedSystemPrompt(
      state.memorySummary ?? null,
      state.ascentContext ?? null,
      state.abilityLevel ?? null,
      selectGrades ? gradeSelectionPrompt(query) : prompts['SYSTEM_PROMPT']
    )

    const llmMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      {
        role: 'system' as const,
        content: personalizedSystemPrompt,
      },
      ...historyLLMMessages,
      { role: 'user' as const, content: prompt },
    ]

    let rawLLMAnswer: string
    let llmUsage:
      | { prompt_tokens: number; completion_tokens: number; total_tokens: number }
      | undefined

    if (state.streamingMode && state.onToken) {
      // client 已中斷就不要再花一次 LLM 呼叫
      if (state.abortSignal?.aborted)
        throw new DOMException('The operation was aborted', 'AbortError')
      const streamResult = await state.llmProvider!.streamChat(llmMessages, {
        model: effectiveLlmModel,
        thinking: false,
        maxTokens: pipelineConfig.max_tokens_generation,
        gatewayOptions: state.gatewayOptions,
        onToken: selectGrades ? async () => {} : state.onToken,
        signal: state.abortSignal,
      })
      rawLLMAnswer = streamResult.content || '抱歉，無法生成回答，請稍後再試。'
      llmUsage = streamResult.usage
    } else {
      const llmResult = await state.llmProvider!.chat(llmMessages, {
        model: effectiveLlmModel,
        thinking: false,
        maxTokens: pipelineConfig.max_tokens_generation,
        gatewayOptions: state.gatewayOptions,
      })
      rawLLMAnswer = llmResult.content || '抱歉，無法生成回答，請稍後再試。'
      llmUsage = llmResult.usage
    }

    const newTokenBreakdown = { ...tokenBreakdown }
    if (llmUsage) {
      newTokenBreakdown.main_generation = {
        ...llmUsage,
        model: effectiveLlmModel,
        estimated: false,
      }
    } else {
      const msgLen = llmMessages.reduce((sum, m) => sum + m.content.length, 0)
      const estP = Math.ceil(msgLen / 2)
      const estC = Math.ceil(rawLLMAnswer.length / 2)
      newTokenBreakdown.main_generation = {
        prompt_tokens: estP,
        completion_tokens: estC,
        total_tokens: estP + estC,
        model: effectiveLlmModel,
        estimated: true,
      }
    }

    // Circuit Breaker：LLM generation 成功
    if (state.circuitBreaker) {
      state.circuitBreaker.recordSuccess().catch(() => {})
    }

    const selection =
      selectGrades && state.sqlCandidates
        ? renderGradeSelection(rawLLMAnswer, state.sqlCandidates, query)
        : undefined
    if (selection) {
      rawLLMAnswer = selection.answer
    }
    let { answer: parsedAnswer, suggested_questions } = parseSuggestedQuestions(rawLLMAnswer)

    const generationTrace: Record<string, unknown> = {}
    if (selection) generationTrace.selection_fallback = selection.fallback
    if (suggested_questions.length > 0) {
      generationTrace.suggested_questions = suggested_questions
    }

    if (!parsedAnswer) {
      parsedAnswer = '抱歉，目前無法生成回答，請換個方式提問或稍後再試。'
    }

    const cannotAnswer =
      parsedAnswer.includes('超出我的知識範圍') ||
      parsedAnswer.includes('找不到相關資訊') ||
      parsedAnswer.includes('找不到符合條件') ||
      parsedAnswer.includes('找不到相關路線') ||
      parsedAnswer.includes('無法提供任何推薦或建議')

    // 回答有提到的上一輪路線併入 sources：來源卡片、連結注入、下一輪追問的來源鏈都靠它
    const finalSources = cannotAnswer
      ? []
      : selection
        ? buildHybridCandidateSources(selection.rows)
        : mergeCarryOverSources(
            parsedAnswer,
            state.carryOverSources,
            state.queryType === 'hybrid'
              ? [
                  ...(state.sources ?? []),
                  ...pickMentionedSources(
                    parsedAnswer,
                    buildHybridCandidateSources(state.sqlCandidates)
                  ),
                ]
              : state.sources
          )

    // 注入路線連結
    const linkedAnswer =
      !cannotAnswer && finalSources.length > 0
        ? queryService.injectRouteLinks(parsedAnswer, finalSources)
        : parsedAnswer
    const answer = limitRouteRecommendations(linkedAnswer, query, finalSources)

    if (selection && state.streamingMode) await state.onToken?.(answer)
    endSpan(span, { output: { answerLength: answer.length } })

    return {
      rawAnswer: rawLLMAnswer,
      answer,
      parsedAnswer,
      suggestedQuestions: suggested_questions,
      cannotAnswer,
      sources: finalSources,
      llmMessages,
      tokenBreakdown: newTokenBreakdown,
      trace: { generation: generationTrace },
      // 同 pipeline step：有 carry-over 時把合併後的 context 寫回，judge 才看得到
      ...(state.carryOverContext ? { context } : {}),
    }
  } catch (err) {
    endSpan(span, { level: 'ERROR', metadata: { error: String(err) } })
    throw err
  }
}
