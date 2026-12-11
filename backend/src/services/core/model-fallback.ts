import { isTransientAIError, withTransientRetry } from './transient-retry'

/**
 * Workers AI 主模型容量不足時的備援模型。
 *
 * production 主模型（deepseek-v4.1-flash）常遇到 `3040: Capacity temporarily exceeded`：
 * 這是 Cloudflare 端每個模型的全域容量上限，付費也避不開；同一個模型重試一次仍常失敗。
 * 換一個容量池不同、在我們 pipeline 驗證過的模型（上一個 production 模型 llama-4-scout）再答。
 *
 * ai_config `fallback_model`：不設定 = DEFAULT_FALLBACK_MODEL；空字串或 `none` = 關閉。
 */
export const DEFAULT_FALLBACK_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct'

/**
 * 切到備援模型至少要留下的時間（ms）。備援模型走一般排隊（不帶 rejectIfBusy），
 * 要能答完一段回答；與重試門檻相同（約 600 個 output token）。
 */
export const FALLBACK_MIN_REMAINING_MS = 6000

/** ai_config 原始值 → 實際使用的備援模型；空字串表示關閉 */
export function normalizeFallbackModel(raw: string | undefined | null): string {
  if (raw === undefined || raw === null) return DEFAULT_FALLBACK_MODEL
  const v = raw.trim()
  if (v === '' || v.toLowerCase() === 'none') return ''
  return v
}

/** 這次呼叫實際可用的備援模型；關閉或與主模型相同時回傳 null */
export function resolveFallbackModel(
  fallbackModel: string | undefined | null,
  primaryModel: string
): string | null {
  const v = normalizeFallbackModel(fallbackModel)
  if (!v || v === primaryModel.trim()) return null
  return v
}

/** env.AI.run 的第三個參數（gateway 等）；rejectIfBusy 只在這裡生效，不能放進 inputs */
export type AIRunOptions = Record<string, unknown>

export interface ModelCallMeta {
  /** 實際回答的模型 */
  model_used: string
  /** 是否改用備援模型 */
  fallback_used: boolean
  /** 主模型同一模型重試過 */
  retried: boolean
  /** 主模型最後的錯誤代碼／訊息摘要（有錯誤時才有） */
  primary_error?: string
  /** 備援模型也失敗時的錯誤摘要 */
  fallback_error?: string
  /** 沒有切備援的原因（主模型失敗時才有）：disabled／same_as_primary／budget／not_retryable */
  fallback_skipped?: 'disabled' | 'same_as_primary' | 'budget' | 'not_retryable'
}

export interface ModelFallbackOptions {
  primaryModel: string
  /** PipelineConfig.fallback_model（已正規化，空字串 = 關閉） */
  fallbackModel?: string | null
  /** 原本傳給 env.AI.run 的第三個參數（例如 AI Gateway）；會與 rejectIfBusy 合併 */
  runOptions?: unknown
  /** 整段呼叫的截止時間（epoch ms）；決定能否重試、能否切備援 */
  deadlineAt?: number
  backoffMs?: number
  /** 同一模型重試至少要留下的時間 */
  minRemainingMs?: number
  /** 切備援至少要留下的時間，預設 FALLBACK_MIN_REMAINING_MS */
  fallbackMinRemainingMs?: number
  /** 額外條件（例如串流已送出 token 就不能重來）；同時套用在重試與切備援 */
  shouldRetry?: (err: unknown) => boolean
  onRetry?: (err: unknown) => void
  onFallback?: (err: unknown, fallbackModel: string) => void
}

export interface ModelCallResult<T> {
  result: T
  meta: ModelCallMeta
}

/** 錯誤摘要：3040 等 Workers AI 代碼優先，否則取訊息前 120 字 */
export function summarizeAIError(err: unknown): string {
  const message =
    err instanceof Error ? err.message : typeof err === 'string' ? err : String(err ?? '')
  // Workers AI 錯誤形如「AiError: 3040: Capacity temporarily exceeded」，其次是 HTTP 5xx
  const code = message.match(/\b(\d{4}):/) ?? message.match(/\b(5\d{2})\b/)
  return code ? code[1] : message.slice(0, 120)
}

/** 合併原有的第三個參數（gateway 等）與 rejectIfBusy */
export function withRejectIfBusy(runOptions: unknown): AIRunOptions {
  const base =
    runOptions && typeof runOptions === 'object' ? (runOptions as Record<string, unknown>) : {}
  return { ...base, rejectIfBusy: true }
}

