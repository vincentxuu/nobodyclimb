import { judgeAnswer } from '../../../tools/judge-answer'
import { PipelineContext, PipelineStep } from '../types'

/**
 * self-reflection 因低 groundedness 觸發 loopBack 時，engine 會從 retrieval 重跑到 judge，
 * 同一個 trace 上第二次跑的 judge 是在評重生成的回答，score 要記成 judge.regen.*。
 * 用 loop_history 的 reason 判斷，tool_fallback 之類的 loop 發生在首次 judge 之前，不算重評。
 */
export function isRegenJudge(ctx: Pick<PipelineContext, 'trace'>): boolean {
  const history = ctx.trace.loop_history as Array<{ reason?: string }> | undefined
  return Array.isArray(history) && history.some((e) => e?.reason === 'low-groundedness')
}

export const judgeStep: PipelineStep = {
  id: 'judge',
  name: 'Judge 品質評估',
  description: '評估回答的 groundedness 和 quality，注入免責聲明',
  phase: 'evaluation',
  defaultEnabled: true,
  defaultOrder: 12,
  requires: ['answer'],
  provides: ['groundedness', 'quality'],
  skipWhen: [
    {
      field: 'queryType',
      operator: 'in',
      value: ['general-knowledge', 'sql', 'clarification-needed'],
    },
  ],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    const { pipelineConfig, prompts, trace } = ctx

    if (ctx.streamingMode) return ctx

    const ERROR_ANSWERS = new Set([
      '抱歉，AI 回答生成超時，請稍後再試。',
      '抱歉，AI 服務暫時發生問題，請稍後再試。',
      '抱歉，無法生成回答，請稍後再試。',
      '抱歉，目前無法生成回答，請換個方式提問或稍後再試。',
    ])
    if (ctx.degradedStages?.includes('llm-generation') || ERROR_ANSWERS.has(ctx.answer ?? '')) {
      trace.judge_detail = { skipped: true, reason: 'generation_failed_or_timeout' }
      return ctx
    }

    const result = await judgeAnswer(
      { runJudge: ctx.queryService.runJudge.bind(ctx.queryService) },
      {
        query: ctx.request.query,
        context: ctx.context ?? '',
        answer: ctx.answer ?? '',
        parsedAnswer: ctx.parsedAnswer ?? '',
        cannotAnswer: ctx.cannotAnswer,
        config: {
          lightweight_model: pipelineConfig.lightweight_model,
          judge_timeout_ms: pipelineConfig.judge_timeout_ms,
          // carry-over 文件放在 context 最前面，視窗不放寬會把檢索結果整段切掉
          judge_context_truncate:
            pipelineConfig.judge_context_truncate + (ctx.carryOverContext?.length ?? 0),
          groundedness_disclaimer_low: pipelineConfig.groundedness_disclaimer_low,
          groundedness_disclaimer_mid: pipelineConfig.groundedness_disclaimer_mid,
          max_output_length: pipelineConfig.max_output_length,
          system_prompt_leakage_patterns: pipelineConfig.system_prompt_leakage_patterns,
        },
        judgePromptTemplate: prompts['JUDGE_PROMPT'],
        ...(isRegenJudge(ctx) ? { scoreNamePrefix: 'judge.regen' } : {}),
      }
    )

    ctx.groundedness = result.groundedness
    ctx.quality = result.quality
    ctx.answer = result.answer
    if (result.usage) {
      ctx.tokenBreakdown.judge = {
        ...result.usage,
        model: pipelineConfig.lightweight_model,
        estimated: false,
      }
    }
    trace.judge_detail = result.trace.judge_detail
    trace.guardrails_output = result.trace.guardrails_output

    return ctx
  },
}
