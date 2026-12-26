import { TimeoutError } from '../../utils/timeout'

/**
 * Workers AI 暫時性錯誤：容量不足（3040: Capacity temporarily exceeded）與上游 5xx。
 *
 * 這類錯誤通常在 1 秒內就回來，稍等再打一次多半會成功；
 * 但 429／3036（額度、速率限制）短時間重試沒有用，不算在內。
 * 我們自己的 TimeoutError 也不算：時間已經用完，交給呼叫方的逾時降級。
 */
const TRANSIENT_AI_ERROR_RE =
  /\b3040\b|capacity temporarily exceeded|temporarily unavailable|service unavailable|bad gateway|gateway timeout|internal server error|\b(?:500|502|503|504)\b/i

export function isTransientAIError(err: unknown): boolean {
  if (err instanceof TimeoutError) return false
  const message =
    err instanceof Error ? err.message : typeof err === 'string' ? err : String(err ?? '')
  if (TRANSIENT_AI_ERROR_RE.test(message)) return true
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const status = (err as { status: unknown }).status
    return typeof status === 'number' && status >= 500 && status <= 504
  }
  return false
}

export interface TransientRetryOptions {
  /** 整段呼叫的截止時間（epoch ms）；剩餘時間不足 minRemainingMs 就不重試 */
  deadlineAt?: number
  /** 重試前等待（ms），預設 500 */
  backoffMs?: number
  /** 重試至少要留下的時間（ms），預設 6000（約 600 個 output token） */
  minRemainingMs?: number
  /** 額外條件，例如串流已經送出 token 就不能重來 */
  shouldRetry?: (err: unknown) => boolean
  /** 決定重試時呼叫（寫 trace 用） */
  onRetry?: (err: unknown) => void
}

export const TRANSIENT_RETRY_BACKOFF_MS = 500
export const TRANSIENT_RETRY_MIN_REMAINING_MS = 6000

/**
 * 暫時性錯誤只重試一次，且只在時間預算還夠的時候。
 * 第二次仍失敗就把錯誤往外丟，由呼叫方決定降級方式。
 */
export async function withTransientRetry<T>(
  fn: () => Promise<T>,
  opts: TransientRetryOptions = {}
): Promise<T> {
  const backoffMs = opts.backoffMs ?? TRANSIENT_RETRY_BACKOFF_MS
  const minRemainingMs = opts.minRemainingMs ?? TRANSIENT_RETRY_MIN_REMAINING_MS
  try {
    return await fn()
  } catch (err) {
    if (!isTransientAIError(err)) throw err
    if (opts.shouldRetry && !opts.shouldRetry(err)) throw err
    if (opts.deadlineAt !== undefined) {
      const remaining = opts.deadlineAt - Date.now() - backoffMs
      if (remaining < minRemainingMs) throw err
    }
    opts.onRetry?.(err)
    if (backoffMs > 0) await new Promise((resolve) => setTimeout(resolve, backoffMs))
    return await fn()
  }
}
