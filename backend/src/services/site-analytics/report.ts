// 後台網站流量報表：依各工具設定狀態拉數字（CACHE KV 快取 1 小時），再把同一路徑的數字合併成一張表。
// 一個工具失敗不影響其他工具；錯誤訊息只回後台，不含任何 secret。
import type {
  ClarityReportData,
  SiteAnalyticsPageRow,
  SiteAnalyticsReport,
  SiteAnalyticsSection,
  SiteAnalyticsToolId,
  SiteAnalyticsToolStatus,
} from '@nobodyclimb/types'
import { readClaritySnapshots, summarizeClarity } from './clarity'
import { type AnalyticsEnv, siteAnalyticsToolStatus, trimSlash } from './config'
import {
  fetchCloudflare,
  fetchGa,
  fetchPosthog,
  googleAccessToken,
  makeRange,
  parseServiceAccount,
  type Range,
  type ServiceAccount,
} from './sources'

const CACHE_TTL = 3600
const CACHE_PREFIX = 'site-analytics:cache:v1:'
/** 合併後的頁面表只回前幾名，避免回應過大 */
const MAX_PAGE_ROWS = 200

export type ReportEnv = AnalyticsEnv & { CACHE?: KVNamespace }

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function cached<T>(
  kv: KVNamespace | undefined,
  key: string,
  load: () => Promise<T>,
  ttl = CACHE_TTL
): Promise<{ value: T; cached_at: string }> {
  if (kv) {
    const hit = await kv
      .get<{ value: T; cached_at: string }>(CACHE_PREFIX + key, 'json')
      .catch(() => null)
    if (hit) return hit
  }
  const entry = { value: await load(), cached_at: new Date().toISOString() }
  if (kv) {
    await kv.put(CACHE_PREFIX + key, JSON.stringify(entry), { expirationTtl: ttl }).catch(() => {})
  }
  return entry
}

// GA access token 只留在 isolate 記憶體，不寫進共用的 KV（避免憑證落地）。
// token 有效 1 小時，留 55 分鐘；isolate 回收後重簽一次即可。
const GA_TOKEN_TTL_MS = 55 * 60 * 1000
const gaTokenCache = new Map<string, { token: string; expiresAt: number }>()

async function gaAccessToken(sa: ServiceAccount, fetcher: typeof fetch): Promise<string> {
  const hit = gaTokenCache.get(sa.client_email)
  if (hit && hit.expiresAt > Date.now()) return hit.token
  const token = await googleAccessToken(sa, fetcher)
  gaTokenCache.set(sa.client_email, { token, expiresAt: Date.now() + GA_TOKEN_TTL_MS })
  return token
}

async function section<T>(
  status: SiteAnalyticsToolStatus,
  kv: KVNamespace | undefined,
  key: string,
  load: () => Promise<T>
): Promise<SiteAnalyticsSection<T>> {
  if (!status.pull_ready) return { status, state: 'unconfigured' }
  try {
    const { value, cached_at } = await cached(kv, key, load)
    return { status, state: 'ok', data: value, cached_at }
  } catch (error) {
    return { status, state: 'error', error: errorMessage(error) }
  }
}

function datesBetween(range: Range): string[] {
  const out: string[] = []
  const end = Date.parse(`${range.end}T00:00:00Z`)
  for (let i = range.days - 1; i >= 0; i--) {
    out.push(new Date(end - i * 86_400_000).toISOString().slice(0, 10))
  }
  return out
}

async function clarityReport(
  status: SiteAnalyticsToolStatus,
  kv: KVNamespace | undefined,
  range: Range
): Promise<{
  section: SiteAnalyticsSection<ClarityReportData>
  scrollByPath: Map<string, number>
}> {
  const scrollByPath = new Map<string, number>()
  if (!status.pull_ready) return { section: { status, state: 'unconfigured' }, scrollByPath }
  if (!kv) {
    return { section: { status, state: 'error', error: '找不到 CACHE KV binding' }, scrollByPath }
  }
  try {
    const snapshots = await readClaritySnapshots(kv, datesBetween(range))
    // 每個路徑的捲動深度＝區間內各日快照的平均（只算有資料的日子）
    const acc = new Map<string, { sum: number; n: number }>()
    for (const s of snapshots) {
      for (const [path, metrics] of Object.entries(s.urls)) {
        const depth = summarizeClarity(metrics).scroll_depth
        if (typeof depth !== 'number') continue
        const cur = acc.get(path) ?? { sum: 0, n: 0 }
        cur.sum += depth
        cur.n += 1
        acc.set(path, cur)
      }
    }
    for (const [path, { sum, n }] of acc) scrollByPath.set(path, sum / n)
    const latest = snapshots.at(-1)
    return {
      section: {
        status,
        state: 'ok',
        data: {
          snapshot_days: snapshots.length,
          latest: latest
            ? { date: latest.date, summary: summarizeClarity(latest.site) }
            : undefined,
        },
      },
      scrollByPath,
    }
  } catch (error) {
    return { section: { status, state: 'error', error: errorMessage(error) }, scrollByPath }
  }
}

