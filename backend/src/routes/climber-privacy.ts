import { climberPrivacyChangeSchema } from '@nobodyclimb/schemas'
import { type Context, Hono } from 'hono'
import { describeRoute, validator } from 'hono-openapi'
import { z } from 'zod'
import { authMiddleware } from '../middleware/auth'
import { changeClimberPrivacy, readClimberPrivacy } from '../repositories/climber-privacy'
import type { Env } from '../types'

export const climberPrivacyRoutes = new Hono<{ Bindings: Env }>()
const inactive = { success: false, error: 'Forbidden', message: '帳號已失效，請重新登入' }
function invalid(result: { success: boolean }, c: Context) {
  if (!result.success)
    return c.json(
      { success: false, error: 'Invalid Request', message: '請確認帳號、年齡段及公開設定' },
      400
    )
}
climberPrivacyRoutes.use(
  '*',
  async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  },
  authMiddleware,
  validator('query', z.object({ expected_user_id: z.string().min(1) }), invalid),
  async (c, next) => {
    if (c.req.query('expected_user_id') !== c.get('userId')) {
      return c.json(
        { success: false, error: 'Account Changed', message: '登入帳號已變更，請重新載入' },
        403
      )
    }
    await next()
  }
)
function describe(summary: string) {
  return describeRoute({
    tags: ['Climber Privacy'],
    summary,
    responses: {
      200: { description: '成功' },
      400: { description: '設定無效' },
      401: { description: '請先登入' },
      403: { description: '登入帳號已變更或已失效' },
      409: { description: '設定已變更' },
    },
  })
}
climberPrivacyRoutes.get('/', describe('取得本人年齡段與攀登紀錄預設公開設定'), async (c) => {
  const data = await readClimberPrivacy(c.env.DB, c.get('userId'))
  if (!data) return c.json(inactive, 403)
  return c.json({ success: true, data })
})
climberPrivacyRoutes.put(
  '/',
  describe('更新本人年齡段與攀登紀錄預設公開設定'),
  validator('json', climberPrivacyChangeSchema, invalid),
  async (c) => {
    const data = await changeClimberPrivacy(c.env.DB, c.get('userId'), c.req.valid('json'))
    if (!data) return c.json(inactive, 403)
    if (data === 'conflict')
      return c.json({ success: false, error: 'Conflict', message: '設定已更新，請重新載入' }, 409)
    return c.json({ success: true, data })
  }
)
