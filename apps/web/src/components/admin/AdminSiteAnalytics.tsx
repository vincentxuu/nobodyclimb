'use client'

import {
  SITE_ANALYTICS_RANGE_DAYS,
  type SiteAnalyticsBreakdown,
  type SiteAnalyticsRangeDays,
  type SiteAnalyticsReport,
  type SiteAnalyticsSection,
} from '@nobodyclimb/types'
import { Clock, ExternalLink, Eye, MousePointerClick, RefreshCw, Users } from 'lucide-react'
import { useState } from 'react'
import { useSiteAnalytics } from '@/hooks/api'
import { SimpleTrendChart, StatCard } from './AdminAnalytics'

// =============================================
// 格式化
// =============================================

const fmt = (n: number | undefined) =>
  typeof n === 'number' ? Math.round(n).toLocaleString() : '—'

function fmtSeconds(sec: number | undefined): string {
  if (typeof sec !== 'number') return '—'
  const s = Math.round(sec)
  return s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`
}

const fmtPct = (v: number | undefined, ratio = false) =>
  typeof v === 'number' ? `${(ratio ? v * 100 : v).toFixed(1)}%` : '—'

function fmtTime(iso: string | undefined): string {
  if (!iso) return ''
  return new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })
}

// =============================================
// 主元件
// =============================================

export default function AdminSiteAnalytics() {
  const [days, setDays] = useState<SiteAnalyticsRangeDays>(30)
  const { data, isLoading, isFetching, error, refetch } = useSiteAnalytics(days)

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-wb-100">網站流量</h1>
          <p className="text-sm text-wb-70 mt-1">
            Cloudflare、GA4、PostHog 每小時更新一次；Clarity 為每日快照（台灣時間午夜）
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-wb-20 bg-white p-0.5">
            {SITE_ANALYTICS_RANGE_DAYS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                  days === d ? 'bg-wb-100 text-white' : 'text-wb-70 hover:text-wb-100'
                }`}
              >
                {d} 天
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="flex items-center gap-2 px-3 py-2 text-sm text-wb-70 hover:text-wb-100 hover:bg-wb-10 rounded-lg transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            重新整理
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center min-h-[400px]">
          <RefreshCw className="h-8 w-8 animate-spin text-wb-60" />
        </div>
      ) : error || !data ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error instanceof Error ? error.message : '載入失敗'}
        </div>
      ) : (
        <ReportView report={data} />
      )}
    </div>
  )
}

