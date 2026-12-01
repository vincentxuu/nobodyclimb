// Clarity Data Export 每日快照。API 一個專案一天只給 10 次、只看最近 1–3 天、資料列沒有日期，
// 所以只在每日 cron（UTC 16:00＝台灣 00:00）各拉一次 numOfDays=1（全站一次、依 URL 一次），
// 那 24 小時剛好是台灣的前一天，以該日期為 key 存進 CACHE KV。後台只讀快照，從不直接呼叫 Clarity。
import type { ClaritySummary } from '@nobodyclimb/types'
import { normalizePath } from './sources'

const ENDPOINT = 'https://www.clarity.ms/export-data/api/v1/project-live-insights'
export const CLARITY_SNAPSHOT_PREFIX = 'site-analytics:clarity:day:'
const TTL_SECONDS = 400 * 86_400

/** 一列的指標：metricName → 欄位 → 數值（Clarity 回傳的字串數字已轉成 number） */
export type ClarityMetrics = Record<string, Record<string, number>>

export interface ClaritySnapshot {
  /** 快照涵蓋的台灣日期 */
  date: string
  fetched_at: string
  site: ClarityMetrics
  urls: Record<string, ClarityMetrics>
}

type ClarityBlock = { metricName?: string; information?: Record<string, unknown>[] }

function toMetrics(row: Record<string, unknown>, skipKey?: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(row)) {
    if (k === skipKey) continue
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
    if (Number.isFinite(n)) out[k] = n
  }
  return out
}

async function pull(
  token: string,
  dimension: string | undefined,
  fetcher: typeof fetch
): Promise<ClarityBlock[]> {
  const url = new URL(ENDPOINT)
  url.searchParams.set('numOfDays', '1')
  if (dimension) url.searchParams.set('dimension1', dimension)
  const res = await fetcher(url.toString(), {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`Clarity HTTP ${res.status}: ${text.slice(0, 200)}`)
  const body = JSON.parse(text) as unknown
  if (!Array.isArray(body)) throw new Error('Clarity 回應不是陣列')
  return body as ClarityBlock[]
}

export function parseSiteBlocks(blocks: ClarityBlock[]): ClarityMetrics {
  const site: ClarityMetrics = {}
  for (const b of blocks) {
    if (!b.metricName) continue
    // 沒有維度時每個指標通常只有一列；多列就逐欄加總
    const merged: Record<string, number> = {}
    for (const row of b.information ?? []) {
      for (const [k, v] of Object.entries(toMetrics(row))) merged[k] = (merged[k] ?? 0) + v
    }
    site[b.metricName] = merged
  }
  return site
}

export function parseUrlBlocks(blocks: ClarityBlock[]): Record<string, ClarityMetrics> {
  const urls: Record<string, ClarityMetrics> = {}
  for (const b of blocks) {
    if (!b.metricName) continue
    for (const row of b.information ?? []) {
      const urlKey = Object.keys(row).find((k) => /^url$/i.test(k))
      if (!urlKey || typeof row[urlKey] !== 'string') continue
      const path = normalizePath(row[urlKey] as string)
      urls[path] ??= {}
      urls[path][b.metricName] = toMetrics(row, urlKey)
    }
  }
  return urls
}

/** 前一天的台灣日期（YYYY-MM-DD） */
export function previousTaipeiDate(now: Date): string {
  return new Date(now.getTime() - 86_400_000).toLocaleDateString('sv-SE', {
    timeZone: 'Asia/Taipei',
  })
}

/** 每日 cron 進入點。沒設 token 就跳過；同一天已有快照就不重拉（避免重試吃掉每日額度）。 */
export async function runClarityDailySnapshot(
  env: { CLARITY_API_TOKEN?: string; CACHE?: KVNamespace },
  fetcher: typeof fetch = fetch,
  now = new Date()
): Promise<'skipped' | 'exists' | 'stored'> {
  const token = env.CLARITY_API_TOKEN?.trim()
  const kv = env.CACHE
  if (!token || !kv) return 'skipped'
  const date = previousTaipeiDate(now)
  const key = CLARITY_SNAPSHOT_PREFIX + date
  if (await kv.get(key)) return 'exists'
  const [siteBlocks, urlBlocks] = await Promise.all([
    pull(token, undefined, fetcher),
    pull(token, 'URL', fetcher),
  ])
  const snapshot: ClaritySnapshot = {
    date,
    fetched_at: now.toISOString(),
    site: parseSiteBlocks(siteBlocks),
    urls: parseUrlBlocks(urlBlocks),
  }
  await kv.put(key, JSON.stringify(snapshot), { expirationTtl: TTL_SECONDS })
  return 'stored'
}

export async function readClaritySnapshots(
  kv: KVNamespace,
  dates: string[]
): Promise<ClaritySnapshot[]> {
  const rows = await Promise.all(
    dates.map((d) => kv.get<ClaritySnapshot>(CLARITY_SNAPSHOT_PREFIX + d, 'json'))
  )
  return rows.filter((r): r is ClaritySnapshot => Boolean(r))
}

// Clarity 匯出欄位名稱沒有完整文件，依常見名稱挑；找不到就回 undefined，頁面顯示「—」。
const pick = (m: Record<string, number> | undefined, names: string[]) => {
  if (!m) return undefined
  for (const n of names) if (typeof m[n] === 'number') return m[n]
  return undefined
}

export function summarizeClarity(m: ClarityMetrics | undefined): ClaritySummary {
  if (!m) return {}
  return {
    scroll_depth: pick(m.ScrollDepth, ['averageScrollDepth', 'AverageScrollDepth', 'scrollDepth']),
    active_time_seconds: pick(m.EngagementTime, ['activeTime', 'ActiveTime']),
    total_time_seconds: pick(m.EngagementTime, ['totalTime', 'TotalTime']),
    rage_click_sessions_pct: pick(m.RageClickCount, [
      'sessionsWithMetricPercentage',
      'SessionsWithMetricPercentage',
    ]),
    dead_click_sessions_pct: pick(m.DeadClickCount, [
      'sessionsWithMetricPercentage',
      'SessionsWithMetricPercentage',
    ]),
    sessions: pick(m.Traffic, ['totalSessionCount', 'TotalSessionCount']),
  }
}
