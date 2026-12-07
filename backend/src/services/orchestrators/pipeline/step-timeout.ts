import type { PipelineConfig, PipelineContext, StepId } from './types'

/**
 * text-to-sql step 的外層保險：組答案的模型呼叫本身以 generation_timeout_ms 為上限，
 * 再留給 SQL 執行、影片查詢、logQuery 與 KV 寫入的餘裕。
 */
export const TEXT_TO_SQL_STEP_MARGIN_MS = 5000

/** 取得單一 step 的超時上限（ms）；0 代表不設上限 */
export function getStepTimeout(
  stepId: StepId,
  config: PipelineConfig,
  ctx?: PipelineContext
): number {
  switch (stepId) {
    case 'hyde':
      return config.hyde_timeout_ms
    case 'multi-query':
      return config.multi_query_timeout_ms
    case 'embedding':
      return config.embedding_timeout_ms
    case 'hybrid-search': {
      // Plan-and-Execute 路徑需要更多時間（planning + execution + synthesis）
      const strategy =
        config.rag_strategy === 'auto' ? (ctx?.strategyHint ?? 'baseline') : config.rag_strategy
      if (strategy === 'plan-execute') {
        return (
          config.planning_timeout_ms +
          config.synthesis_timeout_ms +
          config.plan_execute_max_steps * config.plan_step_timeout_ms
        )
      }
      return config.search_timeout_ms
    }
    case 'text-to-sql':
      return config.generation_timeout_ms + TEXT_TO_SQL_STEP_MARGIN_MS
    case 'llm-generation':
      return config.generation_timeout_ms
    case 'judge':
      return config.judge_timeout_ms
    case 'self-reflection':
      return config.judge_timeout_ms
    default:
      return 0
  }
}
