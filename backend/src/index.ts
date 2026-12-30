import { WorkerEntrypoint } from 'cloudflare:workers'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { secureHeaders } from 'hono/secure-headers'
import { openAPIRouteHandler } from 'hono-openapi'
import { accessLogMiddleware } from './middleware/accessLog'
import { dateFormatMiddleware } from './middleware/dateFormat'
import { accessLogsRoutes } from './routes/access-logs'
import { adminAiRoutes } from './routes/admin-ai'
import { adminAiHooksRoutes } from './routes/admin-ai-hooks'
import { adminAiMcpRoutes } from './routes/admin-ai-mcp'
import { adminAiPluginsRoutes } from './routes/admin-ai-plugins'
import { adminAiQualityRoutes } from './routes/admin-ai-quality'
import { adminAiSkillsRoutes } from './routes/admin-ai-skills'
import { adminAiToolsRoutes } from './routes/admin-ai-tools'
import { adminSectorsRoutes } from './routes/admin-areas'
import { adminCragsRoutes } from './routes/admin-crags'
import { adminImportRoutes } from './routes/admin-import'
import { adminQuestionsRoutes } from './routes/admin-questions'
import { adminSiteAnalyticsRoutes } from './routes/admin-site-analytics'
import { aiRoutes } from './routes/ai'
import { ascentsRoutes, cleanupExpiredAscentOperations } from './routes/ascents'
// Import routes
import { authRoutes } from './routes/auth'
import { biographiesRoutes } from './routes/biographies'
import { biographyContentRoutes } from './routes/biography-content'
import { bucketListRoutes } from './routes/bucket-list'
import { climberPrivacyRoutes } from './routes/climber-privacy'
import { climbingLocationsRoutes } from './routes/climbing-locations'
import { coachingRoutes } from './routes/coaching'
import { consentRoutes } from './routes/consents'
import { cragsRoutes } from './routes/crags'
import { galleriesRoutes } from './routes/galleries'
import { goalsRoutes } from './routes/goals'
import { guestRoutes } from './routes/guest'
import { gymsRoutes } from './routes/gyms'
import { mediaRoutes } from './routes/media'
import { notificationsRoutes } from './routes/notifications'
import { postsRoutes } from './routes/posts'
import { previewGolden } from './routes/preview-golden'
import { quizRoutes } from './routes/quiz'
import { routeStoriesRoutes } from './routes/route-stories'
import { searchRoutes } from './routes/search'
import { statsRoutes } from './routes/stats'
import { storyPromptsRoutes } from './routes/story-prompts'
import { trafficRoutes } from './routes/traffic'
import { trainingRoutes } from './routes/training'
import { usersRoutes } from './routes/users'
import { videosRoutes } from './routes/videos'
import { weatherRoutes } from './routes/weather'
import { cleanupAscentPhotos } from './services/domain/ascent-photos'
import { cleanupExpiredGoalDrafts } from './services/domain/goal-drafts'
import { Env } from './types'

// 僅供 Service Binding 指名呼叫，不能掛到公開的 app 或 v1。
export class PreviewGolden extends WorkerEntrypoint<Env> {
  fetch(request: Request) {
    return previewGolden.fetch(request, this.env, this.ctx)
  }
}

const app = new Hono<{ Bindings: Env }>()

// Global middleware
app.use('*', logger())
app.use('*', secureHeaders())
app.use('*', accessLogMiddleware)
app.use('*', dateFormatMiddleware)

