import { consentChangeSchema, consentScopeSchema } from '@nobodyclimb/schemas'
import { type Context, Hono } from 'hono'
import { describeRoute, validator } from 'hono-openapi'
import { z } from 'zod'
import { authMiddleware } from '../middleware/auth'
import { isConsentAccountActive, revokeShare } from '../repositories/consents'
import { changeConsent, readConsentCenter } from '../services/domain/consents'
import type { Env } from '../types'

export const consentRoutes = new Hono<{ Bindings: Env }>()
function invalid(result: { success: boolean }, c: Context) {
  if (!result.success)
    return c.json(
      { success: false, error: 'Invalid Request', message: '請確認同意範圍、帳號及版本' },
      400
    )
}
consentRoutes.use(
  '*',
  async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  },
  authMiddleware,
  validator('query', z.object({ expected_user_id: z.string().min(1) }), invalid),
  async (c, next) => {
    // 防止切換帳號後，舊畫面以另一帳號的新憑證送出操作。
    if (c.req.query('expected_user_id') !== c.get('userId')) {
      return c.json(
        { success: false, error: 'Account Changed', message: '登入帳號已變更，請重新載入' },
        403
      )
    }
    if (!(await isConsentAccountActive(c.env.DB, c.get('userId')))) {
      return c.json({ success: false, error: 'Forbidden', message: '帳號已失效，請重新登入' }, 403)
    }
    await next()
  }
)
function describe(summary: string) {
  return describeRoute({
    tags: ['Consents'],
    summary,
    responses: {
      200: { description: '成功' },
      400: { description: '參數無效' },
      401: { description: '請先登入' },
      403: { description: '登入帳號已變更或已失效' },
      404: { description: '找不到分享' },
      409: { description: '同意版本已變更' },
    },
  })
}
consentRoutes.get('/', describe('查詢本人各項同意與有效分享'), async (c) => {
  return c.json({ success: true, data: await readConsentCenter(c.env.DB, c.get('userId')) })
})
consentRoutes.put(
  '/:scope',
  describe('更新本人單項同意'),
  validator('param', z.object({ scope: consentScopeSchema }), invalid),
  validator('json', consentChangeSchema, invalid),
  async (c) => {
    const { scope } = c.req.valid('param')
    const change = c.req.valid('json')
    if (
      scope === 'pt'
        ? change.granted !== !!change.pt_resources?.length
        : change.pt_resources !== undefined
    ) {
      return c.json(
        { success: false, error: 'Invalid Request', message: '請確認分享資料類別' },
        400
      )
    }
    const data = await changeConsent(c.env.DB, c.get('userId'), scope, change)
    if (!data)
      return c.json(
        { success: false, error: 'Conflict', message: '同意狀態已更新，請重新載入' },
        409
      )
    return c.json({ success: true, data })
  }
)
consentRoutes.delete(
  '/shares/:id',
  describe('撤銷本人單筆分享'),
  validator('param', z.object({ id: z.string().regex(/^[a-f0-9]{32}$/) }), invalid),
  async (c) => {
    const revoked = await revokeShare(c.env.DB, c.get('userId'), c.req.valid('param').id)
    if (!revoked)
      return c.json({ success: false, error: 'Not Found', message: '找不到這筆分享' }, 404)
    return c.json({ success: true })
  }
)
