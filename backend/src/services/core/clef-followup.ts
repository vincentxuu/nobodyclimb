/**
 * Clef 追問偵測：判斷使用者最新一句是否依賴前文（需要帶上一輪來源、改寫成獨立問題）
 *
 * 由 ai_config `followup_model`（regex 預設 | clef | clef-flash）開關；預設只用
 * conversation-context.ts 的指代詞 regex，不會走到這裡。
 *
 * 離線評測（30 段兩輪對話，15 段需要前文）：regex 60%，clef 100%，clef-flash 76.7%，
 * llama-4-scout 80%；Clef 約 +0.2s。題目文字與評測腳本（clef-gates/bench/exp-small.ts）一字不差，
 * **不要改寫**；門檻 0.5 也與評測相同。
 *
 * Clef 失敗、逾時或回應沒有機率時退回 regex 的結果（fallback_reason 記在 trace）。
 */

import type { AIChatMessage, Env } from '../../types'
import { type ClefModel, type ClefQuestion, ClefTimeoutError, isClefModel, runClef } from './clef'
import { isFollowUpQuery } from './conversation-context'

/** 這段在 pipeline 開始前執行（與讀設定、找上一輪來源並行），不能太長 */
export const CLEF_FOLLOWUP_TIMEOUT_MS = 1500
/** P(需要前文) ≥ 此值視為追問（與離線評測相同） */
export const CLEF_FOLLOWUP_THRESHOLD = 0.5
/** 帶進 state 的歷史則數（最近 N 則） */
const HISTORY_MESSAGES = 4
/** assistant 訊息截斷長度預設（與改寫 prompt 相同） */
const DEFAULT_ASSISTANT_TRUNCATE = 600

export type FollowupDetector = 'regex' | ClefModel

const NEEDS_CONTEXT_INSTRUCTIONS =
  '使用者最新一句是否依賴前文才能理解（指代上一輪的路線/岩場、省略主詞或地點、「那 X 呢」「還有嗎」），需要改寫成獨立問題才能檢索？若這句話本身就是完整、獨立的新問題，回答否。'

export function buildFollowupState(
  query: string,
  recentHistory: AIChatMessage[],
  assistantTruncate = DEFAULT_ASSISTANT_TRUNCATE
): string {
  const hist = recentHistory
    .slice(-HISTORY_MESSAGES)
    .map((m) => {
      const content = m.role === 'assistant' ? m.content.slice(0, assistantTruncate) : m.content
      return `${m.role === 'user' ? '使用者' : '助理'}：${content}`
    })
    .join('\n')
  return `攀岩問答系統的多輪對話。\n對話歷史：\n${hist}\n\n使用者最新一句：${query}`
}

export function buildFollowupQuestions(): Record<string, ClefQuestion> {
  return { needs_context: { type: 'noul', instructions: NEEDS_CONTEXT_INSTRUCTIONS } }
}

export interface FollowupDecision {
  isFollowUp: boolean
  /** 實際做決定的是誰（Clef 失敗退回時為 regex） */
  detector: FollowupDetector
  /** 設定要用的偵測器（ai_config followup_model） */
  configured: FollowupDetector
  /** regex 的判斷（一律計算，方便對照） */
  regex: boolean
  /** Clef 回答「需要前文」的機率 */
  clef_prob?: number | null
  latency_ms?: number
  /** Clef 沒被採用的原因：timeout | error | invalid */
  fallback_reason?: 'timeout' | 'error' | 'invalid'
}

/** ai_config followup_model → 偵測器；未知值、空字串都視為 regex */
export function parseFollowupModel(v: unknown): FollowupDetector {
  return isClefModel(v) ? v : 'regex'
}

/**
 * 追問偵測。沒有對話歷史時一律不是追問、不呼叫 Clef；設定為 regex 時與原本 isFollowUpQuery 完全相同。
 * 不會 throw。
 */
export async function detectFollowUp(params: {
  env: Env
  model: FollowupDetector
  query: string
  recentHistory: AIChatMessage[]
  assistantTruncate?: number
  timeoutMs?: number
}): Promise<FollowupDecision> {
  const { env, model, query, recentHistory } = params
  const regex = isFollowUpQuery(query, recentHistory)
  const base = { regex, configured: model }
  if (model === 'regex' || recentHistory.length === 0) {
    return { ...base, isFollowUp: regex, detector: 'regex' }
  }
  const startedAt = Date.now()
  try {
    const res = await runClef(
      env,
      model,
      buildFollowupState(query, recentHistory, params.assistantTruncate),
      buildFollowupQuestions(),
      params.timeoutMs ?? CLEF_FOLLOWUP_TIMEOUT_MS
    )
    const p = res.answers.needs_context?.noul
    if (typeof p !== 'number' || Number.isNaN(p)) {
      return {
        ...base,
        isFollowUp: regex,
        detector: 'regex',
        latency_ms: res.latencyMs,
        fallback_reason: 'invalid',
      }
    }
    return {
      ...base,
      isFollowUp: p >= CLEF_FOLLOWUP_THRESHOLD,
      detector: model,
      clef_prob: Math.round(p * 10000) / 10000,
      latency_ms: res.latencyMs,
    }
  } catch (err) {
    return {
      ...base,
      isFollowUp: regex,
      detector: 'regex',
      latency_ms: Date.now() - startedAt,
      fallback_reason: err instanceof ClefTimeoutError ? 'timeout' : 'error',
    }
  }
}
