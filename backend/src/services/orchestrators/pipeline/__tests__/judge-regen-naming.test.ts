import { describe, expect, it, vi } from 'vitest'
import { judgeStep } from '../steps/judge'
import type { PipelineContext } from '../types'

// production 上一個重生成的回答在同一個 trace 出現兩組 judge.* score。
// 實際跑的路徑是 pipeline self-reflection 的低 groundedness loopBack：engine 從 retrieval 重跑，
// 第二次經過的是 judge step（不是 self-reflection 內帶 scoreNamePrefix 的 runJudge），所以沒有前綴。

function makeCtx(loopHistory?: Array<{ reason: string }>) {
  const runJudge = vi.fn(async () => ({
    groundedness: 0.8,
    quality: 3,
    constraint_ok: true,
    rawResponse: '{}',
    contextChars: 3,
    contextTruncated: false,
  }))
  const trace: Record<string, unknown> = {}
  if (loopHistory) trace.loop_history = loopHistory
  const ctx = {
    request: { query: 'q' },
    context: 'ctx',
    answer: '回答',
    parsedAnswer: '回答',
    streamingMode: false,
    tokenBreakdown: {},
    trace,
    prompts: { JUDGE_PROMPT: 'p' },
    pipelineConfig: {
      lightweight_model: 'm',
      judge_timeout_ms: 1000,
      judge_context_truncate: 2000,
      groundedness_disclaimer_low: 0.3,
      groundedness_disclaimer_mid: 0.5,
      max_output_length: 5000,
      system_prompt_leakage_patterns: [],
    },
    queryService: { runJudge },
  } as unknown as PipelineContext
  return { ctx, runJudge }
}

describe('judge step score 命名', () => {
  it('首次 judge 不帶前綴（記成 judge.*）', async () => {
    const { ctx, runJudge } = makeCtx()
    await judgeStep.execute(ctx)
    const opts = (runJudge.mock.calls[0] as unknown[])[3] as Record<string, unknown>
    expect(opts.scoreNamePrefix).toBeUndefined()
  })

  it('self-reflection 低 groundedness loopBack 後重跑的 judge 記成 judge.regen.*', async () => {
    const { ctx, runJudge } = makeCtx([{ reason: 'low-groundedness' }])
    await judgeStep.execute(ctx)
    const opts = (runJudge.mock.calls[0] as unknown[])[3] as Record<string, unknown>
    expect(opts.scoreNamePrefix).toBe('judge.regen')
  })

  it('tool_fallback loop（發生在首次 judge 之前）不算重評', async () => {
    const { ctx, runJudge } = makeCtx([{ reason: 'tool_fallback' }])
    await judgeStep.execute(ctx)
    const opts = (runJudge.mock.calls[0] as unknown[])[3] as Record<string, unknown>
    expect(opts.scoreNamePrefix).toBeUndefined()
  })
})