export function mergePages(input: {
  cloudflare?: { paths: { key: string; count: number }[] }
  ga?: { pages: { path: string; views: number; avg_engagement_seconds: number }[] }
  posthog?: { pages: { path: string; page_views: number }[] }
  clarityScroll: Map<string, number>
}): SiteAnalyticsPageRow[] {
  const rows = new Map<string, SiteAnalyticsPageRow>()
  const row = (path: string) => {
    let r = rows.get(path)
    if (!r) {
      r = { path }
      rows.set(path, r)
    }
    return r
  }
  for (const p of input.cloudflare?.paths ?? []) {
    const r = row(p.key)
    r.cf_views = (r.cf_views ?? 0) + p.count
  }
  for (const p of input.ga?.pages ?? []) {
    const r = row(p.path)
    r.ga_views = p.views
    r.ga_avg_engagement_seconds = p.avg_engagement_seconds
  }
  for (const p of input.posthog?.pages ?? []) row(p.path).posthog_views = p.page_views
  // Clarity 只補已出現在其他工具的路徑，避免表格被只有捲動深度的列塞滿
  for (const [path, depth] of input.clarityScroll) {
    const r = rows.get(path)
    if (r) r.clarity_scroll_depth = depth
  }

  const score = (r: SiteAnalyticsPageRow) => r.cf_views ?? r.ga_views ?? r.posthog_views ?? 0
  return [...rows.values()].sort((a, b) => score(b) - score(a)).slice(0, MAX_PAGE_ROWS)
}

export async function buildSiteAnalyticsReport(
  env: ReportEnv,
  days: number,
  fetcher: typeof fetch = fetch
): Promise<SiteAnalyticsReport> {
  const range = makeRange(days)
  const status = siteAnalyticsToolStatus(env)
  const kv = env.CACHE
  const str = (name: string) => String(env[name] ?? '').trim()
  const key = (tool: SiteAnalyticsToolId) => `${tool}:${range.start}:${range.end}`

  const [cloudflare, ga, posthog, clarity] = await Promise.all([
    section(status.cloudflare, kv, key('cloudflare'), () =>
      fetchCloudflare(
        {
          accountId: str('CLOUDFLARE_ACCOUNT_ID'),
          siteTag: str('CF_WEB_ANALYTICS_SITE_TAG'),
          token: str('CLOUDFLARE_API_TOKEN'),
        },
        range,
        fetcher
      )
    ),
    section(status.ga, kv, key('ga'), async () => {
      const sa = parseServiceAccount(String(env.GA_SERVICE_ACCOUNT_JSON))
      const token = await gaAccessToken(sa, fetcher)
      return fetchGa({ propertyId: str('GA_PROPERTY_ID'), token }, range, fetcher)
    }),
    section(status.posthog, kv, key('posthog'), () =>
      fetchPosthog(
        {
          host: trimSlash(str('POSTHOG_API_HOST')),
          projectId: str('POSTHOG_PROJECT_ID'),
          key: str('POSTHOG_PERSONAL_API_KEY'),
        },
        range,
        fetcher
      )
    ),
    clarityReport(status.clarity, kv, range),
  ])

  return {
    range,
    generated_at: new Date().toISOString(),
    sections: { cloudflare, ga, posthog, clarity: clarity.section },
    pages: mergePages({
      cloudflare: cloudflare.data,
      ga: ga.data,
      posthog: posthog.data,
      clarityScroll: clarity.scrollByPath,
    }),
  }
}
