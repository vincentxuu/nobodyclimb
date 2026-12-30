import { getTrainingPlan } from '@nobodyclimb/constants'
import { Hono } from 'hono'
import { describeRoute } from 'hono-openapi'
import { z } from 'zod'
import { canAccessAccount, requireActiveAccount } from '../middleware/active-account'
import { authMiddleware, optionalAuthMiddleware } from '../middleware/auth'
import { FeedbackRequestSchema, GenerateRequestSchema } from '../schemas/ai-training'
import {
  AITrainingService,
  currentTrainingAccess,
  RateLimitError,
  readTrainingPlans,
  TrainingAccessError,
} from '../services/domain/training'
import { Env } from '../types'
import { generateId } from '../utils/id'

export const trainingRoutes = new Hono<{ Bindings: Env }>()

// 已登入者的公開模板也可能因年齡及私人計畫而不同，錯誤回應同樣不可快取。
trainingRoutes.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store')
  await next()
})

const forbidden = { success: false, error: 'Forbidden', message: '帳號或權限已失效' }

const VALID_PERSONALITY_TYPES = ['PGB', 'PGS', 'PFB', 'PFS', 'TGB', 'TGS', 'TFB', 'TFS'] as const
type PersonalityTypeCode = (typeof VALID_PERSONALITY_TYPES)[number]

function isValidPersonalityType(type: string): type is PersonalityTypeCode {
  return VALID_PERSONALITY_TYPES.includes(type as PersonalityTypeCode)
}

const trainingProgressSchema = z.object({
  personality_type: z.string().refine(isValidPersonalityType, {
    message: 'Invalid personality_type. Must be one of: ' + VALID_PERSONALITY_TYPES.join(', '),
  }),
  week: z.number().int().min(1).max(4),
  day: z.number().int().min(1).max(3),
  completed: z.boolean(),
  notes: z.string().nullable().optional(),
})

trainingRoutes.get(
  '/plan/:type',
  describeRoute({
    tags: ['Training'],
    summary: '取得訓練計畫內容',
    description:
      '取得指定性格型態的 4 週 x 3 天訓練計畫。已登入用戶若有 AI 微調計畫，回傳中會包含 ai_available: true',
    responses: {
      200: { description: '成功取得訓練計畫' },
      400: { description: '無效的型態代碼' },
      404: { description: '訓練計畫尚未定義' },
    },
  }),
  optionalAuthMiddleware,
  async (c) => {
    const type = c.req.param('type')

    if (!isValidPersonalityType(type)) {
      return c.json(
        {
          success: false,
          error: 'Bad Request',
          message:
            'Invalid personality type. Must be one of: ' + VALID_PERSONALITY_TYPES.join(', '),
        },
        400
      )
    }

    const userId = c.get('userId')
    // 同一次查詢核對帳號、年齡和 AI 計畫。停權、權限失效或查詢失敗一律使用訪客模板。
    const personal = userId
      ? await c.env.DB.prepare(
          `SELECT p.age_band, t.plan_content FROM users u
           LEFT JOIN climber_privacy_settings p ON p.user_id = u.id
           LEFT JOIN ai_training_plans t ON t.user_id = u.id AND t.personality_type = ?
           WHERE u.id = ? AND u.is_active = 1 AND (? = 0 OR u.role = 'admin')`
        )
          .bind(type, userId, c.get('user')?.role === 'admin' ? 1 : 0)
          .all<{ age_band: string | null; plan_content: string | null }>()
          .catch(() => null)
      : null
    const allowCampus = personal?.results[0]?.age_band === 'adult'
    const plan = getTrainingPlan(type, allowCampus)
    if (!plan) {
      return c.json(
        {
          success: false,
          error: 'Not Found',
          message: `Training plan for type ${type} is not yet available`,
        },
        404
      )
    }

    const visible = await readTrainingPlans(c.env.DB, personal?.results ?? [], allowCampus)
    return c.json({ success: true, data: plan, ai_available: visible.length > 0 })
  }
)

