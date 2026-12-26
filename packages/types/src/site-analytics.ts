/**
 * 網站流量分析（後台）型別
 *
 * 後台向 Cloudflare Web Analytics、GA4、PostHog 拉數字，Clarity 讀每日快照，
 * 由 GET /admin/site-analytics 一次回傳。欄位維持 snake_case（API 慣例）。
 */

/** 可查詢的區間天數 */
export const SITE_ANALYTICS_RANGE_DAYS = [7, 30, 90] as const
export type SiteAnalyticsRangeDays = (typeof SITE_ANALYTICS_RANGE_DAYS)[number]

export type SiteAnalyticsToolId = 'cloudflare' | 'ga' | 'posthog' | 'clarity'

export interface SiteAnalyticsToolStatus {
  id: SiteAnalyticsToolId
  label: string
  /** 後台能否拉數字（需要的 var 與 secret 都已設定） */
  pull_ready: boolean
  /** 缺少的 var／secret 名稱（只回名稱，不回值） */
  missing: string[]
  dashboard_url: string
}

export interface SiteAnalyticsSection<T> {
  status: SiteAnalyticsToolStatus
  state: 'unconfigured' | 'ok' | 'error'
  data?: T
  error?: string
  /** 資料取自快取時的寫入時間 */
  cached_at?: string
}

export interface SiteAnalyticsBreakdown {
  key: string
  count: number
  visits?: number
}

export interface CloudflareTrafficData {
  totals: { page_views: number; visits: number }
  trend: { date: string; page_views: number; visits: number }[]
  paths: SiteAnalyticsBreakdown[]
  referrers: SiteAnalyticsBreakdown[]
  countries: SiteAnalyticsBreakdown[]
  devices: SiteAnalyticsBreakdown[]
}

export interface GaTrafficData {
  totals: {
    users: number
    sessions: number
    page_views: number
    /** 0–1 */
    engagement_rate: number
    avg_engagement_seconds: number
  }
  trend: { date: string; users: number; sessions: number }[]
  pages: { path: string; views: number; avg_engagement_seconds: number }[]
}

export interface PosthogTrafficData {
  totals: { page_views: number; users: number }
  trend: { date: string; page_views: number }[]
  pages: { path: string; page_views: number }[]
}

export interface ClaritySummary {
  /** 平均捲動深度（%） */
  scroll_depth?: number
  active_time_seconds?: number
  total_time_seconds?: number
  rage_click_sessions_pct?: number
  dead_click_sessions_pct?: number
  sessions?: number
}

export interface ClarityReportData {
  /** 區間內有快照的天數 */
  snapshot_days: number
  latest?: { date: string; summary: ClaritySummary }
}

/** 各工具同一路徑的數字合併成一列 */
export interface SiteAnalyticsPageRow {
  path: string
  cf_views?: number
  ga_views?: number
  ga_avg_engagement_seconds?: number
  posthog_views?: number
  clarity_scroll_depth?: number
}

export interface SiteAnalyticsReport {
  /** start／end 為 UTC 日期 YYYY-MM-DD，含當天 */
  range: { days: number; start: string; end: string }
  generated_at: string
  sections: {
    cloudflare: SiteAnalyticsSection<CloudflareTrafficData>
    ga: SiteAnalyticsSection<GaTrafficData>
    posthog: SiteAnalyticsSection<PosthogTrafficData>
    clarity: SiteAnalyticsSection<ClarityReportData>
  }
  pages: SiteAnalyticsPageRow[]
}
