import { Hono } from 'hono'
import { describeRoute, validator } from 'hono-openapi'
import { z } from 'zod'
import { adminMiddleware, authMiddleware, optionalAuthMiddleware } from '../middleware/auth'
import { Env, Gym } from '../types'
import { generateId, generateSlug, parsePagination } from '../utils/id'

export const gymsRoutes = new Hono<{ Bindings: Env }>()

/** 前台可見條件：未軟刪除、且非已歇業（已歇業只在後台顯示） */
const PUBLIC_GYM_FILTER = "deleted_at IS NULL AND status <> 'closed'"

const gymStatusSchema = z.enum(['active', 'closed', 'suspended', 'unverified'])

// Validation schemas
const listGymsQuerySchema = z.object({
  page: z.string().optional(),
  limit: z.string().optional(),
  city: z.string().optional(),
  featured: z.enum(['true', 'false']).optional(),
  search: z.string().optional(),
  /** 僅管理員有效：一併列出已歇業與已刪除的岩館 */
  include_hidden: z.enum(['true', 'false']).optional(),
})

const gymIdParamSchema = z.object({
  id: z.string().min(1),
})

const gymSlugParamSchema = z.object({
  slug: z.string().min(1),
})

const featuredQuerySchema = z.object({
  limit: z.string().optional(),
})

const reviewsQuerySchema = z.object({
  page: z.string().optional(),
  limit: z.string().optional(),
})

const createGymSchema = z.object({
  name: z.string().min(1),
  slug: z.string().optional(),
  description: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  region: z.string().optional(),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional(),
  website: z.string().url().optional(),
  cover_image: z.string().optional(),
  is_featured: z.number().optional(),
  opening_hours: z.record(z.string()).optional(),
  facilities: z.array(z.string()).optional(),
  price_info: z.record(z.any()).optional(),
  status: gymStatusSchema.optional(),
  closed_at: z.string().nullable().optional(),
  status_note: z.string().nullable().optional(),
  status_checked_at: z.string().nullable().optional(),
})

const updateGymSchema = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  region: z.string().optional(),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional(),
  website: z.string().url().optional(),
  cover_image: z.string().optional(),
  is_featured: z.number().optional(),
  opening_hours: z.record(z.string()).optional(),
  facilities: z.array(z.string()).optional(),
  price_info: z.record(z.any()).optional(),
  status: gymStatusSchema.optional(),
  closed_at: z.string().nullable().optional(),
  status_note: z.string().nullable().optional(),
  status_checked_at: z.string().nullable().optional(),
})

// GET /gyms - List all gyms
gymsRoutes.get(
  '/',
  describeRoute({
    tags: ['Gyms'],
    summary: '取得岩館列表',
    description:
      '取得岩館列表，支援分頁、搜尋、城市過濾和精選過濾。不含已歇業與已刪除的岩館；管理員可帶 include_hidden=true 一併列出',
    responses: {
      200: { description: '成功取得岩館列表' },
    },
  }),
  optionalAuthMiddleware,
  validator('query', listGymsQuerySchema),
  async (c) => {
    const { page, limit, offset } = parsePagination(c.req.query('page'), c.req.query('limit'))
    const city = c.req.query('city')
    const featured = c.req.query('featured')
    const search = c.req.query('search')
    const isAdmin = c.get('user')?.role === 'admin'
    const includeHidden = isAdmin && c.req.query('include_hidden') === 'true'

    let whereClause = includeHidden ? '1=1' : PUBLIC_GYM_FILTER
    const params: (string | number)[] = []

    if (search) {
      whereClause += ' AND (name LIKE ? OR address LIKE ? OR city LIKE ?)'
      const searchPattern = `%${search}%`
      params.push(searchPattern, searchPattern, searchPattern)
    }

    if (city) {
      whereClause += ' AND city = ?'
      params.push(city)
    }

    if (featured === 'true') {
      whereClause += ' AND is_featured = 1'
    }

    const countResult = await c.env.DB.prepare(
      `SELECT COUNT(*) as count FROM gyms WHERE ${whereClause}`
    )
      .bind(...params)
      .first<{ count: number }>()
    const total = countResult?.count || 0

    const gyms = await c.env.DB.prepare(
      `SELECT * FROM gyms WHERE ${whereClause}
     ORDER BY is_featured DESC, rating_avg DESC, name ASC
     LIMIT ? OFFSET ?`
    )
      .bind(...params, limit, offset)
      .all<Gym>()

    return c.json({
      success: true,
      data: gyms.results.map((gym) => ({
        ...gym,
        opening_hours: gym.opening_hours ? JSON.parse(gym.opening_hours) : null,
        facilities: gym.facilities ? JSON.parse(gym.facilities) : [],
        price_info: gym.price_info ? JSON.parse(gym.price_info) : null,
      })),
      pagination: {
        page,
        limit,
        total,
        total_pages: Math.ceil(total / limit),
      },
    })
  }
)