trainingRoutes.post(
  '/progress',
  describeRoute({
    tags: ['Training'],
    summary: '記錄訓練進度',
    description: '以 upsert 方式記錄或更新訓練進度',
    responses: {
      200: { description: '成功記錄訓練進度' },
      400: { description: '請求參數錯誤' },
      401: { description: '未授權，需要登入' },
      403: { description: '帳號或權限已失效' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  async (c) => {
    const body = await c.req.json()
    const parsed = trainingProgressSchema.safeParse(body)

    if (!parsed.success) {
      return c.json(
        { success: false, error: 'Bad Request', message: parsed.error.issues[0].message },
        400
      )
    }

    const data = parsed.data
    const userId = c.get('userId')
    const id = generateId()

    const written = await c.env.DB.prepare(
      `INSERT INTO training_progress (id, user_id, personality_type, week, day, completed, notes)
       SELECT ?, ?, ?, ?, ?, ?, ? FROM users
       WHERE id = ? AND is_active = 1 AND (? = 0 OR role = 'admin')
       ON CONFLICT(user_id, personality_type, week, day) DO UPDATE SET
         completed = excluded.completed,
         notes = excluded.notes`
    )
      .bind(
        id,
        userId,
        data.personality_type,
        data.week,
        data.day,
        data.completed ? 1 : 0,
        data.notes ?? null,
        userId,
        c.get('user')?.role === 'admin' ? 1 : 0
      )
      .run()
    if (!written.meta.changes) return c.json(forbidden, 403)

    return c.json({ success: true, message: 'Training progress updated' })
  }
)

trainingRoutes.get(
  '/progress/me',
  describeRoute({
    tags: ['Training'],
    summary: '查詢個人訓練進度',
    description: '取得已登入用戶的訓練進度',
    responses: {
      200: { description: '成功取得訓練進度' },
      401: { description: '未授權，需要登入' },
      403: { description: '帳號或權限已失效' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  async (c) => {
    const userId = c.get('userId')
    const type = c.req.query('type')

    let sql = 'SELECT * FROM training_progress WHERE user_id = ?'
    const params: (string | number)[] = [userId]

    if (type) {
      if (!isValidPersonalityType(type)) {
        return c.json(
          {
            success: false,
            error: 'Bad Request',
            message:
              'Invalid personality type. Must be one of: ' + VALID_PERSONALITY_TYPES.join(', '),
          },
          400
        )
      }
      sql += ' AND personality_type = ?'
      params.push(type)
    }

    sql += ' ORDER BY personality_type, week, day'

    const results = await c.env.DB.prepare(sql)
      .bind(...params)
      .all()

    if (!(await canAccessAccount(c.env.DB, userId, c.get('user')?.role === 'admin'))) {
      return c.json(forbidden, 403)
    }
    return c.json({ success: true, data: results.results ?? [] })
  }
)

// =============================================
// AI 訓練微調端點
// =============================================

trainingRoutes.post(
  '/ai/generate',
  describeRoute({
    tags: ['Training'],
    summary: 'AI 微調訓練計畫',
    description:
      '根據用戶攀登數據，以 AI 微調指定人格型態與週數的訓練計畫。攀登記錄 < 5 筆時回傳原始模板。支援 force=true 強制重新生成（每日上限 3 次）',
    responses: {
      200: { description: '成功生成 AI 微調計畫' },
      400: { description: '請求參數錯誤' },
      401: { description: '未授權，需要登入' },
      403: { description: '帳號或權限已失效' },
      429: { description: '每日 force 生成次數已達上限' },
      500: { description: '內部錯誤' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  async (c) => {
    const body = await c.req.json()
    const parsed = GenerateRequestSchema.safeParse(body)

    if (!parsed.success) {
      return c.json(
        { success: false, error: 'Bad Request', message: parsed.error.issues[0].message },
        400
      )
    }

    const { personality_type, week_number, force } = parsed.data
    const userId = c.get('userId')

    try {
      const service = new AITrainingService(c.env, c.get('user')?.role === 'admin')
      const result = await service.generatePlan(userId, personality_type, week_number, force)

      return c.json({
        success: true,
        data: {
          plan: result.plan,
          source: result.source,
          difficulty_level: result.difficulty_level,
        },
      })
    } catch (err) {
      if (err instanceof TrainingAccessError) return c.json(forbidden, 403)
      if (err instanceof RateLimitError) {
        return c.json({ success: false, error: 'Too Many Requests', message: err.message }, 429)
      }
      console.error('AI training generate error:', err)
      return c.json(
        {
          success: false,
          error: 'Internal Server Error',
          message: err instanceof Error ? err.message : '生成訓練計畫時發生錯誤',
        },
        500
      )
    }
  }
)

trainingRoutes.get(
  '/ai/plan',
  describeRoute({
    tags: ['Training'],
    summary: '查詢最新 AI 微調計畫',
    description:
      '取得已登入用戶最新的 AI 微調訓練計畫。可透過 query params 篩選 personality_type 和 week_number',
    responses: {
      200: { description: '成功取得 AI 計畫' },
      401: { description: '未授權，需要登入' },
      403: { description: '帳號或權限已失效' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  async (c) => {
    const userId = c.get('userId')
    const type = c.req.query('personality_type')
    const week = c.req.query('week_number')

    let sql = 'SELECT * FROM ai_training_plans WHERE user_id = ?'
    const params: (string | number)[] = [userId]

    if (type) {
      if (!isValidPersonalityType(type)) {
        return c.json(
          {
            success: false,
            error: 'Bad Request',
            message:
              'Invalid personality type. Must be one of: ' + VALID_PERSONALITY_TYPES.join(', '),
          },
          400
        )
      }
      sql += ' AND personality_type = ?'
      params.push(type)
    }

    if (week) {
      const weekNum = parseInt(week, 10)
      if (isNaN(weekNum) || weekNum < 1 || weekNum > 4) {
        return c.json(
          { success: false, error: 'Bad Request', message: 'week_number must be 1-4' },
          400
        )
      }
      sql += ' AND week_number = ?'
      params.push(weekNum)
    }

    sql += ' ORDER BY personality_type, week_number'

    const results = await c.env.DB.prepare(sql)
      .bind(...params)
      .all<{ plan_content: string }>()

    const access = await currentTrainingAccess(c.env.DB, userId, c.get('user')?.role === 'admin')
    if (!access) return c.json(forbidden, 403)
    const plans = await readTrainingPlans(c.env.DB, results.results ?? [], access.allowCampus)

    return c.json({ success: true, data: plans })
  }
)

trainingRoutes.post(
  '/ai/feedback',
  describeRoute({
    tags: ['Training'],
    summary: '提交 AI 訓練計畫回饋',
    description:
      '對 AI 生成的訓練計畫提交回饋（too_easy / just_right / too_hard），回饋會影響下次生成的難度等級',
    responses: {
      200: { description: '成功提交回饋' },
      400: { description: '請求參數錯誤' },
      401: { description: '未授權，需要登入' },
      403: { description: '帳號或權限已失效，或該計畫不屬於此用戶' },
      404: { description: '找不到指定的訓練計畫' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  async (c) => {
    const body = await c.req.json()
    const parsed = FeedbackRequestSchema.safeParse(body)

    if (!parsed.success) {
      return c.json(
        { success: false, error: 'Bad Request', message: parsed.error.issues[0].message },
        400
      )
    }

    const { plan_id, rating, comment } = parsed.data
    const userId = c.get('userId')

    // 驗證 plan_id 存在且屬於該用戶
    const plan = await c.env.DB.prepare('SELECT id, user_id FROM ai_training_plans WHERE id = ?')
      .bind(plan_id)
      .first<{ id: string; user_id: string }>()

    if (!plan) {
      return c.json({ success: false, error: 'Not Found', message: '找不到指定的訓練計畫' }, 404)
    }

    if (plan.user_id !== userId) {
      return c.json({ success: false, error: 'Forbidden', message: '該計畫不屬於此用戶' }, 403)
    }

    const id = generateId()
    const written = await c.env.DB.prepare(
      `INSERT INTO ai_training_feedback (id, user_id, plan_id, rating, comment, created_at)
       SELECT ?, u.id, p.id, ?, ?, datetime('now') FROM users u
       JOIN ai_training_plans p ON p.user_id = u.id
       WHERE u.id = ? AND p.id = ? AND u.is_active = 1 AND (? = 0 OR u.role = 'admin')`
    )
      .bind(id, rating, comment ?? null, userId, plan_id, c.get('user')?.role === 'admin' ? 1 : 0)
      .run()
    if (!written.meta.changes) return c.json(forbidden, 403)

    return c.json({ success: true, message: '回饋已記錄' })
  }
)
