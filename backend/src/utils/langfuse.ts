import { Langfuse, LangfuseSpanClient, LangfuseTraceClient } from 'langfuse'
import type { Env } from '../types'

/** Parent type: trace or span — both support .generation() and .span() */
export type LangfuseParent = LangfuseTraceClient | LangfuseSpanClient

/**
 * 每次請求建立一個新的 Langfuse client 實例（request-scoped）
 * env 不含 keys 時回傳 null（靜默降級）
 */
export function createLangfuseClient(env: Env): Langfuse | null {
  if (!env.LANGFUSE_PUBLIC_KEY || !env.LANGFUSE_SECRET_KEY) return null
  return new Langfuse({
    publicKey: env.LANGFUSE_PUBLIC_KEY,
    secretKey: env.LANGFUSE_SECRET_KEY,
    baseUrl: env.LANGFUSE_BASEURL ?? 'https://cloud.langfuse.com',
    environment: env.LANGFUSE_TRACING_ENVIRONMENT,
    flushAt: 10,
    flushInterval: 5000,
  })
}

/** 建立一個新 trace，代表一次完整的 AI 問答請求 */
export function createTrace(
  langfuse: Langfuse | null,
  opts: {
    name: string
    userId?: string
    sessionId?: string
    input: unknown
    metadata?: Record<string, unknown>
  }
): LangfuseTraceClient | null {
  if (!langfuse) return null
  return langfuse.trace({
    name: opts.name,
    userId: opts.userId,
    sessionId: opts.sessionId,
    input: opts.input,
    metadata: opts.metadata,
  })
}

/** 在 parent（trace 或 span）下建立一個子 span */
export function startSpan(
  parent: LangfuseParent | null,
  name: string,
  input?: unknown
): LangfuseSpanClient | null {
  if (!parent) return null
  return parent.span({ name, input })
}

/** 結束一個 span */
export function endSpan(
  span: LangfuseSpanClient | null,
  opts: {
    output?: unknown
    metadata?: Record<string, unknown>
    level?: 'DEFAULT' | 'DEBUG' | 'WARNING' | 'ERROR'
  } = {}
): void {
  if (!span) return
  span.end({
    output: opts.output,
    metadata: opts.metadata,
    level: opts.level,
  })
}

/**
 * 記錄一次 LLM 呼叫（model、prompt、completion、token usage）
 * parent 可以是 trace 或 span，generation 會掛在 parent 下（形成巢狀層級）
 */
export function logGeneration(
  parent: LangfuseParent | null,
  opts: {
    name: string
    model: string
    input: unknown
    output?: string
    usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number }
    metadata?: Record<string, unknown>
    startTime?: Date
    endTime?: Date
    level?: 'DEFAULT' | 'DEBUG' | 'WARNING' | 'ERROR'
  }
): void {
  if (!parent) return
  // 呼叫端在 LLM 回應後才記錄：沒給時間時以現在為結束時間，
  // 有 metadata.duration_ms 時往回推開始時間，讓 generation 有延遲
  const endTime = opts.endTime ?? new Date()
  const durationMs = opts.metadata?.duration_ms
  const startTime =
    opts.startTime ??
    (typeof durationMs === 'number' ? new Date(endTime.getTime() - durationMs) : undefined)
  parent.generation({
    name: opts.name,
    model: opts.model,
    input: opts.input,
    output: opts.output,
    usage: opts.usage,
    metadata: opts.metadata,
    startTime,
    endTime,
    level: opts.level,
  })
}

/** judge 分數的量尺，放進 score metadata 方便在 Langfuse 篩選時對照 */
const JUDGE_SCORE_SCALES = {
  groundedness: '0-1',
  quality: '1-4',
  constraint_ok: 'boolean',
} as const

const JUDGE_COMMENT_MAX = 500

