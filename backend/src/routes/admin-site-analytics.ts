import { Hono } from 'hono'
import { describeRoute, validator } from 'hono-openapi'
import { z } from 'zod'
import { adminMiddleware, authMiddleware } from '../middleware/auth'
import { buildSiteAnalyticsReport, type ReportEnv } from '../services/site-analytics/report'
import { Env } from '../types'

export const adminSiteAnalyticsRoutes = new Hono<{ Bindings: Env }>()

const reportQuerySchema = z.object({
  days: z.enum(['7', '30', '90']).default('30'),
})

/**
 * GET /admin/site-analytics
 * 網站流量報表：Cloudflare Web Analytics、GA4、PostHog 即時拉（KV 快取 1 小時），
 * Clarity 只讀每日 cron 存的快照。未設定的工具回 state=unconfigured 與缺少的變數名稱。
 */
adminSiteAnalyticsRoutes.get(
  '/',
  describeRoute({
    tags: ['Admin Site Analytics'],
    summary: '網站流量報表',
    description:
      '彙整 Cloudflare Web Analytics、Google Analytics 4、PostHog、Microsoft Clarity 的流量數字與熱門頁面。需要管理員權限。',
    responses: {
      200: { description: '報表資料' },
      401: { description: '未登入' },
      403: { description: '需要管理員權限' },
    },
  }),
  authMiddleware,
  adminMiddleware,
  validator('query', reportQuerySchema),
  async (c) => {
    const { days } = c.req.valid('query')
    const report = await buildSiteAnalyticsReport(c.env as unknown as ReportEnv, Number(days))
    c.header('Cache-Control', 'private, no-store')
    return c.json({ success: true, data: report })
  }
)
