/**
 * 讀回 app 在每個 /ai/ask trace 上寫進 gatelane 的 server-side judge 分數，給發布閘門用。
 *
 * app 的 judge（backend/src/utils/langfuse.ts logJudgeScores）會把
 * `judge.groundedness`（0–1）、`judge.quality`（1–4）、`judge.constraint_ok`（0/1）
 * 以 trace 層級 score 背景寫入 gatelane；shadow judge 用 `judge_shadow.*`，
 * self-reflection 重生成後的再評估用 `judge.regen.*`。
 *
 * 分數是非同步到達的，所以評估跑完後要輪詢（有上限的等待）。
 * 不是每條路徑都會跑 judge（general_knowledge／search_sql 不跑），
 * 所以沒有分數的題目不當 0 分，而是算進 coverage（有 judge 分數的 trace 比例），並依路徑分開回報。
 *
 * 查詢失敗只記 log、不丟例外：拿不到分數由閘門的 coverage 檢查處理。
 */

/** 只收 judge 系列分數；其他 evaluator 的分數不進閘門 */
export const JUDGE_SCORE_PATTERN = /^judge(_shadow)?\./
/** 判斷「這個 trace 有被主 judge 評過」用的分數 */
const PRIMARY_JUDGE_SCORES = ['judge.groundedness', 'judge.quality']

export interface JudgeScoreConfig {
  /** gatelane host（可帶或不帶 /api/public） */
  baseUrl: string
  publicKey: string
  secretKey: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
  log?: (message: string) => void
}

export interface JudgeItem {
  id: string
  traceId: string | null | undefined
  /** golden 題目分類（simple / complex / general-knowledge / edge-case） */
  category?: string
  /** 實際走的路徑（pipeline trace 的 tool，例如 search_routes、search_sql） */
  path?: string
}

/** traceId → 分數名稱 → 值；null 表示查詢失敗（和「查到但沒有分數」區分） */
export type ScoresByTrace = Map<string, Record<string, number> | null>

export interface ScoreStat {
  avg: number | null
  count: number
}

export interface CoverageGroup {
  /** 有 trace id 的題數（分母） */
  traced: number
  /** 有主 judge 分數的題數 */
  judged: number
  coverage: number | null
  scores: Record<string, ScoreStat>
}

export interface JudgeReport {
  source: 'gatelane'
  /** 全部題目的各分數平均 */
  scores: Record<string, ScoreStat>
  traced: number
  judged: number
  coverage: number | null
  /** 查詢失敗的 trace 數（不是沒分數，是 API 出錯） */
  fetch_errors: number
  by_category: Record<string, CoverageGroup>
  by_path: Record<string, CoverageGroup>
  /** 每題的 judge 分數（有 trace 的題目） */
  items: Array<{ id: string; trace_id: string; scores: Record<string, number> | null }>
  waited_ms: number
}

function hostOf(baseUrl: string) {
  return baseUrl.replace(/\/+$/, '').replace(/\/api\/public$/, '')
}

/** gatelane score 的數值；BOOLEAN 可能只有 stringValue "True"/"False" */
export function scoreValue(s: Record<string, unknown>): number | null {
  if (typeof s.value === 'number' && Number.isFinite(s.value)) return s.value
  if (typeof s.value === 'boolean') return s.value ? 1 : 0
  const str = typeof s.stringValue === 'string' ? s.stringValue : typeof s.value === 'string' ? s.value : null
  if (str === null) return null
  if (/^true$/i.test(str)) return 1
  if (/^false$/i.test(str)) return 0
  const n = Number(str)
  return str.trim() !== '' && Number.isFinite(n) ? n : null
}

/**
 * 查一個 trace 的 judge 分數（GET /v1/scores?traceId=）。
 * 同名分數有多筆時取最新一筆（API 依時間新到舊排序）。失敗回 null。
 */
export async function fetchTraceJudgeScores(
  cfg: JudgeScoreConfig,
  traceId: string
): Promise<Record<string, number> | null> {
  const fetchImpl = cfg.fetchImpl ?? fetch
  const log = cfg.log ?? ((m: string) => console.warn(m))
  const url = `${hostOf(cfg.baseUrl)}/v1/scores?traceId=${encodeURIComponent(traceId)}&limit=1000`
  try {
    const res = await fetchImpl(url, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${cfg.publicKey}:${cfg.secretKey}`).toString('base64')}`,
      },
      signal: AbortSignal.timeout(cfg.timeoutMs ?? 15_000),
    })
    if (!res.ok) {
      log(`[judge-scores] GET scores ${traceId} → HTTP ${res.status}`)
      return null
    }
    const body = (await res.json()) as { scores?: unknown[]; data?: unknown[] }
    const list = (body.scores ?? body.data ?? []) as Array<Record<string, unknown>>
    const out: Record<string, number> = {}
    for (const s of list) {
      const name = typeof s.name === 'string' ? s.name : ''
      if (!JUDGE_SCORE_PATTERN.test(name) || name in out) continue
      const v = scoreValue(s)
      if (v !== null) out[name] = v
    }
    return out
  } catch (err) {
    log(`[judge-scores] GET scores ${traceId} 失敗：${String(err)}`)
    return null
  }
}

