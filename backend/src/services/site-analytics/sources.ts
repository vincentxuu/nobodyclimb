// 向 Cloudflare Web Analytics（GraphQL）、GA4（Data API）、PostHog（HogQL）拉數字。
// 每個函式只負責一個工具、回傳整理好的形狀；快取與合併在 report.ts。
// GA4 的 service account JWT 用 WebCrypto（RS256）在 Worker 內簽，不新增依賴。
import type {
  CloudflareTrafficData,
  GaTrafficData,
  PosthogTrafficData,
  SiteAnalyticsBreakdown,
} from '@nobodyclimb/types'

export interface Range {
  days: number
  /** UTC 日期 YYYY-MM-DD，含當天 */
  start: string
  end: string
}

export function makeRange(days: number, now = new Date()): Range {
  const end = now.toISOString().slice(0, 10)
  const start = new Date(now.getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10)
  return { days, start, end }
}

/** 路徑統一成 /a/b（去尾斜線、query、hash），跨工具才能合併。 */
export function normalizePath(input: string): string {
  let p = input.trim()
  if (/^https?:\/\//i.test(p)) {
    try {
      p = new URL(p).pathname
    } catch {
      // 不是合法網址就照原字串處理
    }
  }
  p = p.split(/[?#]/)[0] || '/'
  try {
    p = decodeURIComponent(p)
  } catch {
    // 保留原樣
  }
  if (p.length > 1) p = p.replace(/\/+$/, '')
  return p || '/'
}

async function readJson(res: Response, tool: string): Promise<unknown> {
  const text = await res.text()
  if (!res.ok) throw new Error(`${tool} HTTP ${res.status}: ${text.slice(0, 200)}`)
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${tool} 回應不是 JSON`)
  }
}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

// ---------------------------------------------------------------- Cloudflare

type CfGroup = { count: number; sum?: { visits?: number }; dimensions: Record<string, string> }

const cfGroup = (alias: string, limit: number, order: string, dimension: string) => `
      ${alias}: rumPageloadEventsAdaptiveGroups(limit: ${limit}, orderBy: [${order}], filter: { siteTag: $siteTag, date_geq: $start, date_leq: $end, bot: 0 }) {
        count
        sum { visits }
        dimensions { ${dimension} }
      }`

const CF_QUERY = `query ($accountTag: string!, $siteTag: string!, $start: Date!, $end: Date!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {${cfGroup('trend', 100, 'date_ASC', 'date')}${cfGroup('paths', 1000, 'count_DESC', 'requestPath')}${cfGroup('referrers', 15, 'count_DESC', 'refererHost')}${cfGroup('countries', 15, 'count_DESC', 'countryName')}${cfGroup('devices', 10, 'count_DESC', 'deviceType')}
    }
  }
}`

export async function fetchCloudflare(
  opts: { accountId: string; siteTag: string; token: string },
  range: Range,
  fetcher: typeof fetch = fetch
): Promise<CloudflareTrafficData> {
  const res = await fetcher('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${opts.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: CF_QUERY,
      variables: {
        accountTag: opts.accountId,
        siteTag: opts.siteTag,
        start: range.start,
        end: range.end,
      },
    }),
  })
  const body = (await readJson(res, 'Cloudflare')) as {
    data?: { viewer?: { accounts?: Record<string, CfGroup[]>[] } }
    errors?: { message: string }[] | null
  }
  if (body.errors?.length) {
    throw new Error(`Cloudflare GraphQL: ${body.errors.map((e) => e.message).join('; ')}`)
  }
  const acct = body.data?.viewer?.accounts?.[0]
  if (!acct) {
    throw new Error(
      'Cloudflare GraphQL 找不到帳號資料（檢查 CLOUDFLARE_ACCOUNT_ID 與 token 的 Account Analytics 權限）'
    )
  }

  const groups = (name: string) => acct[name] ?? []
  const breakdown = (name: string, dim: string, emptyLabel: string): SiteAnalyticsBreakdown[] =>
    groups(name).map((g) => ({
      key: g.dimensions[dim] || emptyLabel,
      count: g.count,
      visits: g.sum?.visits ?? 0,
    }))

  const trend = groups('trend').map((g) => ({
    date: g.dimensions.date,
    page_views: g.count,
    visits: g.sum?.visits ?? 0,
  }))
  const totals = trend.reduce(
    (acc, t) => ({ page_views: acc.page_views + t.page_views, visits: acc.visits + t.visits }),
    { page_views: 0, visits: 0 }
  )

  return {
    totals,
    trend,
    paths: breakdown('paths', 'requestPath', '/').map((b) => ({ ...b, key: normalizePath(b.key) })),
    referrers: breakdown('referrers', 'refererHost', '（直接造訪）'),
    countries: breakdown('countries', 'countryName', '未知'),
    devices: breakdown('devices', 'deviceType', '未知'),
  }
}

// ---------------------------------------------------------------- GA4

export interface ServiceAccount {
  client_email: string
  private_key: string
  token_uri?: string
}

function base64url(input: ArrayBuffer | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function pemToPkcs8(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '')
    .replace(/\\n/g, '')
    .replace(/\s+/g, '')
  const bin = atob(b64)
  const buf = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i)
  return buf.buffer
}

export function parseServiceAccount(json: string): ServiceAccount {
  let sa: Partial<ServiceAccount>
  try {
    sa = JSON.parse(json)
  } catch {
    throw new Error('GA_SERVICE_ACCOUNT_JSON 不是合法 JSON')
  }
  if (!sa.client_email || !sa.private_key) {
    throw new Error('GA_SERVICE_ACCOUNT_JSON 缺 client_email 或 private_key')
  }
  return sa as ServiceAccount
}

/** 用 service account 換 OAuth access token（JWT bearer grant，唯讀 scope）。 */
export async function googleAccessToken(
  sa: ServiceAccount,
  fetcher: typeof fetch = fetch,
  now = Date.now()
): Promise<string> {
  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token'
  const iat = Math.floor(now / 1000)
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = base64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/analytics.readonly',
      aud: tokenUri,
      iat,
      exp: iat + 3600,
    })
  )
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(`${header}.${claims}`)
  )
  const res = await fetcher(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${base64url(signature)}`,
    }).toString(),
  })
  const body = (await readJson(res, 'Google OAuth')) as { access_token?: string }
  if (!body.access_token) throw new Error('Google OAuth 沒有回 access_token')
  return body.access_token
}