// GET /gyms/featured - Get featured gyms
gymsRoutes.get(
  '/featured',
  describeRoute({
    tags: ['Gyms'],
    summary: '取得精選岩館',
    description: '取得精選岩館列表，可指定數量限制',
    responses: {
      200: { description: '成功取得精選岩館列表' },
    },
  }),
  validator('query', featuredQuerySchema),
  async (c) => {
    const limit = parseInt(c.req.query('limit') || '6', 10)

    const gyms = await c.env.DB.prepare(
      `SELECT * FROM gyms WHERE is_featured = 1 AND ${PUBLIC_GYM_FILTER} ORDER BY rating_avg DESC LIMIT ?`
    )
      .bind(limit)
      .all<Gym>()

    return c.json({
      success: true,
      data: gyms.results.map((gym) => ({
        ...gym,
        opening_hours: gym.opening_hours ? JSON.parse(gym.opening_hours) : null,
        facilities: gym.facilities ? JSON.parse(gym.facilities) : [],
        price_info: gym.price_info ? JSON.parse(gym.price_info) : null,
      })),
    })
  }
)

// GET /gyms/:id - Get gym by ID
gymsRoutes.get(
  '/:id',
  describeRoute({
    tags: ['Gyms'],
    summary: '根據 ID 取得岩館',
    description: '根據岩館 ID 取得單一岩館的詳細資訊',
    responses: {
      200: { description: '成功取得岩館資料' },
      404: { description: '找不到指定的岩館' },
    },
  }),
  validator('param', gymIdParamSchema),
  async (c) => {
    const id = c.req.param('id')

    const gym = await c.env.DB.prepare(`SELECT * FROM gyms WHERE id = ? AND ${PUBLIC_GYM_FILTER}`)
      .bind(id)
      .first<Gym>()

    if (!gym) {
      return c.json(
        {
          success: false,
          error: 'Not Found',
          message: 'Gym not found',
        },
        404
      )
    }

    return c.json({
      success: true,
      data: {
        ...gym,
        opening_hours: gym.opening_hours ? JSON.parse(gym.opening_hours) : null,
        facilities: gym.facilities ? JSON.parse(gym.facilities) : [],
        price_info: gym.price_info ? JSON.parse(gym.price_info) : null,
      },
    })
  }
)

// GET /gyms/slug/:slug - Get gym by slug
gymsRoutes.get(
  '/slug/:slug',
  describeRoute({
    tags: ['Gyms'],
    summary: '根據 slug 取得岩館',
    description: '根據岩館 slug 取得單一岩館的詳細資訊',
    responses: {
      200: { description: '成功取得岩館資料' },
      404: { description: '找不到指定的岩館' },
    },
  }),
  validator('param', gymSlugParamSchema),
  async (c) => {
    const slug = c.req.param('slug')

    const gym = await c.env.DB.prepare(`SELECT * FROM gyms WHERE slug = ? AND ${PUBLIC_GYM_FILTER}`)
      .bind(slug)
      .first<Gym>()

    if (!gym) {
      return c.json(
        {
          success: false,
          error: 'Not Found',
          message: 'Gym not found',
        },
        404
      )
    }

    return c.json({
      success: true,
      data: {
        ...gym,
        opening_hours: gym.opening_hours ? JSON.parse(gym.opening_hours) : null,
        facilities: gym.facilities ? JSON.parse(gym.facilities) : [],
        price_info: gym.price_info ? JSON.parse(gym.price_info) : null,
      },
    })
  }
)

