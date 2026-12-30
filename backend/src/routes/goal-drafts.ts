import {
  confirmGoalDraftSchema,
  discardGoalDraftSchema,
  resumeGoalDraftSchema,
  undoGoalDraftSchema,
} from '@nobodyclimb/schemas'
import { type Context, Hono } from 'hono'
import { describeRoute, validator } from 'hono-openapi'
import { z } from 'zod'
import { requireActiveAccount } from '../middleware/active-account'
import { authMiddleware } from '../middleware/auth'
import {
  confirmGoalDraft,
  discardGoalDraft,
  GoalDraftError,
  listPendingGoalDrafts,
  readGoalDraftOutcome,
  resumeGoalDraft,
  undoGoalDraft,
} from '../services/domain/goal-drafts'
import type { Env } from '../types'

export const goalDraftRoutes = new Hono<{ Bindings: Env }>()

goalDraftRoutes.use(
  '*',
  async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  },
  authMiddleware,
  requireActiveAccount
)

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
      200: { description: '套用草稿或取回同一確認的原結果與 undo_token，重送不延長期限' },
      400: { description: '參數錯誤或試圖變更 action / goal_id' },
      401: { description: '未授權' },
      403: { description: '帳號已切換或失效' },
      404: { description: '找不到草稿票證或目標' },
      409: { description: '草稿已處理或目標狀態衝突' },
      410: { description: '草稿已過期' },
    },
  }),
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
      403: { description: '帳號已切換或失效' },
      404: { description: '找不到草稿票證' },
      409: { description: '草稿已處理' },
      410: { description: '草稿已過期' },
    },
  }),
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
      403: { description: '帳號已切換或失效' },
      404: { description: '找不到可復原的操作' },
      409: { description: '操作已處理或目標已有後續修改' },
      410: { description: '復原期限已過' },
    },
  }),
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

const changedAccount = {
  success: false,
  error: 'Account Changed',
  message: '登入帳號已變更，請重新整理',
}
goalDraftRoutes.get(
  '/',
  describeRoute({
    tags: ['Goals'],
    summary: '查詢本人可續編的目標草稿摘要',
    responses: {
      200: { description: '僅摘要，不含票證' },
      400: { description: '缺少帳號' },
      401: { description: '未登入' },
    },
  }),
  validator('query', z.object({ expected_user_id: z.string().min(1) }).strict()),
  async (c) => {
    const owner = c.get('userId')
    if (c.req.valid('query').expected_user_id !== owner) return c.json(changedAccount, 403)
    return c.json({ success: true, data: await listPendingGoalDrafts(c.env.DB, owner) })
  }
)
goalDraftRoutes.post(
  '/:id/resume',
  describeRoute({
    tags: ['Goals'],
    summary: '本人續編目標草稿並換發一次性確認票證',
    responses: {
      200: { description: '可編輯的目標草稿' },
      400: { description: '參數無效' },
      401: { description: '未登入' },
      404: { description: '找不到草稿或目標' },
      409: { description: '版本變更' },
      410: { description: '已到期' },
    },
  }),
  validator('param', draftIdParamSchema),
  validator('json', resumeGoalDraftSchema),
  async (c) => {
    const owner = c.get('userId')
    const body = c.req.valid('json')
    if (body.expected_user_id !== owner) return c.json(changedAccount, 403)
    try {
      return c.json({
        success: true,
        data: await resumeGoalDraft(c.env.DB, owner, c.req.valid('param').id, body.recovery_id),
      })
    } catch (error) {
      return handleDraftError(c, error)
    }
  }
)

goalDraftRoutes.get(
  '/:id/outcome',
  describeRoute({
    tags: ['Goals'],
    summary: '核對本人已放棄或復原的目標草稿',
    responses: {
      200: { description: '只有草稿識別碼及最終狀態' },
      400: { description: '缺少帳號或草稿識別碼' },
      401: { description: '未登入' },
      404: { description: '找不到仍在期限內的處理結果' },
    },
  }),
  validator('param', draftIdParamSchema),
  validator('query', z.object({ expected_user_id: z.string().min(1) }).strict()),
  async (c) => {
    const owner = c.get('userId')
    if (c.req.valid('query').expected_user_id !== owner) return c.json(changedAccount, 403)
    const data = await readGoalDraftOutcome(c.env.DB, owner, c.req.valid('param').id)
    if (!data) return c.json({ success: false, error: 'Not Found', message: '查無處理結果' }, 404)
    return c.json({ success: true, data })
  }
)
