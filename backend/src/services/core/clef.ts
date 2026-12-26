/**
 * Clef（Cloudflare 決策模型，System One API）共用呼叫
 *
 * Clef 不生成文字：給 state（情境）與 questions（choice / score / noul），
 * 回傳每題的選項、各選項機率與 confidence。用在 tool selection（core/clef-router.ts）
 * 與 shadow judge（core/clef-judge.ts）。
 *
 * 請求：env.AI.run('@cf/cloudflare/clef', { state, questions })
 * 回應：{ answers: { <題名>: { choice?, probabilities?, confidence?, score?, noul? } }, usage? }
 */

import type { Env } from '../../types'

export type ClefModel = 'clef' | 'clef-flash'

export const CLEF_MODELS: readonly ClefModel[] = ['clef', 'clef-flash']

export function isClefModel(v: unknown): v is ClefModel {
  return typeof v === 'string' && (CLEF_MODELS as readonly string[]).includes(v)
}

export type ClefQuestion =
  | { type: 'choice'; instructions?: string; criteria: Record<string, string> }
  | { type: 'score'; instructions?: string; criteria: string[] }
  | { type: 'noul'; instructions?: string }

export interface ClefAnswer {
  type?: string
  /** choice 題：選中的選項 */
  choice?: string
  /** choice 題以選項名為 key；score 題以 "0".."n-1" 為 key */
  probabilities?: Record<string, number>
  confidence?: number
  /** score 題：期望等級（0-based） */
  score?: number
  /** noul 題：答「是」的機率 */
  noul?: number
}

export interface ClefResult {
  answers: Record<string, ClefAnswer>
  usage?: { input_tokens?: number; prompt_tokens?: number }
  latencyMs: number
}

export class ClefTimeoutError extends Error {
  constructor(ms: number) {
    super(`clef timeout after ${ms}ms`)
    this.name = 'ClefTimeoutError'
  }
}

/**
 * 呼叫 Clef；逾時或回應沒有 answers 時 throw，由呼叫方決定退回哪條路徑。
 */
export async function runClef(
  env: Env,
  model: ClefModel,
  state: string,
  questions: Record<string, ClefQuestion>,
  timeoutMs: number
): Promise<ClefResult> {
  const startedAt = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ClefTimeoutError(timeoutMs)), timeoutMs)
    })
    const call = (env.AI.run as Function)(`@cf/cloudflare/${model}`, {
      state,
      questions,
    }) as Promise<unknown>
    const raw = (await Promise.race([call, timeout])) as
      | { answers?: Record<string, ClefAnswer>; result?: { answers?: Record<string, ClefAnswer> } }
      | null
      | undefined
    const answers = raw?.answers ?? raw?.result?.answers
    if (!answers || typeof answers !== 'object') throw new Error('clef response has no answers')
    const usage = (raw as { usage?: ClefResult['usage'] }).usage
    return { answers, usage, latencyMs: Date.now() - startedAt }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** choice 題選中選項的機率（沒有 probabilities 時退回 confidence） */
export function topProbability(answer: ClefAnswer | undefined): number | null {
  if (!answer) return null
  const probs = answer.probabilities
  if (probs && Object.keys(probs).length > 0) return Math.max(...Object.values(probs))
  return typeof answer.confidence === 'number' ? answer.confidence : null
}
