import { injectRouteLinks, routeTypeLabel } from '../../core/documents'
import { recommendationLimit } from '../../core/recommendation-count'
import type { PipelineContext } from './types'
import { buildHybridCandidateSources, candidateTitle } from './utils'

export const GENERATION_TIMEOUT_ANSWER = '抱歉，AI 回答生成超時，請稍後再試。'

/** hybrid 候選清單的開頭說明，依失敗原因區分 */
const HYBRID_FALLBACK_INTRO = {
  timeout: 'AI 回答生成逾時',
  unavailable: 'AI 服務目前較忙碌，暫時無法生成完整回答',
} as const

type GenerationFallbackReason = keyof typeof HYBRID_FALLBACK_INTRO

/** hybrid 有 SQL 候選集時，把前幾條路線當成回答；沒有候選集回傳 false */
function applyHybridCandidateFallback(
  ctx: PipelineContext,
  reason: GenerationFallbackReason
): boolean {
  const candidates = ctx.queryType === 'hybrid' ? ctx.sqlCandidates : undefined
  if (!candidates || candidates.length === 0) return false
  const limit = Math.min(
    ctx.pipelineConfig?.list_response_limit ?? 10,
    recommendationLimit(ctx.request?.query ?? '')
  )
  const shown = candidates.slice(0, limit)
  const lines = shown
    .filter((r) => candidateTitle(r))
    .map((r) => {
      const parts = [
        r.grade,
        r.route_type ? routeTypeLabel(String(r.route_type)) : null,
        r.crag_name,
      ]
        .filter((v) => typeof v === 'string' && v)
        .join('，')
      return `- ${candidateTitle(r)}${parts ? `（${parts}）` : ''}`
    })
  const sources = buildHybridCandidateSources(shown)
  const body = `${ctx.recommendationIntent?.notice ?? ''}${HYBRID_FALLBACK_INTRO[reason]}，先列出資料中符合條件的路線（共 ${lines.length} 條）：\n\n${lines.join('\n')}`
  ctx.sources = sources
  ctx.answer = injectRouteLinks(body, sources)
  ctx.trace.generation_fallback = 'hybrid_candidates'
  ctx.trace.generation_fallback_reason = reason
  return true
}

/**
 * llm-generation 逾時（generation_timeout_ms）後的降級回答。
 *
 * Hybrid 路徑在生成前已經有 SQL 候選集（符合條件的路線），逾時時直接列出前幾條，
 * 跟 text-to-sql 組答案逾時改用格式化結果的做法一致，使用者不會只拿到「生成超時」。
 * 其他路徑沒有可直接呈現的結構化資料，維持原本的超時訊息。
 */
export function applyGenerationTimeoutFallback(ctx: PipelineContext): void {
  if (!applyHybridCandidateFallback(ctx, 'timeout')) ctx.answer = GENERATION_TIMEOUT_ANSWER
}

/**
 * llm-generation 遇到 Workers AI 暫時性錯誤（3040 容量不足、5xx），且重試後仍失敗或時間不夠重試。
 * hybrid 與逾時一樣列出候選路線並回傳 true；其他路徑回傳 false，由 engine 給友善錯誤訊息。
 */
export function applyGenerationUnavailableFallback(ctx: PipelineContext): boolean {
  return applyHybridCandidateFallback(ctx, 'unavailable')
}
