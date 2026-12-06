import { describe, expect, it } from 'vitest'
import {
  parseSiteBlocks,
  parseUrlBlocks,
  previousTaipeiDate,
  runClarityDailySnapshot,
  summarizeClarity,
} from '../clarity'
import { siteAnalyticsToolStatus } from '../config'
import { buildSiteAnalyticsReport, mergePages } from '../report'
import { makeRange, normalizePath } from '../sources'

// 只用記憶體模擬 KV 的 get／put，夠驗證快照與快取邏輯
function memoryKv() {
  const store = new Map<string, string>()
  return {
    store,
    kv: {
      get: async (key: string, type?: string) => {
        const v = store.get(key)
        if (v === undefined) return null
        return type === 'json' ? JSON.parse(v) : v
      },
      put: async (key: string, value: string) => {
        store.set(key, value)
      },
    } as unknown as KVNamespace,
  }
}

describe('normalizePath', () => {
  it('去掉網域、query、hash 與尾斜線', () => {
    expect(normalizePath('https://nobodyclimb.cc/crag/longdong/?a=1#x')).toBe('/crag/longdong')
    expect(normalizePath('/')).toBe('/')
    expect(normalizePath('/en/blog/')).toBe('/en/blog')
  })

  it('解碼中文路徑', () => {
    expect(normalizePath('/blog/%E6%94%80%E5%B2%A9')).toBe('/blog/攀岩')
  })
})

describe('makeRange', () => {
  it('含當天往前推 days-1 天（UTC）', () => {
    expect(makeRange(7, new Date('2026-12-01T10:00:00Z'))).toEqual({
      days: 7,
      start: '2026-11-25',
      end: '2026-12-01',
    })
  })
})

describe('siteAnalyticsToolStatus', () => {
  it('只回缺少的變數名稱，不回值', () => {
    const status = siteAnalyticsToolStatus({
      CLOUDFLARE_ACCOUNT_ID: 'acct',
      CLOUDFLARE_API_TOKEN: 'secret-token',
      GA_PROPERTY_ID: ' ',
    })
    expect(status.cloudflare.pull_ready).toBe(false)
    expect(status.cloudflare.missing).toEqual(['CF_WEB_ANALYTICS_SITE_TAG'])
    expect(status.ga.missing).toEqual(['GA_PROPERTY_ID', 'GA_SERVICE_ACCOUNT_JSON'])
    expect(JSON.stringify(status)).not.toContain('secret-token')
  })

  it('全部設定時 pull_ready 為 true', () => {
    const status = siteAnalyticsToolStatus({ CLARITY_API_TOKEN: 't', CLARITY_PROJECT_ID: 'p1' })
    expect(status.clarity.pull_ready).toBe(true)
    expect(status.clarity.dashboard_url).toContain('/projects/view/p1/')
  })
})

describe('Clarity 解析', () => {
  it('全站指標逐欄加總、字串數字轉 number', () => {
    const site = parseSiteBlocks([
      { metricName: 'ScrollDepth', information: [{ averageScrollDepth: '42.5' }] },
      {
        metricName: 'Traffic',
        information: [{ totalSessionCount: '10' }, { totalSessionCount: 5 }],
      },
    ])
    expect(summarizeClarity(site)).toMatchObject({ scroll_depth: 42.5, sessions: 15 })
  })

  it('依 URL 的指標以正規化路徑為 key', () => {
    const urls = parseUrlBlocks([
      {
        metricName: 'ScrollDepth',
        information: [{ Url: 'https://nobodyclimb.cc/crag/a/', averageScrollDepth: '60' }],
      },
    ])
    expect(urls['/crag/a'].ScrollDepth).toEqual({ averageScrollDepth: 60 })
  })

  it('同路徑不同 query 的列依 session 數加權合併、計數加總', () => {
    const urls = parseUrlBlocks([
      {
        metricName: 'ScrollDepth',
        information: [
          {
            Url: 'https://nobodyclimb.cc/crag/a?tab=1',
            averageScrollDepth: '80',
            sessionsCount: '1',
          },
          { Url: 'https://nobodyclimb.cc/crag/a', averageScrollDepth: '40', sessionsCount: '3' },
        ],
      },
      {
        metricName: 'Traffic',
        information: [
          { Url: 'https://nobodyclimb.cc/crag/a?tab=1', totalSessionCount: '1' },
          { Url: 'https://nobodyclimb.cc/crag/a', totalSessionCount: '3' },
        ],
      },
    ])
    expect(urls['/crag/a'].ScrollDepth.averageScrollDepth).toBe(50)
    expect(urls['/crag/a'].Traffic.totalSessionCount).toBe(4)
  })

  it('快照日期是台灣的前一天', () => {
    // UTC 16:00＝台灣隔天 00:00，前 24 小時是台灣的 12/01
    expect(previousTaipeiDate(new Date('2026-12-01T16:00:00Z'))).toBe('2026-12-01')
  })

  it('沒有 token 就跳過；同一天已有快照不重拉', async () => {
    const { kv, store } = memoryKv()
    expect(await runClarityDailySnapshot({ CACHE: kv })).toBe('skipped')

    let calls = 0
    const fetcher = (async () => {
      calls++
      return new Response(JSON.stringify([]), { status: 200 })
    }) as unknown as typeof fetch
    const now = new Date('2026-12-01T16:00:00Z')
    expect(await runClarityDailySnapshot({ CLARITY_API_TOKEN: 't', CACHE: kv }, fetcher, now)).toBe(
      'stored'
    )
    expect(calls).toBe(2)
    expect([...store.keys()]).toEqual(['site-analytics:clarity:day:2026-12-01'])
    expect(await runClarityDailySnapshot({ CLARITY_API_TOKEN: 't', CACHE: kv }, fetcher, now)).toBe(
      'exists'
    )
    expect(calls).toBe(2)
  })
})

