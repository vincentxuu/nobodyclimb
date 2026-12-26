import {
  confirmGoalDraftSchema,
  discardGoalDraftSchema,
  undoGoalDraftSchema,
} from '@nobodyclimb/schemas'
import { type Context, Hono } from 'hono'
import { describeRoute, validator } from 'hono-openapi'
import { z } from 'zod'
import { authMiddleware } from '../middleware/auth'
import {
  confirmGoalDraft,
  discardGoalDraft,
  GoalDraftError,
  undoGoalDraft,
} from '../services/domain/goal-drafts'
import type { Env } from '../types'

export const goalDraftRoutes = new Hono<{ Bindings: Env }>()

goalDraftRoutes.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store')
  await next()
})

const draftIdParamSchema = z.object({
  id: z.string().trim().min(1),
})

function handleDraftError(c: Context<{ Bindings: Env }>, error: unknown) {
  if (error instanceof GoalDraftError) {
    return c.json(
      { success: false, error: error.error, message: error.message },
      error.status as 400 | 404 | 409 | 410
    )
  }
  throw error
}

goalDraftRoutes.post(
  '/:id/confirm',
  describeRoute({
    tags: ['Goals'],
    summary: '確認並套用目標草稿',
    responses: {
      200: { description: '成功套用草稿，回傳 undo_token' },
      400: { description: '參數錯誤或試圖變更 action / goal_id' },
      401: { description: '未授權' },
      404: { description: '找不到草稿票證或目標' },
      409: { description: '草稿已處理或目標狀態衝突' },
      410: { description: '草稿已過期' },
    },
  }),
  authMiddleware,
  validator('param', draftIdParamSchema),
  validator('json', confirmGoalDraftSchema),
  async (c) => {
    const userId = c.get('userId')
    const { id } = c.req.valid('param')
    const { approval_token, payload } = c.req.valid('json')

    try {
      const confirmation = await confirmGoalDraft(c.env.DB, userId, id, approval_token, payload)
      return c.json({ success: true, data: confirmation })
    } catch (error) {
      return handleDraftError(c, error)
    }
  }
)

goalDraftRoutes.post(
  '/:id/discard',
  describeRoute({
    tags: ['Goals'],
    summary: '捨棄未確認的目標草稿',
    responses: {
      200: { description: '成功捨棄草稿' },
      400: { description: '參數錯誤' },
      401: { description: '未授權' },
      404: { description: '找不到草稿票證' },
      409: { description: '草稿已處理' },
      410: { description: '草稿已過期' },
    },
  }),
  authMiddleware,
  validator('param', draftIdParamSchema),
  validator('json', discardGoalDraftSchema),
  async (c) => {
    const userId = c.get('userId')
    const { id } = c.req.valid('param')
    const { approval_token } = c.req.valid('json')

    try {
      await discardGoalDraft(c.env.DB, userId, id, approval_token)
      return c.json({ success: true, data: {} })
    } catch (error) {
      return handleDraftError(c, error)
    }
  }
)

goalDraftRoutes.post(
  '/:id/undo',
  describeRoute({
    tags: ['Goals'],
    summary: '復原已確認的目標草稿操作',
    responses: {
      200: { description: '成功復原' },
      400: { description: '參數錯誤' },
      401: { description: '未授權' },
      404: { description: '找不到可復原的操作' },
      409: { description: '操作已處理或目標已有後續修改' },
      410: { description: '復原期限已過' },
    },
  }),
  authMiddleware,
  validator('param', draftIdParamSchema),
  validator('json', undoGoalDraftSchema),
  async (c) => {
    const userId = c.get('userId')
    const { undo_token } = c.req.valid('json')

    try {
      await undoGoalDraft(c.env.DB, userId, c.req.valid('param').id, undo_token)
      return c.json({ success: true, data: {} })
    } catch (error) {
      return handleDraftError(c, error)
    }
  }
)