type GaRow = { dimensionValues?: { value: string }[]; metricValues?: { value: string }[] }

async function runReport(
  propertyId: string,
  token: string,
  body: unknown,
  fetcher: typeof fetch
): Promise<GaRow[]> {
  const res = await fetcher(
    `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runReport`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  )
  const json = (await readJson(res, 'GA4 Data API')) as { rows?: GaRow[] }
  return json.rows ?? []
}

export async function fetchGa(
  opts: { propertyId: string; token: string },
  range: Range,
  fetcher: typeof fetch = fetch
): Promise<GaTrafficData> {
  const dateRanges = [{ startDate: range.start, endDate: range.end }]
  const [totalsRows, trendRows, pageRows] = await Promise.all([
    runReport(
      opts.propertyId,
      opts.token,
      {
        dateRanges,
        metrics: [
          { name: 'totalUsers' },
          { name: 'sessions' },
          { name: 'screenPageViews' },
          { name: 'engagementRate' },
          { name: 'userEngagementDuration' },
          { name: 'activeUsers' },
        ],
      },
      fetcher
    ),
    runReport(
      opts.propertyId,
      opts.token,
      {
        dateRanges,
        dimensions: [{ name: 'date' }],
        metrics: [{ name: 'totalUsers' }, { name: 'sessions' }],
        orderBys: [{ dimension: { dimensionName: 'date' } }],
        limit: 400,
      },
      fetcher
    ),
    runReport(
      opts.propertyId,
      opts.token,
      {
        dateRanges,
        dimensions: [{ name: 'pagePath' }],
        metrics: [
          { name: 'screenPageViews' },
          { name: 'userEngagementDuration' },
          { name: 'activeUsers' },
        ],
        orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
        limit: 1000,
      },
      fetcher
    ),
  ])

  const t = totalsRows[0]?.metricValues ?? []
  const activeUsers = num(t[5]?.value)

  // 同一路徑可能因尾斜線分成兩列，正規化後合併；平均參與時間＝總參與秒數／活躍使用者（GA 的定義）
  const merged = new Map<string, { views: number; engagement: number; users: number }>()
  for (const r of pageRows) {
    const path = normalizePath(r.dimensionValues?.[0]?.value ?? '/')
    const cur = merged.get(path) ?? { views: 0, engagement: 0, users: 0 }
    cur.views += num(r.metricValues?.[0]?.value)
    cur.engagement += num(r.metricValues?.[1]?.value)
    cur.users += num(r.metricValues?.[2]?.value)
    merged.set(path, cur)
  }

  return {
    totals: {
      users: num(t[0]?.value),
      sessions: num(t[1]?.value),
      page_views: num(t[2]?.value),
      engagement_rate: num(t[3]?.value),
      avg_engagement_seconds: activeUsers ? num(t[4]?.value) / activeUsers : 0,
    },
    trend: trendRows.map((r) => {
      const d = r.dimensionValues?.[0]?.value ?? ''
      return {
        date: d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : d,
        users: num(r.metricValues?.[0]?.value),
        sessions: num(r.metricValues?.[1]?.value),
      }
    }),
    pages: [...merged].map(([path, p]) => ({
      path,
      views: p.views,
      avg_engagement_seconds: p.users ? p.engagement / p.users : 0,
    })),
  }
}