// CORS configuration
app.use('*', async (c, next) => {
  const corsMiddleware = cors({
    origin: (origin) => {
      // 解析逗號分隔的 CORS_ORIGIN 環境變數
      const envOrigins = c.env.CORS_ORIGIN?.split(',').map((o) => o.trim()) || []

      // 允許沒有 origin 的請求 (如 server-to-server 或同源請求)
      if (!origin) return null

      const allowedOrigins = [
        ...envOrigins,
        // 支援 www 子網域
        ...envOrigins
          .filter((o) => o.startsWith('https://') && o.includes('nobodyclimb.cc'))
          .map((o) => o.replace('https://', 'https://www.')),
      ].filter(Boolean)

      // 允許所有 localhost 和 127.0.0.1 的請求（任何端口）
      if (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')) {
        return origin
      }

      // 只有在允許列表中的 origin 才回傳，否則拒絕
      return allowedOrigins.includes(origin) ? origin : null
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
    exposeHeaders: ['Content-Length'],
    credentials: true,
    maxAge: 86400,
  })
  return corsMiddleware(c, next)
})

// Health check endpoint
app.get('/', (c) => {
  return c.json({
    name: 'NobodyClimb API',
    version: '1.0.0',
    status: 'healthy',
    timestamp: new Date().toISOString(),
  })
})

app.get('/health', (c) => {
  return c.json({ status: 'ok' })
})

// API v1 routes
const v1 = new Hono<{ Bindings: Env }>()

v1.route('/auth', authRoutes)
v1.route('/biographies', biographiesRoutes)
v1.route('/crags', cragsRoutes)
v1.route('/gyms', gymsRoutes)
v1.route('/posts', postsRoutes)
v1.route('/galleries', galleriesRoutes)
v1.route('/videos', videosRoutes)
v1.route('/search', searchRoutes)
v1.route('/users', usersRoutes)
v1.route('/weather', weatherRoutes)
v1.route('/traffic', trafficRoutes)
v1.route('/bucket-list', bucketListRoutes)
v1.route('/notifications', notificationsRoutes)
v1.route('/media', mediaRoutes)
v1.route('/story-prompts', storyPromptsRoutes)
v1.route('/climbing-locations', climbingLocationsRoutes)
v1.route('/stats', statsRoutes)
v1.route('/admin/questions', adminQuestionsRoutes)
v1.route('/admin/crags', adminCragsRoutes)
v1.route('/admin/crags', adminSectorsRoutes)
v1.route('/content', biographyContentRoutes)
v1.route('/access-logs', accessLogsRoutes)
v1.route('/guest', guestRoutes)
v1.route('/ascents', ascentsRoutes)
v1.route('/consents', consentRoutes)
v1.route('/climber-privacy', climberPrivacyRoutes)
v1.route('/goals', goalsRoutes)
v1.route('/route-stories', routeStoriesRoutes)
v1.route('/admin/import', adminImportRoutes)
v1.route('/admin/site-analytics', adminSiteAnalyticsRoutes)
v1.route('/admin/ai', adminAiRoutes)
v1.route('/admin/ai/quality', adminAiQualityRoutes)
v1.route('/admin/ai', adminAiToolsRoutes)
v1.route('/admin/ai', adminAiHooksRoutes)
v1.route('/admin/ai', adminAiSkillsRoutes)
v1.route('/admin/ai', adminAiMcpRoutes)
v1.route('/admin/ai', adminAiPluginsRoutes)
v1.route('/ai', aiRoutes)
v1.route('/quiz', quizRoutes)
v1.route('/training', trainingRoutes)
v1.route('/coaching', coachingRoutes)

// OpenAPI JSON 端點 - 自動從路由生成 OpenAPI 規格
v1.get(
  '/openapi.json',
  openAPIRouteHandler(v1, {
    documentation: {
      info: {
        title: 'NobodyClimb API',
        version: '1.0.0',
        description: 'NobodyClimb 攀岩社群平台 API 文檔',
        contact: {
          name: 'NobodyClimb Team',
          url: 'https://nobodyclimb.cc',
        },
      },
      servers: [
        {
          url: 'https://api.nobodyclimb.cc/api/v1',
          description: 'Production',
        },
        {
          url: 'http://localhost:8787/api/v1',
          description: 'Local Development',
        },
      ],
      tags: [
        { name: 'Auth', description: '認證相關 API' },
        { name: 'Users', description: '用戶相關 API' },
        { name: 'Biographies', description: '攀岩人誌相關 API' },
        { name: 'Crags', description: '岩場相關 API' },
        { name: 'Gyms', description: '岩館相關 API' },
        { name: 'Routes', description: '路線相關 API' },
        { name: 'Posts', description: '文章相關 API' },
        { name: 'Videos', description: '影片相關 API' },
        { name: 'Weather', description: '天氣相關 API' },
        { name: 'Search', description: '搜尋相關 API' },
      ],
    },
  })
)

// Scalar API Reference UI - 現代化的 API 文檔介面
v1.get('/docs', async (c) => {
  return c.html(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>NobodyClimb API Reference</title>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>
      <body>
        <script
          id="api-reference"
          data-url="/api/v1/openapi.json"
          data-configuration='${JSON.stringify({
            theme: 'kepler',
            layout: 'modern',
            darkMode: true,
            hiddenClients: [],
          })}'
        ></script>
        <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
      </body>
    </html>
  `)
})

app.route('/api/v1', v1)

// 404 handler
app.notFound((c) => {
  return c.json(
    {
      success: false,
      error: 'Not Found',
      message: `Route ${c.req.method} ${c.req.path} not found`,
    },
    404
  )
})

// Global error handler
app.onError((err, c) => {
  console.error('Error:', err)
  return c.json(
    {
      success: false,
      error: 'Internal Server Error',
      message: err.message,
    },
    500
  )
})

// =============================================
// Cron Trigger Handler - 每日等級重置與積分重算
// =============================================

import { processEvolutionBatch } from './services/domain/evolution'
import { recalculateAllRanks, resetDailyUsage } from './services/rank'
import { runClarityDailySnapshot } from './services/site-analytics/clarity'

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledEvent, env: Env, _ctx: ExecutionContext) {
    try {
      await cleanupAscentPhotos(env)
    } catch (err) {
      console.error('[cron] 攀登照片清理失敗', err)
    }
    try {
      await resetDailyUsage(env.DB)

      await recalculateAllRanks(env.DB)
    } catch (err) {
      console.error('[cron] 每日等級任務失敗:', err)
    }

    if (event.cron === '0 16 * * *') {
      try {
        await cleanupExpiredGoalDrafts(env.DB)
      } catch {
        console.error('[cron] 目標草稿清理失敗')
      }
      try {
        await cleanupExpiredAscentOperations(env.DB)
      } catch {
        console.error('[cron] 攀登紀錄操作識別清理失敗')
      }
      // Clarity 每日快照（API 每天 10 次上限）；沒設 CLARITY_API_TOKEN 就跳過
      try {
        await runClarityDailySnapshot(env)
      } catch (err) {
        console.error('[cron] Clarity 快照失敗:', err)
      }
    }

    // 每週一執行人格演化批次（UTC 週一 00:00 = 台灣週一 08:00）
    const now = new Date()
    if (now.getUTCDay() === 1) {
      try {
        await processEvolutionBatch(env)
      } catch (err) {
        console.error('[cron] 人格演化批次任務失敗:', err)
      }
    }
  },
}