describe('mergePages', () => {
  it('依路徑合併各工具數字，Clarity 只補已存在的路徑', () => {
    const rows = mergePages({
      cloudflare: {
        paths: [
          { key: '/a', count: 10 },
          { key: '/a', count: 2 },
          { key: '/b', count: 3 },
        ],
      },
      ga: { pages: [{ path: '/a', views: 8, avg_engagement_seconds: 30 }] },
      posthog: { pages: [{ path: '/c', page_views: 50 }] },
      clarityScroll: new Map([
        ['/a', 55],
        ['/only-clarity', 90],
      ]),
    })
    expect(rows.find((r) => r.path === '/a')).toEqual({
      path: '/a',
      cf_views: 12,
      ga_views: 8,
      ga_avg_engagement_seconds: 30,
      clarity_scroll_depth: 55,
    })
    expect(rows.some((r) => r.path === '/only-clarity')).toBe(false)
    // 排序依 Cloudflare → GA4 → PostHog 第一個有值的數字：/c 只有 PostHog 50，排在 /a（Cloudflare 12）前
    expect(rows.map((r) => r.path)).toEqual(['/c', '/a', '/b'])
  })
})

describe('buildSiteAnalyticsReport', () => {
  it('未設定的工具不呼叫外部 API，回 unconfigured', async () => {
    const { kv } = memoryKv()
    const fetcher = (async () => {
      throw new Error('不該呼叫外部 API')
    }) as unknown as typeof fetch
    const report = await buildSiteAnalyticsReport({ CACHE: kv }, 7, fetcher)
    for (const s of Object.values(report.sections)) expect(s.state).toBe('unconfigured')
    expect(report.pages).toEqual([])
  })

  it('一個工具失敗不影響其他工具，且結果會進快取', async () => {
    const { kv, store } = memoryKv()
    let posthogCalls = 0
    const fetcher = (async (url: string) => {
      if (String(url).includes('cloudflare')) return new Response('boom', { status: 500 })
      posthogCalls++
      return new Response(JSON.stringify({ results: [[5, 2]] }), { status: 200 })
    }) as unknown as typeof fetch
    const env = {
      CACHE: kv,
      CLOUDFLARE_ACCOUNT_ID: 'a',
      CLOUDFLARE_API_TOKEN: 't',
      CF_WEB_ANALYTICS_SITE_TAG: 's',
      POSTHOG_PROJECT_ID: '1',
      POSTHOG_API_HOST: 'https://us.posthog.com/',
      POSTHOG_PERSONAL_API_KEY: 'k',
    }
    const report = await buildSiteAnalyticsReport(env, 7, fetcher)
    expect(report.sections.cloudflare.state).toBe('error')
    expect(report.sections.posthog.state).toBe('ok')
    expect(report.sections.posthog.data?.totals.page_views).toBe(5)
    expect(posthogCalls).toBe(3)
    expect([...store.keys()].some((k) => k.startsWith('site-analytics:cache:v1:posthog:'))).toBe(
      true
    )

    await buildSiteAnalyticsReport(env, 7, fetcher)
    expect(posthogCalls).toBe(3)
  })
})
