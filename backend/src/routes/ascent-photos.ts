import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { describeRoute, validator } from 'hono-openapi'
import { z } from 'zod'
import { authMiddleware, optionalAuthMiddleware } from '../middleware/auth'
import { photoKey } from '../services/domain/ascent-photos'
import type { Env } from '../types'
import { sanitizeAscentImage } from '../utils/ascent-image'
import { generateId } from '../utils/id'

export const ascentPhotoRoutes = new Hono<{ Bindings: Env }>()
const unavailable = { success: false, error: 'Unavailable', message: '暫時無法使用攀登照片' }
const denied = { success: false, error: 'Forbidden', message: '請確認登入帳號' }
const invalid = {
  success: false,
  error: 'InvalidImage',
  message: '請選擇有效的 JPEG、PNG 或 WebP 圖片',
}
const maxSize = 500 * 1024
const tooLarge = { success: false, error: 'TooLarge', message: '照片大小不可超過 500 KB' }
const owner = z.object({ expected_user_id: z.string().min(1) })

ascentPhotoRoutes.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  await next()
})

ascentPhotoRoutes.post(
  '/',
  describeRoute({
    tags: ['Ascents'],
    summary: '暫存本人攀登照片',
    responses: {
      201: { description: '已暫存' },
      400: { description: '圖片無效' },
      403: { description: '帳號無效' },
      413: { description: '圖片過大' },
      503: { description: '儲存空間無法使用' },
    },
  }),
  authMiddleware,
  validator('query', owner, (result, c) => {
    if (!result.success) return c.json(denied, 400)
  }),
  bodyLimit({ maxSize: maxSize + 16384, onError: (c) => c.json(tooLarge, 413) }),
  async (c) => {
    const userId = c.get('userId')
    const bucket = c.env.ASCENT_PHOTOS
    if (userId !== c.req.valid('query').expected_user_id) return c.json(denied, 403)
    if (!bucket) return c.json(unavailable, 503)
    const form = await c.req.formData().catch(() => null)
    const file = form?.get('image') as string | File | undefined | null
    if (!file || typeof file === 'string' || form?.getAll('image').length !== 1)
      return c.json(invalid, 400)
    if (file.size > maxSize) return c.json(tooLarge, 413)
    const image = sanitizeAscentImage(new Uint8Array(await file.arrayBuffer()))
    if (!image || image.contentType !== file.type) return c.json(invalid, 400)
    const id = generateId()
    const db = c.env.DB
    // 先登記短效上傳，當程序中斷仍有後續清理依據。
    const inserted = await db
      .prepare(`INSERT INTO ascent_photos (id,user_id,state,expires_at)
    SELECT ?,id,'uploading',unixepoch()+3600 FROM users WHERE id=? AND is_active=1 RETURNING id`)
      .bind(id, userId)
      .first()
    if (!inserted) return c.json(denied, 403)
    try {
      const stored = await bucket.put(photoKey(id), image.bytes, {
        httpMetadata: { contentType: image.contentType, cacheControl: 'private, no-store' },
      })
      if (!stored) throw new Error('無法寫入照片')
      const ready = await db
        .prepare(`UPDATE ascent_photos SET state='pending',expires_at=unixepoch()+86400
    WHERE id=? AND state='uploading' AND expires_at>unixepoch() AND EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1) RETURNING id`)
        .bind(id, userId)
        .first()
      if (ready) return c.json({ success: true, data: { url: '/ascents/photos/' + id } }, 201)
    } catch {
      // 不回傳物件鍵或儲存服務錯誤，未完成的上傳由排程重試清理。
      return c.json(unavailable, 503)
    }
    await bucket.delete(photoKey(id))
    return c.json(denied, 403)
  }
)

async function canRead(db: D1Database, id: string, viewer: string | null) {
  return db
    .prepare(`SELECT 1 FROM ascent_photos p
 JOIN users u ON u.id=p.user_id AND u.is_active=1
 LEFT JOIN user_route_ascents a ON a.id=p.ascent_id AND a.user_id=p.user_id
 WHERE p.id=? AND (
  (p.state='pending' AND p.expires_at>unixepoch() AND p.user_id=?) OR
  (p.state='attached' AND (a.is_public=1 OR a.user_id=?) AND
    EXISTS(SELECT 1 FROM json_each(a.photos) WHERE value='/ascents/photos/'||p.id))
 )`)
    .bind(id, viewer, viewer)
    .first()
}

ascentPhotoRoutes.get(
  '/:id',
  describeRoute({
    tags: ['Ascents'],
    summary: '按攀登紀錄當下權限讀取照片',
    responses: { 200: { description: '圖片' }, 404: { description: '照片不存在或無權限' } },
  }),
  optionalAuthMiddleware,
  validator('param', z.object({ id: z.string().regex(/^[a-f0-9]{32}$/) }), (result, c) => {
    if (!result.success) return c.json(invalid, 400)
  }),
  validator('query', owner.partial(), (result, c) => {
    if (!result.success) return c.json(denied, 400)
  }),
  async (c) => {
    const { id } = c.req.valid('param')
    const viewer = c.req.valid('query').expected_user_id ?? null
    if (viewer && viewer !== c.get('userId')) return c.json(denied, 403)
    const missing = { success: false, error: 'NotFound', message: '找不到照片' }
    const bucket = c.env.ASCENT_PHOTOS
    if (!bucket) return c.json(unavailable, 503)
    if (!(await canRead(c.env.DB, id, viewer))) return c.json(missing, 404)
    const object = await bucket.get(photoKey(id))
    if (!object) return c.json(missing, 404)
    const type = object.httpMetadata?.contentType
    const bytes = await object.arrayBuffer()
    if (
      !type ||
      !['image/jpeg', 'image/webp', 'image/png'].includes(type) ||
      !(await canRead(c.env.DB, id, viewer))
    )
      return c.json(missing, 404)
    c.header('Content-Type', type)
    return c.body(bytes)
  }
)