// GET /gyms/:id/reviews - Get reviews for a gym
gymsRoutes.get(
  '/:id/reviews',
  describeRoute({
    tags: ['Gyms'],
    summary: '取得岩館評論',
    description: '取得指定岩館的所有評論，支援分頁',
    responses: {
      200: { description: '成功取得岩館評論列表' },
    },
  }),
  validator('param', gymIdParamSchema),
  validator('query', reviewsQuerySchema),
  async (c) => {
    const gymId = c.req.param('id')
    const { page, limit, offset } = parsePagination(c.req.query('page'), c.req.query('limit'))

    const countResult = await c.env.DB.prepare(
      `SELECT COUNT(*) as count FROM reviews WHERE entity_type = 'gym' AND entity_id = ?`
    )
      .bind(gymId)
      .first<{ count: number }>()
    const total = countResult?.count || 0

    const reviews = await c.env.DB.prepare(
      `SELECT r.*, u.username, u.display_name, u.avatar_url
     FROM reviews r
     JOIN users u ON r.user_id = u.id
     WHERE r.entity_type = 'gym' AND r.entity_id = ?
     ORDER BY r.created_at DESC
     LIMIT ? OFFSET ?`
    )
      .bind(gymId, limit, offset)
      .all()

    return c.json({
      success: true,
      data: reviews.results,
      pagination: {
        page,
        limit,
        total,
        total_pages: Math.ceil(total / limit),
      },
    })
  }
)