/**
 * 把 judge 結果送成 trace 層級的 Langfuse score，讓回答品質能篩選、看趨勢。
 * 掛在 trace 上（不掛在當下的 span），同一個請求不論從哪個 span 呼叫都落在同一處。
 * groundedness 與 quality 都解析失敗時視為 judge 沒給出可用結果，整組不送。
 * 任何錯誤都吞掉：觀測失敗不能影響回答。
 */
export function logJudgeScores(
  parent: LangfuseParent | null,
  result: {
    groundedness: number | null
    quality: number | null
    constraint_ok: boolean
    rawResponse: string | null
  },
  opts: { model: string; namePrefix?: string }
): void {
  if (!parent) return
  if (result.groundedness === null && result.quality === null) return
  try {
    const prefix = opts.namePrefix ?? 'judge'
    const comment = result.rawResponse ? result.rawResponse.slice(0, JUDGE_COMMENT_MAX) : undefined
    const send = (
      dim: keyof typeof JUDGE_SCORE_SCALES,
      value: number,
      dataType: 'NUMERIC' | 'BOOLEAN'
    ) =>
      parent.client.score({
        traceId: parent.traceId,
        name: `${prefix}.${dim}`,
        value,
        dataType,
        comment,
        metadata: { model: opts.model, scale: JUDGE_SCORE_SCALES[dim] },
      })
    if (result.groundedness !== null) send('groundedness', result.groundedness, 'NUMERIC')
    if (result.quality !== null) send('quality', result.quality, 'NUMERIC')
    send('constraint_ok', result.constraint_ok ? 1 : 0, 'BOOLEAN')
  } catch (err) {
    console.error(
      '[langfuse] judge score failed:',
      err instanceof Error ? err.message : String(err)
    )
  }
}

/** flushLangfuse 最多跑幾輪；每輪會等完所有進行中的 ingestion 請求 */
const LANGFUSE_FLUSH_MAX_ROUNDS = 10

/** SDK queue 裡還沒送出的事件數；queue 只能從 persisted property 'queue' 讀到 */
function queuedEventCount(langfuse: Langfuse): number {
  const queue = langfuse.getPersistedProperty<unknown[]>(
    'queue' as Parameters<Langfuse['getPersistedProperty']>[0]
  )
  return Array.isArray(queue) ? queue.length : 0
}

/**
 * 強制 flush，在 Cloudflare Workers waitUntil 中呼叫。
 *
 * 不能只用 flushAsync：請求進行中 queue 滿 flushAt 筆或計時器到時，SDK 會自動送一批，
 * 那些 ingestion 請求沒人等，flushAsync 只等它自己送的最後一批。
 * waitUntil 一結束，Workers 會取消還沒完成的 fetch，於是請求尾段的事件
 * （judge generation 之後的 judge.* score、judge / self-reflection span 結束）整批或半批遺失。
 * shutdownAsync 會送出 queue、等所有進行中的 ingestion 請求、再送一次；
 * 反覆到 queue 清空，resolve 時所有事件都已送達。
 */
export async function flushLangfuse(langfuse: Langfuse | null): Promise<void> {
  if (!langfuse) return
  for (let round = 0; round < LANGFUSE_FLUSH_MAX_ROUNDS; round++) {
    await langfuse.shutdownAsync()
    if (queuedEventCount(langfuse) === 0) return
  }
}

/**
 * 等背景工作全部結束（allSettled）；等待期間新加入的 promise 也會等到。
 * 背景工作可能再註冊背景工作（例如串流模式的 post-response judge 觸發 shadow judge），
 * 只 allSettled 一次的快照會漏掉後加入的那些，它們寫的 Langfuse 事件就趕不上最後一次 flush。
 */
export async function settleBackgroundWork(work: Promise<unknown>[]): Promise<void> {
  let settled = 0
  while (settled < work.length) {
    const batch = work.slice(settled)
    settled = work.length
    await Promise.allSettled(batch)
  }
}

// Re-export types for consumers
export type { LangfuseSpanClient, LangfuseTraceClient }
