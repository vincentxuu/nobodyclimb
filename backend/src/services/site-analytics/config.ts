// 網站流量分析的設定判斷：每個工具要哪些 var／secret 才能從後台拉數字。
// 前台收集（apps/web 的 Analytics 元件）由 build 時的 NEXT_PUBLIC_* 決定，後端看不到，這裡只管拉數字。
// 設定步驟見 docs/backend/site-analytics.md。
import type { SiteAnalyticsToolId, SiteAnalyticsToolStatus } from '@nobodyclimb/types'

export type AnalyticsEnv = Partial<Record<string, unknown>>

export const has = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
export const trimSlash = (v: string) => v.trim().replace(/\/+$/, '')

/** 每個工具拉數字需要的變數；Cloudflare 沿用 Analytics Engine 查詢已在用的帳號 ID 與 token。 */
export const REQUIRED_VARS: Record<SiteAnalyticsToolId, string[]> = {
  cloudflare: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'CF_WEB_ANALYTICS_SITE_TAG'],
  ga: ['GA_PROPERTY_ID', 'GA_SERVICE_ACCOUNT_JSON'],
  posthog: ['POSTHOG_PROJECT_ID', 'POSTHOG_API_HOST', 'POSTHOG_PERSONAL_API_KEY'],
  clarity: ['CLARITY_API_TOKEN'],
}

/** 回報每個工具的狀態；只回變數名稱與是否存在，不回任何值。 */
export function siteAnalyticsToolStatus(
  env: AnalyticsEnv
): Record<SiteAnalyticsToolId, SiteAnalyticsToolStatus> {
  const missing = (id: SiteAnalyticsToolId) => REQUIRED_VARS[id].filter((n) => !has(env[n]))
  const val = (n: string) => (has(env[n]) ? (env[n] as string).trim() : '')

  const cfAccount = val('CLOUDFLARE_ACCOUNT_ID')
  const gaProperty = val('GA_PROPERTY_ID')
  const clarityProject = val('CLARITY_PROJECT_ID')
  const phHost = has(env.POSTHOG_API_HOST) ? trimSlash(env.POSTHOG_API_HOST) : ''
  const phProject = val('POSTHOG_PROJECT_ID')

  const build = (
    id: SiteAnalyticsToolId,
    label: string,
    dashboardUrl: string
  ): SiteAnalyticsToolStatus => {
    const m = missing(id)
    return { id, label, pull_ready: m.length === 0, missing: m, dashboard_url: dashboardUrl }
  }

  return {
    cloudflare: build(
      'cloudflare',
      'Cloudflare Web Analytics',
      cfAccount
        ? `https://dash.cloudflare.com/${cfAccount}/web-analytics`
        : 'https://dash.cloudflare.com/'
    ),
    ga: build(
      'ga',
      'Google Analytics 4',
      gaProperty
        ? `https://analytics.google.com/analytics/web/#/p${gaProperty}/reports/intelligenthome`
        : 'https://analytics.google.com/'
    ),
    posthog: build(
      'posthog',
      'PostHog',
      phHost && phProject ? `${phHost}/project/${phProject}/web` : 'https://app.posthog.com/'
    ),
    clarity: build(
      'clarity',
      'Microsoft Clarity',
      clarityProject
        ? `https://clarity.microsoft.com/projects/view/${clarityProject}/dashboard`
        : 'https://clarity.microsoft.com/'
    ),
  }
}