const hasPrimary = (s: Record<string, number> | null | undefined) =>
  !!s && PRIMARY_JUDGE_SCORES.some((n) => n in s)

export interface CollectOptions {
  /** 最多等多久（毫秒）；0 = 只查一次 */
  maxWaitMs?: number
  pollIntervalMs?: number
  /** 連續幾輪 coverage 沒變就提早結束（沒跑 judge 的路徑永遠不會有分數，不必等滿） */
  stableRounds?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

/**
 * 輪詢各 trace 的 judge 分數，直到全部有主 judge 分數、coverage 連續 stableRounds 輪不變，或逾時。
 * 每輪只重查還沒有主 judge 分數的 trace；有等過的話，最後對已評過的 trace 補查一次，收齊稍晚到的 shadow／regen 分數。
 */
export async function collectJudgeScores(
  cfg: JudgeScoreConfig,
  traceIds: string[],
  opts: CollectOptions = {}
): Promise<{ scores: ScoresByTrace; waitedMs: number }> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = opts.now ?? Date.now
  const maxWait = opts.maxWaitMs ?? 180_000
  const interval = opts.pollIntervalMs ?? 15_000
  const stableRounds = opts.stableRounds ?? 2
  const start = now()
  const unique = [...new Set(traceIds.filter(Boolean))]
  const scores: ScoresByTrace = new Map()

  const poll = async (ids: string[]) => {
    for (const id of ids) {
      const s = await fetchTraceJudgeScores(cfg, id)
      // 查詢失敗時保留上一輪拿到的結果
      if (s !== null || !scores.has(id)) scores.set(id, s)
    }
  }
  const judgedCount = () => unique.filter((id) => hasPrimary(scores.get(id))).length

  await poll(unique)
  let last = judgedCount()
  let stable = 0
  let rounds = 0
  while (last < unique.length && now() - start < maxWait) {
    await sleep(Math.min(interval, Math.max(0, maxWait - (now() - start))))
    await poll(unique.filter((id) => !hasPrimary(scores.get(id))))
    rounds++
    const cur = judgedCount()
    stable = cur === last ? stable + 1 : 0
    last = cur
    if (stable >= stableRounds) break
  }
  if (rounds > 0) await poll(unique.filter((id) => hasPrimary(scores.get(id))))
  return { scores, waitedMs: now() - start }
}

function statsOf(values: Map<string, number[]>): Record<string, ScoreStat> {
  const out: Record<string, ScoreStat> = {}
  for (const name of [...values.keys()].sort()) {
    const arr = values.get(name) ?? []
    out[name] = {
      avg: arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null,
      count: arr.length,
    }
  }
  return out
}

class Group {
  traced = 0
  judged = 0
  values = new Map<string, number[]>()
  add(s: Record<string, number> | null | undefined) {
    this.traced++
    if (hasPrimary(s)) this.judged++
    for (const [name, v] of Object.entries(s ?? {})) {
      const arr = this.values.get(name) ?? []
      arr.push(v)
      this.values.set(name, arr)
    }
  }
  toJSON(): CoverageGroup {
    return {
      traced: this.traced,
      judged: this.judged,
      coverage: this.traced ? this.judged / this.traced : null,
      scores: statsOf(this.values),
    }
  }
}

/** 依題目彙整：全體平均、coverage，以及依分類／路徑分組。沒有 trace id 的題目不計入。 */
export function aggregateJudgeScores(
  items: JudgeItem[],
  scores: ScoresByTrace,
  waitedMs = 0
): JudgeReport {
  const all = new Group()
  const byCategory = new Map<string, Group>()
  const byPath = new Map<string, Group>()
  const perItem: JudgeReport['items'] = []
  let fetchErrors = 0
  const groupOf = (m: Map<string, Group>, key: string) => {
    let g = m.get(key)
    if (!g) m.set(key, (g = new Group()))
    return g
  }
  for (const item of items) {
    if (!item.traceId) continue
    const s = scores.get(item.traceId)
    if (s === null) fetchErrors++
    all.add(s)
    groupOf(byCategory, item.category || 'unknown').add(s)
    groupOf(byPath, item.path || 'unknown').add(s)
    perItem.push({ id: item.id, trace_id: item.traceId, scores: s ?? null })
  }
  const toObj = (m: Map<string, Group>) =>
    Object.fromEntries([...m.keys()].sort().map((k) => [k, (m.get(k) as Group).toJSON()]))
  const summary = all.toJSON()
  return {
    source: 'gatelane',
    scores: summary.scores,
    traced: summary.traced,
    judged: summary.judged,
    coverage: summary.coverage,
    fetch_errors: fetchErrors,
    by_category: toObj(byCategory),
    by_path: toObj(byPath),
    items: perItem,
    waited_ms: waitedMs,
  }
}

export function summarizeServerJudge(rows: ReadonlyArray<Record<string, unknown>>) {
  const expected = rows.filter((r) => r.judge_expected === true)
  const skipped = rows.filter((r) => r.judge_expected === false).length
  return {
    expected: expected.length,
    complete: expected.filter((r) => Number.isFinite(r.groundedness_score) && Number.isFinite(r.auto_score)).length,
    skipped,
    unknown: rows.length - expected.length - skipped,
  }
}