// ---------------------------------------------------------------- PostHog

async function hogql(
  opts: { host: string; projectId: string; key: string },
  name: string,
  query: string,
  fetcher: typeof fetch
): Promise<unknown[][]> {
  const res = await fetcher(
    `${opts.host}/api/projects/${encodeURIComponent(opts.projectId)}/query/`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${opts.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: { kind: 'HogQLQuery', query }, name }),
    }
  )
  const body = (await readJson(res, 'PostHog')) as { results?: unknown[][] }
  return body.results ?? []
}

export async function fetchPosthog(
  opts: { host: string; projectId: string; key: string },
  range: Range,
  fetcher: typeof fetch = fetch
): Promise<PosthogTrafficData> {
  // 直接比較 timestamp 才用得到 events 的時間分區；日期一律以 UTC 計，與其他工具的 Range 一致。
  // start／end 由 makeRange 產生（固定 YYYY-MM-DD），可直接內插
  const endExclusive = new Date(Date.parse(`${range.end}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10)
  const where = `event = '$pageview' AND timestamp >= toDateTime('${range.start} 00:00:00', 'UTC') AND timestamp < toDateTime('${endExclusive} 00:00:00', 'UTC')`
  const [totals, trend, pages] = await Promise.all([
    hogql(
      opts,
      'nc-admin-totals',
      `SELECT count() AS pageviews, count(DISTINCT person_id) AS users FROM events WHERE ${where} LIMIT 1`,
      fetcher
    ),
    hogql(
      opts,
      'nc-admin-trend',
      `SELECT toString(toDate(toTimeZone(timestamp, 'UTC'))) AS day, count() AS pageviews FROM events WHERE ${where} GROUP BY day ORDER BY day LIMIT 400`,
      fetcher
    ),
    hogql(
      opts,
      'nc-admin-pages',
      `SELECT properties.$pathname AS path, count() AS pageviews FROM events WHERE ${where} GROUP BY path ORDER BY pageviews DESC LIMIT 1000`,
      fetcher
    ),
  ])

  const merged = new Map<string, number>()
  for (const row of pages) {
    const path = normalizePath(String(row[0] ?? '/'))
    merged.set(path, (merged.get(path) ?? 0) + num(row[1]))
  }
  return {
    totals: { page_views: num(totals[0]?.[0]), users: num(totals[0]?.[1]) },
    trend: trend.map((r) => ({ date: String(r[0]), page_views: num(r[1]) })),
    pages: [...merged].map(([path, page_views]) => ({ path, page_views })),
  }
}