// POST /gyms - Create new gym (admin only)
gymsRoutes.post(
  '/',
  describeRoute({
    tags: ['Gyms'],
    summary: '建立新岩館',
    description: '建立一個新的岩館資料（僅限管理員）',
    responses: {
      201: { description: '成功建立岩館' },
      400: { description: '請求參數錯誤' },
      401: { description: '未授權，需要登入' },
      403: { description: '無權限，僅限管理員' },
      409: { description: 'slug 已被使用（含已刪除的岩館）' },
    },
  }),
  authMiddleware,
  adminMiddleware,
  validator('json', createGymSchema),
  async (c) => {
    const body = await c.req.json<Partial<Gym>>()

    if (!body.name) {
      return c.json(
        {
          success: false,
          error: 'Bad Request',
          message: 'Name is required',
        },
        400
      )
    }

    const id = generateId()
    const slug = body.slug || generateSlug(body.name)

    // slug 有唯一限制；軟刪除的岩館仍佔用 slug，提示改用復原
    const slugOwner = await c.env.DB.prepare('SELECT id, deleted_at FROM gyms WHERE slug = ?')
      .bind(slug)
      .first<{ id: string; deleted_at: string | null }>()
    if (slugOwner) {
      return c.json(
        {
          success: false,
          error: 'Conflict',
          message: slugOwner.deleted_at
            ? `Slug is used by a deleted gym (${slugOwner.id}); restore it instead`
            : 'Slug already exists',
        },
        409
      )
    }

    await c.env.DB.prepare(
      `INSERT INTO gyms (
      id, name, slug, description, address, city, region,
      latitude, longitude, phone, email, website, cover_image,
      is_featured, opening_hours, facilities, price_info,
      status, closed_at, status_note, status_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        body.name,
        slug,
        body.description || null,
        body.address || null,
        body.city || null,
        body.region || null,
        body.latitude || null,
        body.longitude || null,
        body.phone || null,
        body.email || null,
        body.website || null,
        body.cover_image || null,
        body.is_featured || 0,
        body.opening_hours ? JSON.stringify(body.opening_hours) : null,
        body.facilities ? JSON.stringify(body.facilities) : null,
        body.price_info ? JSON.stringify(body.price_info) : null,
        body.status || 'active',
        body.closed_at || null,
        body.status_note || null,
        body.status_checked_at || null
      )
      .run()

    const gym = await c.env.DB.prepare('SELECT * FROM gyms WHERE id = ?').bind(id).first<Gym>()

    return c.json(
      {
        success: true,
        data: gym,
      },
      201
    )
  }
)

// PUT /gyms/:id - Update gym (admin only)
gymsRoutes.put(
  '/:id',
  describeRoute({
    tags: ['Gyms'],
    summary: '更新岩館資料',
    description: '更新指定岩館的資料（僅限管理員）',
    responses: {
      200: { description: '成功更新岩館資料' },
      400: { description: '請求參數錯誤或無欄位需更新' },
      401: { description: '未授權，需要登入' },
      403: { description: '無權限，僅限管理員' },
      404: { description: '找不到指定的岩館' },
    },
  }),
  authMiddleware,
  adminMiddleware,
  validator('param', gymIdParamSchema),
  validator('json', updateGymSchema),
  async (c) => {
    const id = c.req.param('id')
    const body = await c.req.json<Partial<Gym>>()

    const existing = await c.env.DB.prepare('SELECT id FROM gyms WHERE id = ?').bind(id).first()

    if (!existing) {
      return c.json(
        {
          success: false,
          error: 'Not Found',
          message: 'Gym not found',
        },
        404
      )
    }

    const updates: string[] = []
    const values: (string | number | null)[] = []

    const fields = [
      'name',
      'description',
      'address',
      'city',
      'region',
      'latitude',
      'longitude',
      'phone',
      'email',
      'website',
      'cover_image',
      'is_featured',
      'status',
      'closed_at',
      'status_note',
      'status_checked_at',
    ]

    for (const field of fields) {
      if (body[field as keyof Gym] !== undefined) {
        updates.push(`${field} = ?`)
        values.push(body[field as keyof Gym] as string | number | null)
      }
    }

    // Handle JSON fields
    if (body.opening_hours !== undefined) {
      updates.push('opening_hours = ?')
      values.push(JSON.stringify(body.opening_hours))
    }
    if (body.facilities !== undefined) {
      updates.push('facilities = ?')
      values.push(JSON.stringify(body.facilities))
    }
    if (body.price_info !== undefined) {
      updates.push('price_info = ?')
      values.push(JSON.stringify(body.price_info))
    }

    if (updates.length === 0) {
      return c.json(
        {
          success: false,
          error: 'Bad Request',
          message: 'No fields to update',
        },
        400
      )
    }

    // 標為已歇業但沒給歇業日期時，記下今天；改回其他狀態時清掉歇業日期
    if (body.status === 'closed' && body.closed_at === undefined) {
      updates.push("closed_at = COALESCE(closed_at, date('now'))")
    } else if (body.status && body.status !== 'closed' && body.closed_at === undefined) {
      updates.push('closed_at = NULL')
    }

    updates.push("updated_at = datetime('now')")
    values.push(id)

    await c.env.DB.prepare(`UPDATE gyms SET ${updates.join(', ')} WHERE id = ?`)
      .bind(...values)
      .run()

    const gym = await c.env.DB.prepare('SELECT * FROM gyms WHERE id = ?').bind(id).first<Gym>()

    return c.json({
      success: true,
      data: gym,
    })
  }
)

// DELETE /gyms/:id - Delete gym (admin only)
gymsRoutes.delete(
  '/:id',
  describeRoute({
    tags: ['Gyms'],
    summary: '刪除岩館（軟刪除）',
    description:
      '將岩館標為已刪除，前台不再顯示；資料與封面圖保留，可用 POST /gyms/:id/restore 復原（僅限管理員）',
    responses: {
      200: { description: '成功刪除岩館' },
      401: { description: '未授權，需要登入' },
      403: { description: '無權限，僅限管理員' },
      404: { description: '找不到指定的岩館' },
    },
  }),
  authMiddleware,
  adminMiddleware,
  validator('param', gymIdParamSchema),
  async (c) => {
    const id = c.req.param('id')

    const existing = await c.env.DB.prepare(
      'SELECT id FROM gyms WHERE id = ? AND deleted_at IS NULL'
    )
      .bind(id)
      .first()

    if (!existing) {
      return c.json(
        {
          success: false,
          error: 'Not Found',
          message: 'Gym not found',
        },
        404
      )
    }

    // 軟刪除：保留資料與 R2 封面圖，方便復原
    await c.env.DB.prepare(
      "UPDATE gyms SET deleted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
    )
      .bind(id)
      .run()

    return c.json({
      success: true,
      message: 'Gym deleted successfully',
    })
  }
)

// POST /gyms/:id/restore - Restore a soft-deleted gym (admin only)
gymsRoutes.post(
  '/:id/restore',
  describeRoute({
    tags: ['Gyms'],
    summary: '復原已刪除的岩館',
    description: '清除岩館的軟刪除標記（僅限管理員）。已歇業狀態不受影響，需另外用 PUT 改 status',
    responses: {
      200: { description: '成功復原岩館' },
      401: { description: '未授權，需要登入' },
      403: { description: '無權限，僅限管理員' },
      404: { description: '找不到已刪除的指定岩館' },
    },
  }),
  authMiddleware,
  adminMiddleware,
  validator('param', gymIdParamSchema),
  async (c) => {
    const id = c.req.param('id')

    const existing = await c.env.DB.prepare(
      'SELECT id FROM gyms WHERE id = ? AND deleted_at IS NOT NULL'
    )
      .bind(id)
      .first()

    if (!existing) {
      return c.json(
        {
          success: false,
          error: 'Not Found',
          message: 'Deleted gym not found',
        },
        404
      )
    }

    await c.env.DB.prepare(
      "UPDATE gyms SET deleted_at = NULL, updated_at = datetime('now') WHERE id = ?"
    )
      .bind(id)
      .run()

    const gym = await c.env.DB.prepare('SELECT * FROM gyms WHERE id = ?').bind(id).first<Gym>()

    return c.json({
      success: true,
      data: gym,
    })
  }
)
