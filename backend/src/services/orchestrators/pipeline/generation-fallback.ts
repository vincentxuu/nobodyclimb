import { injectRouteLinks, routeTypeLabel } from '../../core/documents'
import type { PipelineContext } from './types'
import { buildHybridCandidateSources } from './utils'

export const GENERATION_TIMEOUT_ANSWER = '抱歉，AI 回答生成超時，請稍後再試。'

/**
 * llm-generation 逾時（generation_timeout_ms）後的降級回答。
 *
 * Hybrid 路徑在生成前已經有 SQL 候選集（符合條件的路線），逾時時直接列出前幾條，
 * 跟 text-to-sql 組答案逾時改用格式化結果的做法一致，使用者不會只拿到「生成超時」。
 * 其他路徑沒有可直接呈現的結構化資料，維持原本的超時訊息。
 */
export function applyGenerationTimeoutFallback(ctx: PipelineContext): void {
  const candidates = ctx.queryType === 'hybrid' ? ctx.sqlCandidates : undefined
  if (!candidates || candidates.length === 0) {
    ctx.answer = GENERATION_TIMEOUT_ANSWER
    return
  }
  const limit = ctx.pipelineConfig?.list_response_limit ?? 10
  const shown = candidates.slice(0, limit)
  const lines = shown
    .filter((r) => typeof r.name === 'string' && r.name)
    .map((r) => {
      const parts = [
        r.grade,
        r.route_type ? routeTypeLabel(String(r.route_type)) : null,
        r.crag_name,
      ]
        .filter((v) => typeof v === 'string' && v)
        .join('，')
      return `- ${r.name as string}${parts ? `（${parts}）` : ''}`
    })
  const sources = buildHybridCandidateSources(shown)
  const body = `AI 回答生成逾時，先列出資料中符合條件的路線（依難度由低到高，共 ${lines.length} 條）：\n\n${lines.join('\n')}`
  ctx.sources = sources
  ctx.answer = injectRouteLinks(body, sources)
  ctx.trace.generation_fallback = 'hybrid_candidates'
}