/** 備援模型用原本的第三個參數（一般排隊，不帶 rejectIfBusy） */
function plainRunOptions(runOptions: unknown): AIRunOptions | undefined {
  if (!runOptions || typeof runOptions !== 'object') return undefined
  const { rejectIfBusy: _drop, ...rest } = runOptions as Record<string, unknown>
  return rest
}

/** 主模型失敗、切備援前丟出的錯誤帶上 meta，讓呼叫方降級時也能寫 trace */
export class ModelFallbackError extends Error {
  readonly meta: ModelCallMeta
  readonly primaryError: unknown
  constructor(primaryError: unknown, meta: ModelCallMeta) {
    super(primaryError instanceof Error ? primaryError.message : String(primaryError))
    this.name = 'ModelFallbackError'
    this.meta = meta
    this.primaryError = primaryError
  }
}

/** 從降級時接到的錯誤取出 meta（沒有就回 undefined） */
export function modelCallMetaOf(err: unknown): ModelCallMeta | undefined {
  return err instanceof ModelFallbackError ? err.meta : undefined
}

/**
 * 主模型（rejectIfBusy）→ 暫時性錯誤等 backoff → 主模型再一次（rejectIfBusy）→ 備援模型（一般排隊）。
 *
 * - rejectIfBusy：模型忙碌時立刻回 3040，不在容量佇列裡等到我們自己的逾時，才有時間切備援
 * - 只有暫時性錯誤（3040／5xx，見 isTransientAIError）才重試、切備援；其他錯誤原樣丟出
 * - 時間預算（deadlineAt）不夠、備援關閉或與主模型相同時不切，丟出主模型的錯誤
 * - 備援也失敗時丟出「主模型」的錯誤（仍是暫時性錯誤，沿用呼叫方既有的降級），meta 記在 ModelFallbackError
 *
 * call 由呼叫方實作：必須以 env.AI.run(model, inputs, runOptions) 呼叫（不可把 run 取成變數），
 * inputs 要依傳入的 model 建立（buildThinkingParams 依模型家族決定）。
 */
export async function callWithModelFallback<T>(
  call: (model: string, runOptions: AIRunOptions | undefined) => Promise<T>,
  opts: ModelFallbackOptions
): Promise<ModelCallResult<T>> {
  const { primaryModel } = opts
  let retried = false
  try {
    const result = await withTransientRetry(
      () => call(primaryModel, withRejectIfBusy(opts.runOptions)),
      {
        deadlineAt: opts.deadlineAt,
        backoffMs: opts.backoffMs,
        minRemainingMs: opts.minRemainingMs,
        shouldRetry: opts.shouldRetry,
        onRetry: (err) => {
          retried = true
          opts.onRetry?.(err)
        },
      }
    )
    return { result, meta: { model_used: primaryModel, fallback_used: false, retried } }
  } catch (primaryErr) {
    if (!isTransientAIError(primaryErr)) throw primaryErr
    const base: ModelCallMeta = {
      model_used: primaryModel,
      fallback_used: false,
      retried,
      primary_error: summarizeAIError(primaryErr),
    }
    if (opts.shouldRetry && !opts.shouldRetry(primaryErr)) {
      throw new ModelFallbackError(primaryErr, { ...base, fallback_skipped: 'not_retryable' })
    }
    const fallbackModel = resolveFallbackModel(opts.fallbackModel, primaryModel)
    if (!fallbackModel) {
      const normalized = normalizeFallbackModel(opts.fallbackModel)
      throw new ModelFallbackError(primaryErr, {
        ...base,
        fallback_skipped: normalized ? 'same_as_primary' : 'disabled',
      })
    }
    if (opts.deadlineAt !== undefined) {
      const remaining = opts.deadlineAt - Date.now()
      if (remaining < (opts.fallbackMinRemainingMs ?? FALLBACK_MIN_REMAINING_MS)) {
        throw new ModelFallbackError(primaryErr, { ...base, fallback_skipped: 'budget' })
      }
    }
    opts.onFallback?.(primaryErr, fallbackModel)
    try {
      const result = await call(fallbackModel, plainRunOptions(opts.runOptions))
      return {
        result,
        meta: { ...base, model_used: fallbackModel, fallback_used: true },
      }
    } catch (fallbackErr) {
      throw new ModelFallbackError(primaryErr, {
        ...base,
        model_used: fallbackModel,
        fallback_used: true,
        fallback_error: summarizeAIError(fallbackErr),
      })
    }
  }
}
