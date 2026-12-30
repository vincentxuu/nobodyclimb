import { canCacheAnswer, privateTurn } from '../../../../utils/ai-privacy'
import { checkOutput } from '../../../../utils/guardrails'
import { logGeneration } from '../../../../utils/langfuse'
import { normalizeAIResult, toLangfuseUsage, warnIfOutputStarved } from '../../../core/llm-response'
import {
  callWithModelFallback,
  type ModelCallMeta,
  modelCallMetaOf,
} from '../../../core/model-fallback'
import { buildThinkingParams } from '../../../core/model-params'
import { limitRouteRecommendations } from '../../../core/recommendation-count'
import { buildPersonalizedSystemPrompt } from '../../../domain/personalization'
import { answerEquipmentQuestion } from '../../equipment-guide'
import {
  gradeSelectionPrompt,
  needsGradeSelection,
  renderGradeSelection,
} from '../../recommendation-candidates'
import { LLMResponse, PipelineContext, PipelineStep } from '../types'
import {
  buildHybridCandidateSources,
  mergeCarryOverSources,
  parseSuggestedQuestions,
  pickMentionedSources,
} from '../utils'

export const llmGenerationStep: PipelineStep = {
  id: 'llm-generation',
  name: 'LLM 回答生成',
  description: '使用 RAG context 生成回答，含 GK 通識路徑和串流模式',
  phase: 'generation',
  defaultEnabled: true,
  defaultOrder: 11,
  requires: [],
  provides: ['answer', 'rawAnswer', 'suggestedQuestions', 'parsedAnswer'],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    const {
      env,
      request,
      pipelineConfig,
      prompts,
      gatewayOptions,
      tokenBreakdown,
      trace,
      queryService,
    } = ctx
    const { query } = request

    const effectiveLlmModel = ctx.effectiveLlmModel ?? pipelineConfig.llm_model

    // Workers AI 容量不足（3040）等暫時性錯誤：時間預算（generation_timeout_ms）還夠就重試一次，
    // 否則把錯誤往外丟，由 engine 降級（hybrid 列候選路線，其他路徑回友善錯誤）
    const generationDeadline = Date.now() + pipelineConfig.generation_timeout_ms
    const recordRetry = (err: unknown) => {
      trace.generation_retry = {
        reason: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200),
      }
    }
    // 實際回答的模型（主模型重試仍 3040 → 備援模型）；寫進 trace、token 統計與 ai_query_logs.model_used
    const recordModel = (meta: ModelCallMeta) => {
      trace.generation_model = meta
      ctx.generationModelUsed = meta.model_used
    }
    // 主模型帶 rejectIfBusy（忙碌立刻回 3040）→ 0.5s → 再一次 → 備援模型（一般排隊）
    const generate = async <T>(
      call: (model: string, runOptions: Record<string, unknown> | undefined) => Promise<T>,
      extra: { shouldRetry?: (err: unknown) => boolean } = {}
    ): Promise<{ result: T; meta: ModelCallMeta }> => {
      try {
        const out = await callWithModelFallback(call, {
          primaryModel: effectiveLlmModel,
          fallbackModel: pipelineConfig.fallback_model,
          runOptions: gatewayOptions,
          deadlineAt: generationDeadline,
          shouldRetry: extra.shouldRetry,
          onRetry: recordRetry,
        })
        recordModel(out.meta)
        return out
      } catch (err) {
        // 備援也失敗或不能切：meta 留在 trace，錯誤交給 engine 降級（hybrid 列候選路線）
        const meta = modelCallMetaOf(err)
        if (meta) trace.generation_model = meta
        throw err
      }
    }

    // GK 通識路徑
    // 生成一律關 thinking：參數依模型家族由 buildThinkingParams 統一決定
    // （GLM / DeepSeek / Kimi → chat_template_kwargs、Qwen3 → budget_tokens: 0、Mistral 等不加）
    if (ctx.queryType === 'general-knowledge') {
      const guide = await answerEquipmentQuestion(ctx)
      if (guide) {
        ctx.trace = guide.trace
        ctx.earlyReturn = guide.earlyReturn
        return ctx
      }
      const gkPersonalized = buildPersonalizedSystemPrompt(
        ctx.memorySummary ?? null,
        ctx.ascentContext ?? null,
        ctx.abilityLevel ?? null,
        prompts['GENERAL_KNOWLEDGE_SYSTEM_PROMPT']
      )
      const gkMessages = [
        { role: 'system', content: gkPersonalized },
        { role: 'user', content: query },
      ]
      const gkStartedAt = new Date()
      // inputs 依實際呼叫的模型建立：備援模型的 thinking 參數依它自己的家族
      const { result: llmResult, meta: gkMeta } = await generate(
        (model, runOptions) =>
          (env.AI.run as Function)(
            model,
            {
              messages: gkMessages,
              max_tokens: pipelineConfig.max_tokens_gk,
              ...buildThinkingParams(model, false),
            },
            runOptions
          ) as Promise<unknown>
      )
      const gkModel = gkMeta.model_used
      const llmNorm = normalizeAIResult(llmResult)
      warnIfOutputStarved(llmNorm, 'llm-generation-gk', gkModel)
      const rawAnswer = llmNorm.text || '抱歉，無法生成回答，請稍後再試。'
      logGeneration(ctx.currentLfSpan ?? ctx.langfuseTrace ?? null, {
        name: 'llm-generation-gk',
        startTime: gkStartedAt,
        model: gkModel,
        input: gkMessages,
        output: rawAnswer,
        usage: toLangfuseUsage(llmNorm.usage),
        metadata: { ...gkMeta },
      })
      const { answer: rawGkAnswer, suggested_questions } = parseSuggestedQuestions(rawAnswer)
      const { output: gkFiltered, trace: gkOutputTrace } = checkOutput(
        rawGkAnswer,
        pipelineConfig.max_output_length,
        pipelineConfig.system_prompt_leakage_patterns
      )
      const answer = gkFiltered || '抱歉，無法生成回答，請稍後再試。'
      trace.guardrails_output = gkOutputTrace

      if (llmNorm.usage) {
        tokenBreakdown.main_generation = {
          prompt_tokens: llmNorm.usage.prompt_tokens,
          completion_tokens: llmNorm.usage.completion_tokens,
          total_tokens: llmNorm.usage.total_tokens,
          model: gkModel,
          estimated: false,
        }
      } else {
        const estP = Math.ceil((gkPersonalized.length + query.length) / 2)
        const estC = Math.ceil(answer.length / 2)
        tokenBreakdown.main_generation = {
          prompt_tokens: estP,
          completion_tokens: estC,
          total_tokens: estP + estC,
          model: gkModel,
          estimated: true,
        }
      }
      if (Object.keys(tokenBreakdown).length > 0) trace.token_breakdown = tokenBreakdown

      // Circuit Breaker：LLM generation 成功（Workers AI 正常回應）
      if (ctx.circuitBreaker) {
        ctx.circuitBreaker.recordSuccess().catch(() => {})
      }

      const totalTokens = Object.values(tokenBreakdown).reduce((sum, v) => {
        if (v && typeof v === 'object' && 'total_tokens' in v)
          return sum + ((v as { total_tokens: number }).total_tokens ?? 0)
        return sum
      }, 0)

      if (ctx.userId && ctx.waitUntilCtx) {
        trace.memory_extraction = { triggered: true, async: true }
      } else {
        trace.memory_extraction = {
          triggered: false,
          async: false,
          reason: ctx.userId ? 'no_ctx' : 'anonymous',
        }
      }

      const queryId = await queryService.logQuery({
        privateContext: privateTurn(ctx.request.query, ctx.request.chat_history),
        userId: ctx.userId ?? null,
        query,
        response: answer,
        sources: [],
        latencyMs: Date.now() - ctx.startTime,
        tokenCount:
          totalTokens > 0
            ? totalTokens
            : (llmNorm.usage?.total_tokens ??
              Math.ceil((gkPersonalized.length + query.length + answer.length) / 2)),
        queryType: 'general-knowledge',
        modelUsed: gkModel,
        retrievalScore: 0,
        selfReflectionTriggered: 0,
        isHighConsumption: (totalTokens || 0) > pipelineConfig.high_consumption_threshold,
        hydeTriggered: false,
        pipelineTrace: Object.keys(trace).length > 0 ? JSON.stringify(trace) : undefined,
      })

      const response = {
        answer,
        sources: [] as import('../../../../types').AISource[],
        query_id: queryId,
        suggested_questions,
      }
      if (canCacheAnswer(ctx.request, response) && answer !== '抱歉，無法生成回答，請稍後再試。') {
        await env.CACHE.put(ctx.cacheKey, JSON.stringify(response), { expirationTtl: ctx.cacheTtl })
      }

      if (ctx.userId && ctx.waitUntilCtx) {
        env.requestMemoryExtraction?.()
      }

      ctx.earlyReturn = response
      return ctx
    }

    // RAG 路徑（含 hybrid 分支）
    const retrievedContext =
      ctx.queryType === 'hybrid' && ctx.sqlContext
        ? ctx.sqlContext
        : (ctx.context ?? '目前沒有找到相關資料。')
    // 追問時把上一輪來源的完整文件放在檢索結果前面，讓「這些路線」有東西可指
    // self-reflection loopBack 重跑時 ctx.context 可能已含該區塊，用 startsWith 避免重複 prepend
    const context =
      ctx.carryOverContext && !retrievedContext.startsWith(ctx.carryOverContext)
        ? `${ctx.carryOverContext}\n\n---\n\n${retrievedContext}`
        : retrievedContext
    // 寫回 ctx.context，否則 judge / self-reflection 只拿檢索結果評分，會把引用上一輪路線的回答判為 ungrounded
    if (ctx.carryOverContext || ctx.sqlContext) ctx.context = context
    const selectGrades = needsGradeSelection(ctx)
    const prompt = selectGrades
      ? `使用者問題：${query}\n本輪候選：\n${retrievedContext}`
      : prompts['QUERY_TEMPLATE'].replace('{context}', context).replace('{query}', query)

    const recentHistory = ctx.recentHistory
    const historyLLMMessages = recentHistory.slice(-pipelineConfig.chat_history_depth).map((m) => ({
      role: m.role as 'user' | 'assistant',
      content:
        m.role === 'assistant'
          ? m.content.slice(0, pipelineConfig.assistant_history_truncate)
          : m.content,
    }))

    const personalizedSystemPrompt = buildPersonalizedSystemPrompt(
      ctx.memorySummary ?? null,
      ctx.ascentContext ?? null,
      ctx.abilityLevel ?? null,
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
    ctx.llmMessages = llmMessages

    let rawLLMAnswer: string
    let llmUsage: LLMResponse['usage'] | undefined

    if (ctx.streamingMode && ctx.onToken) {
      const onToken = ctx.onToken
      // 已經送出 token 就不能重來（使用者會看到重複的開頭），只重試串流尚未開始的失敗
      let streamed = false
      const { result: streamedText } = await generate(
        (model, runOptions) =>
          queryService.streamLLMGeneration(
            model,
            llmMessages,
            pipelineConfig.max_tokens_generation,
            runOptions,
            async (token: string) => {
              if (selectGrades) return
              streamed = true
              await onToken(token)
            }
          ),
        { shouldRetry: () => !streamed }
      )
      rawLLMAnswer = streamedText
      if (!rawLLMAnswer) rawLLMAnswer = '抱歉，無法生成回答，請稍後再試。'
    } else {
      const ragStartedAt = new Date()
      const { result: llmResult, meta: ragMeta } = await generate(
        (model, runOptions) =>
          (env.AI.run as Function)(
            model,
            {
              messages: llmMessages,
              max_tokens: pipelineConfig.max_tokens_generation,
              ...buildThinkingParams(model, false),
            },
            runOptions
          ) as Promise<unknown>
      )
      const llmNorm = normalizeAIResult(llmResult)
      warnIfOutputStarved(llmNorm, 'llm-generation-rag', ragMeta.model_used)
      rawLLMAnswer = llmNorm.text || '抱歉，無法生成回答，請稍後再試。'
      llmUsage = llmNorm.usage
        ? {
            prompt_tokens: llmNorm.usage.prompt_tokens,
            completion_tokens: llmNorm.usage.completion_tokens,
            total_tokens: llmNorm.usage.total_tokens,
          }
        : undefined
      logGeneration(ctx.currentLfSpan ?? ctx.langfuseTrace ?? null, {
        name: 'llm-generation-rag',
        startTime: ragStartedAt,
        model: ragMeta.model_used,
        input: llmMessages,
        output: rawLLMAnswer,
        usage: toLangfuseUsage(llmNorm.usage),
        metadata: { ...ragMeta },
      })
    }

    const answeredModel = ctx.generationModelUsed ?? effectiveLlmModel
    if (llmUsage) {
      tokenBreakdown.main_generation = { ...llmUsage, model: answeredModel, estimated: false }
    } else {
      const msgLen = llmMessages.reduce((sum, m) => sum + m.content.length, 0)
      const estP = Math.ceil(msgLen / 2)
      const estC = Math.ceil(rawLLMAnswer.length / 2)
      tokenBreakdown.main_generation = {
        prompt_tokens: estP,
        completion_tokens: estC,
        total_tokens: estP + estC,
        model: answeredModel,
        estimated: true,
      }
    }

    // Circuit Breaker：LLM generation 成功（Workers AI 正常回應）
    if (ctx.circuitBreaker) {
      ctx.circuitBreaker.recordSuccess().catch(() => {})
    }

    const selection =
      selectGrades && ctx.sqlCandidates
        ? renderGradeSelection(rawLLMAnswer, ctx.sqlCandidates, query, ctx.recommendationIntent)
        : undefined
    if (selection) {
      // Judge 的輸入有長度上限，先給它實際入選的資料，再放其他候選。
      // 不把模型的回答當成證據，僅使用查詢到的欄位與條件。
      const evidence = selection.rows.map(
        ({ id, name, grade, crag_name, area_name, route_type, height, description }) =>
          [id, name, grade, crag_name, area_name, route_type, height, description]
            .filter(Boolean)
            .join(' · ')
      )
      ctx.context = [
        ctx.carryOverContext,
        ctx.recommendationIntent?.notice,
        ...evidence,
        retrievedContext,
      ]
        .filter(Boolean)
        .join('\n')
      rawLLMAnswer = selection.answer
      trace.selection_fallback = selection.fallback
    }
    ctx.rawAnswer = rawLLMAnswer
    let { answer: parsedAnswer, suggested_questions } = parseSuggestedQuestions(rawLLMAnswer)

    if (trace.generation && suggested_questions.length > 0) {
      ;(trace.generation as Record<string, unknown>).suggested_questions = suggested_questions
    }
    if (!parsedAnswer) {
      parsedAnswer = '抱歉，目前無法生成回答，請換個方式提問或稍後再試。'
    }

    ctx.parsedAnswer = parsedAnswer
    ctx.suggestedQuestions = suggested_questions

    const cannotAnswer =
      parsedAnswer.includes('超出我的知識範圍') ||
      parsedAnswer.includes('找不到相關資訊') ||
      parsedAnswer.includes('找不到符合條件') ||
      parsedAnswer.includes('找不到相關路線') ||
      parsedAnswer.includes('無法提供任何推薦或建議')

    ctx.cannotAnswer = cannotAnswer
    // 回答有提到的上一輪路線併入 sources：來源卡片、連結注入、下一輪追問的來源鏈都靠它
    // hybrid 沒有檢索 sources，改用回答有提到的 SQL 候選路線（來源卡片、路線連結、下一輪追問都靠它）
    const retrievedSources =
      ctx.queryType === 'hybrid' && ctx.sqlCandidates && ctx.sqlCandidates.length > 0
        ? [
            ...(ctx.sources ?? []),
            ...pickMentionedSources(parsedAnswer, buildHybridCandidateSources(ctx.sqlCandidates)),
          ]
        : ctx.sources
    const finalSources = cannotAnswer
      ? []
      : selection
        ? buildHybridCandidateSources(selection.rows)
        : mergeCarryOverSources(parsedAnswer, ctx.carryOverSources, retrievedSources)
    ctx.sources = finalSources

    // 注入路線連結
    const linkedAnswer =
      !cannotAnswer && finalSources.length > 0
        ? queryService.injectRouteLinks(parsedAnswer, finalSources)
        : parsedAnswer
    const answer = limitRouteRecommendations(linkedAnswer, query, finalSources)

    ctx.answer = answer
    if (selection && ctx.streamingMode) await ctx.onToken?.(answer)

    return ctx
  },
}
