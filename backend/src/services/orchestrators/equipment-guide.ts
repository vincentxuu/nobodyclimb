import { privateTurn } from '../../utils/ai-privacy'
import { checkOutput } from '../../utils/guardrails'
import { sumTokenBreakdown } from '../core/types'
import { equipmentGuide } from '../domain/equipment-guide'
import type { PipelineContext } from './pipeline/types'

// 兩個引擎共用。分類已完成，保留原始解析紀錄和實際用量，不估算未呼叫的生成模型。
export async function answerEquipmentQuestion(
  ctx: Pick<
    PipelineContext,
    | 'request'
    | 'pipelineConfig'
    | 'queryService'
    | 'trace'
    | 'tokenBreakdown'
    | 'startTime'
    | 'userId'
    | 'carryOverContext'
    | 'retrievalQuery'
  >
) {
  if (ctx.carryOverContext || ctx.retrievalQuery) return null
  const { request, pipelineConfig, tokenBreakdown } = ctx
  const guide = equipmentGuide(request)
  if (!guide) return null

  const { output: answer, trace: guardrails } = checkOutput(
    guide,
    pipelineConfig.max_output_length,
    pipelineConfig.system_prompt_leakage_patterns
  )
  const tokenCount = sumTokenBreakdown(tokenBreakdown)
  const trace = {
    ...ctx.trace,
    answer_source: 'equipment-guide',
    guardrails_output: guardrails,
    token_breakdown: tokenBreakdown,
  }
  const queryId = await ctx.queryService.logQuery({
    userId: ctx.userId ?? null,
    privateContext: privateTurn(request.query, request.chat_history),
    query: request.query,
    response: answer,
    sources: [],
    latencyMs: Date.now() - ctx.startTime,
    tokenCount,
    queryType: 'general-knowledge',
    modelUsed: 'equipment-guide',
    isHighConsumption: tokenCount > pipelineConfig.high_consumption_threshold,
    pipelineTrace: JSON.stringify(trace),
  })
  return {
    trace,
    earlyReturn: { answer, sources: [], query_id: queryId, suggested_questions: [] },
  }
}
