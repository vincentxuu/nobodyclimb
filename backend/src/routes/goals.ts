import { createGoalInputSchema } from '@nobodyclimb/schemas'
import { Hono } from 'hono'
import { describeRoute, validator } from 'hono-openapi'
import { z } from 'zod'
import { requireActiveAccount } from '../middleware/active-account'
import { authMiddleware } from '../middleware/auth'
import { GoalService, InactiveGoalOwnerError, RestrictedGoalError } from '../services/domain/goals'
import type { Env } from '../types'
import { goalDraftRoutes } from './goal-drafts'

export const goalsRoutes = new Hono<{ Bindings: Env }>()

// 目標草稿的確認、捨棄、復原由目標模組負責（PRD §5.1，不走通用 AI 草稿端點）
goalsRoutes.route('/drafts', goalDraftRoutes)

// 使用新版目標頁時重新核對畫面帳號，避免換帳號後重送舊請求。舊版仍使用 JWT 的本人身分。
const checkGoalOwner = validator(
  'query',
  z.object({
    expected_user_id: z.string().min(1).optional(),
    include_achieved: z.enum(['true', 'false']).optional(),
  }),
  (result, c) => {
    c.header('Cache-Control', 'private, no-store')
    if (!result.success)
      return c.json({ success: false, error: 'Invalid Request', message: '請確認查詢參數' }, 400)
    const expected = result.data.expected_user_id
    if (expected !== undefined && expected !== c.get('userId'))
      return c.json(
        { success: false, error: 'Account Changed', message: '帳號已變更，請重新整理' },
        403
      )
  }
)

// 草稿端點自行驗證票證與身分；以下正式目標端點同時核對目前登入狀態。
goalsRoutes.use('*', authMiddleware, checkGoalOwner, requireActiveAccount)

goalsRoutes.get(
  '/',
  describeRoute({
    tags: ['Goals'],
    summary: '取得本人進行中的目標，可選擇包含已達成目標',
    responses: {
      200: { description: '成功取得目標列表' },
      401: { description: '未授權' },
      403: { description: '帳號已變更或失效' },
    },
  }),
  async (c) => {
    const userId = c.get('userId')
    const service = new GoalService(c.env.DB)
    const goals = await service.getActiveGoals(userId, c.req.query('include_achieved') === 'true')
    return c.json({ success: true, data: goals })
  }
)

goalsRoutes.get(
  '/progress',
  describeRoute({
    tags: ['Goals'],
    summary: '取得目標進度摘要',
    responses: {
      200: { description: '成功取得目標進度' },
      401: { description: '未授權' },
      403: { description: '帳號已變更或失效' },
    },
  }),
  async (c) => {
    const userId = c.get('userId')
    const service = new GoalService(c.env.DB)
    const progress = await service.checkGoalProgress(userId)
    return c.json({ success: true, data: progress })
  }
)

goalsRoutes.post(
  '/',
  describeRoute({
    tags: ['Goals'],
    summary: '建立新目標',
    responses: {
      201: { description: '成功建立目標' },
      400: { description: '參數錯誤' },
      409: { description: '目前的年齡設定不適用此訓練' },
      401: { description: '未授權' },
      403: { description: '帳號已變更或失效' },
    },
  }),
  validator('json', createGoalInputSchema, (result, c) => {
    if (!result.success)
      return c.json(
        { success: false, error: 'Bad Request', message: '請確認目標類別、標題、內容與日期' },
        400
      )
  }),
  async (c) => {
    const userId = c.get('userId')
    const body = c.req.valid('json')
    const service = new GoalService(c.env.DB)
    try {
      const goal = await service.createGoal(userId, body)
      return c.json({ success: true, data: goal }, 201)
    } catch (error) {
      if (error instanceof InactiveGoalOwnerError)
        return c.json({ success: false, error: 'Forbidden', message: '帳號無法使用' }, 403)
      if (error instanceof RestrictedGoalError)
        return c.json(
          { success: false, error: 'Conflict', message: '目前的年齡設定不適用此訓練' },
          409
        )
      throw error
    }
  }
)

goalsRoutes.post(
  '/:id/achieve',
  describeRoute({
    tags: ['Goals'],
    summary: '標記目標為已達成',
    responses: {
      200: { description: '成功標記達成' },
      401: { description: '未授權' },
      403: { description: '帳號已變更或失效' },
      404: { description: '找不到本人的目標' },
    },
  }),
  async (c) => {
    const goalId = c.req.param('id')
    const userId = c.get('userId')
    const service = new GoalService(c.env.DB)
    // 只能標記本人的目標（先前未檢查擁有者，任何登入者都能改別人的目標）
    const updated = await service.achieveGoal(userId, goalId)
    if (!updated) {
      return c.json({ success: false, error: 'Not Found', message: 'Goal not found' }, 404)
    }
    return c.json({ success: true, message: 'Goal achieved' })
  }
)

goalsRoutes.delete(
  '/:id',
  describeRoute({
    tags: ['Goals'],
    summary: '刪除目標',
    responses: {
      200: { description: '成功刪除目標' },
      401: { description: '未授權' },
      403: { description: '帳號已變更或失效' },
    },
  }),
  async (c) => {
    const goalId = c.req.param('id')
    const userId = c.get('userId')
    await c.env.DB.prepare(
      'DELETE FROM user_goals WHERE id = ? AND user_id = ? AND EXISTS(SELECT 1 FROM users WHERE id=user_goals.user_id AND is_active=1)'
    )
      .bind(goalId, userId)
      .run()
    return c.json({ success: true, message: 'Goal deleted' })
  }
)