function ReportView({ report }: { report: SiteAnalyticsReport }) {
  const { cloudflare, ga, posthog, clarity } = report.sections
  const trend =
    cloudflare.data?.trend.map((t) => ({ date: t.date, count: t.page_views })) ??
    posthog.data?.trend.map((t) => ({ date: t.date, count: t.page_views })) ??
    ga.data?.trend.map((t) => ({ date: t.date, count: t.sessions }))
  const trendLabel = cloudflare.data
    ? 'Cloudflare 每日瀏覽數'
    : posthog.data
      ? 'PostHog 每日瀏覽數'
      : 'GA4 每日工作階段'

  return (
    <div className="space-y-6">
      <p className="text-xs text-wb-60">
        區間 {report.range.start} – {report.range.end}（UTC）
      </p>

      {/* 工具狀態 */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {[cloudflare, ga, posthog, clarity].map((s) => (
          <ToolStatusCard key={s.status.id} section={s} />
        ))}
      </div>

      {/* 摘要數字 */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          title="瀏覽數（Cloudflare）"
          value={fmt(cloudflare.data?.totals.page_views)}
          icon={Eye}
          color="bg-wb-100"
          subtitle={`造訪 ${fmt(cloudflare.data?.totals.visits)}`}
        />
        <StatCard
          title="使用者（GA4）"
          value={fmt(ga.data?.totals.users)}
          icon={Users}
          color="bg-wb-90"
          subtitle={`工作階段 ${fmt(ga.data?.totals.sessions)}｜參與率 ${fmtPct(ga.data?.totals.engagement_rate, true)}`}
        />
        <StatCard
          title="平均參與時間（GA4）"
          value={fmtSeconds(ga.data?.totals.avg_engagement_seconds)}
          icon={Clock}
          color="bg-wb-80"
          subtitle={`PostHog 瀏覽 ${fmt(posthog.data?.totals.page_views)}｜使用者 ${fmt(posthog.data?.totals.users)}`}
        />
        <StatCard
          title={`捲動深度（Clarity ${clarity.data?.latest?.date ?? ''}）`}
          value={fmtPct(clarity.data?.latest?.summary.scroll_depth)}
          icon={MousePointerClick}
          color="bg-wb-70"
          subtitle={`憤怒點擊 ${fmtPct(clarity.data?.latest?.summary.rage_click_sessions_pct)}｜無效點擊 ${fmtPct(clarity.data?.latest?.summary.dead_click_sessions_pct)}`}
        />
      </div>

      {/* 趨勢 */}
      {trend && (
        <div className="bg-white rounded-lg shadow-xs border border-wb-20 p-6">
          <h3 className="text-lg font-semibold text-wb-100 mb-4">{trendLabel}</h3>
          <SimpleTrendChart data={trend} color="#1B1A1A" />
        </div>
      )}

      {/* Cloudflare 分布 */}
      {cloudflare.data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <BreakdownCard title="來源網站" rows={cloudflare.data.referrers} />
          <BreakdownCard title="國家" rows={cloudflare.data.countries} />
          <BreakdownCard title="裝置" rows={cloudflare.data.devices} />
        </div>
      )}

      <PagesTable report={report} />
    </div>
  )
}

// =============================================
// 子元件
// =============================================

const STATE_BADGE: Record<SiteAnalyticsSection<unknown>['state'], { label: string; cls: string }> =
  {
    ok: { label: '已連線', cls: 'bg-emerald-50 text-emerald-700' },
    unconfigured: { label: '未設定', cls: 'bg-wb-10 text-wb-70' },
    error: { label: '錯誤', cls: 'bg-red-50 text-red-700' },
  }

function ToolStatusCard({ section }: { section: SiteAnalyticsSection<unknown> }) {
  const { status, state, error, cached_at } = section
  const badge = STATE_BADGE[state]
  return (
    <div className="bg-white rounded-lg shadow-xs border border-wb-20 p-4 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-wb-100">{status.label}</p>
        <span className={`text-xs px-2 py-0.5 rounded-full ${badge.cls}`}>{badge.label}</span>
      </div>
      {state === 'unconfigured' && (
        <p className="text-xs text-wb-60 break-all">缺少：{status.missing.join('、')}</p>
      )}
      {state === 'error' && <p className="text-xs text-red-600 break-all">{error}</p>}
      {state === 'ok' && cached_at && (
        <p className="text-xs text-wb-60">資料時間 {fmtTime(cached_at)}</p>
      )}
      <a
        href={status.dashboard_url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-xs text-wb-70 hover:text-wb-100"
      >
        開啟後台 <ExternalLink className="h-3 w-3" />
      </a>
    </div>
  )
}

function BreakdownCard({ title, rows }: { title: string; rows: SiteAnalyticsBreakdown[] }) {
  const max = Math.max(...rows.map((r) => r.count), 1)
  return (
    <div className="bg-white rounded-lg shadow-xs border border-wb-20 p-4">
      <h3 className="text-sm font-semibold text-wb-100 mb-3">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-wb-60">暫無資料</p>
      ) : (
        <ul className="space-y-2">
          {rows.slice(0, 10).map((r) => (
            <li key={r.key} className="text-xs">
              <div className="flex justify-between gap-2 text-wb-80">
                <span className="truncate">{r.key}</span>
                <span className="tabular-nums">{r.count.toLocaleString()}</span>
              </div>
              <div className="mt-1 h-1 rounded bg-wb-10">
                <div
                  className="h-1 rounded bg-wb-70"
                  style={{ width: `${(r.count / max) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function PagesTable({ report }: { report: SiteAnalyticsReport }) {
  const [showAll, setShowAll] = useState(false)
  const rows = showAll ? report.pages : report.pages.slice(0, 30)
  if (report.pages.length === 0) return null

  return (
    <div className="bg-white rounded-lg shadow-xs border border-wb-20">
      <div className="px-6 py-4 border-b border-wb-20">
        <h3 className="text-lg font-semibold text-wb-100">熱門頁面</h3>
        <p className="text-xs text-wb-60 mt-1">
          各工具的數字依路徑合併；工具的計算方式不同（例如擋廣告、機器人過濾），數字不會完全一致
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-wb-10 text-xs text-wb-70">
            <tr>
              <th className="px-4 py-2 text-left font-medium">路徑</th>
              <th className="px-4 py-2 text-right font-medium">Cloudflare</th>
              <th className="px-4 py-2 text-right font-medium">GA4</th>
              <th className="px-4 py-2 text-right font-medium">GA4 參與時間</th>
              <th className="px-4 py-2 text-right font-medium">PostHog</th>
              <th className="px-4 py-2 text-right font-medium">Clarity 捲動</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-wb-20">
            {rows.map((r) => (
              <tr key={r.path} className="hover:bg-wb-10">
                <td className="px-4 py-2 max-w-xs truncate text-wb-90" title={r.path}>
                  {r.path}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{fmt(r.cf_views)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{fmt(r.ga_views)}</td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {fmtSeconds(r.ga_avg_engagement_seconds)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{fmt(r.posthog_views)}</td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {fmtPct(r.clarity_scroll_depth)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {report.pages.length > 30 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="w-full py-3 text-sm text-wb-70 hover:text-wb-100 border-t border-wb-20"
        >
          {showAll ? '收合' : `顯示全部 ${report.pages.length} 筆`}
        </button>
      )}
    </div>
  )
}
