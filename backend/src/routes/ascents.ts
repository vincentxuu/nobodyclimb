import { isAscentPhotoRef, operationIssuedAt } from '@nobodyclimb/utils'
import { Hono, type MiddlewareHandler } from 'hono'
import { describeRoute, validator } from 'hono-openapi'
import { z } from 'zod'
import { authMiddleware, optionalAuthMiddleware } from '../middleware/auth'
import { ASCENT_DEFAULT_SQL } from '../repositories/climber-privacy'
import { cleanupAscentPhotos } from '../services/domain/ascent-photos'
import { GoalService } from '../services/domain/goals'
import { RecommendationService } from '../services/domain/recommendation'
import { Env, UserRouteAscent } from '../types'
import {
  generateId,
  isValidAscentType,
  parsePagination,
  safeJsonParse,
  toBool,
  VALID_ASCENT_TYPES,
} from '../utils/id'
import { ascentPhotoRoutes } from './ascent-photos'

export const ascentsRoutes = new Hono<{ Bindings: Env }>()

ascentsRoutes.route('/photos', ascentPhotoRoutes)

const photoConflict = {
  success: false,
  error: 'PhotoUnavailable',
  message: '照片已失效或已用於其他紀錄，請重新選取',
}
async function saveAscent(db: D1Database, statements: D1PreparedStatement[]) {
  try {
    const [write] = await db.batch(statements)
    return write
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('ascent_photo_not_available') ||
        String(error.cause).includes('ascent_photo_not_available'))
    )
      return null
    throw error
  }
}

const activeAccount = 'EXISTS (SELECT 1 FROM users WHERE id = ? AND is_active = 1)'
const forbidden = { success: false, error: 'Forbidden', message: '無法存取此攀登紀錄' }

// JWT 到期前帳號可能已停權。寫入時也在同一條 SQL 重新確認權限。
// 舊版客戶端未傳發起帳號。新版可阻擋切換登入後才送達的私人請求。
const ownerQuery = validator(
  'query',
  z.object({ expected_user_id: z.string().optional() }),
  (result, c) => {
    if (!result.success) return c.json(forbidden, 403)
  }
)
const requireActiveAccount: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  c.header('Cache-Control', 'private, no-store')
  const expected = c.req.query('expected_user_id')
  if (expected !== undefined && expected !== c.get('userId')) return c.json(forbidden, 403)
  const active = await c.env.DB.prepare('SELECT 1 FROM users WHERE id = ? AND is_active = 1')
    .bind(c.get('userId'))
    .first()
  if (!active) return c.json(forbidden, 403)
  await next()
}

// 舊版客戶端固定送 true，只有使用者逐筆選擇公開才可覆蓋私密預設。
const visibilityInput = validator(
  'json',
  z
    .object({
      operation_id: z.string().max(64).optional(),
      is_public: z.boolean().optional(),
      visibility_confirmed: z.boolean().optional(),
      photos: z
        .array(
          z
            .string()
            .min(1)
            .max(4096)
            .refine((value) => isAscentPhotoRef(value) || /^https?:\/\//i.test(value))
        )
        .max(5)
        .refine((items) => new Set(items).size === items.length)
        .optional(),
    })
    .passthrough(),
  (result, c) => {
    if (!result.success)
      return c.json(
        { success: false, error: 'Bad Request', message: '操作識別碼、公開設定或照片格式錯誤' },
        400
      )
  }
)

function refreshPublicStats(db: D1Database, routeId: string) {
  return db
    .prepare(`UPDATE routes SET
 (ascent_count,community_rating_avg,community_rating_count)=(
 SELECT COUNT(*), AVG(rating), COUNT(rating) FROM user_route_ascents WHERE route_id=? AND is_public=1)
 WHERE id=? AND changes() > 0`)
    .bind(routeId, routeId)
}

// ============================================
// GET /ascents - 取得當前使用者的攀爬記錄
// ============================================
ascentsRoutes.get(
  '/',
  describeRoute({
    tags: ['Ascents'],
    summary: '取得當前使用者的攀爬記錄',
    description:
      '取得已登入使用者的所有攀爬記錄，支援路線、岩場、攀爬類型、日期範圍等篩選條件，並支援分頁',
    responses: {
      200: { description: '成功取得攀爬記錄列表' },
      401: { description: '未授權，需要登入' },
      403: { description: '帳號已停權或無權存取' },
    },
  }),
  authMiddleware,
  ownerQuery,
  requireActiveAccount,
  async (c) => {
    const userId = c.get('userId')
    const { page, limit, offset } = parsePagination(c.req.query('page'), c.req.query('limit'))

    const routeId = c.req.query('route_id')
    const cragId = c.req.query('crag_id')
    const ascentType = c.req.query('ascent_type')
    const dateFrom = c.req.query('date_from')
    const dateTo = c.req.query('date_to')

    let whereClause = 'a.user_id = ?'
    const params: (string | number)[] = [userId]

    if (routeId) {
      whereClause += ' AND a.route_id = ?'
      params.push(routeId)
    }

    if (cragId) {
      whereClause += ' AND r.crag_id = ?'
      params.push(cragId)
    }

    if (ascentType) {
      whereClause += ' AND a.ascent_type = ?'
      params.push(ascentType)
    }

    if (dateFrom) {
      whereClause += ' AND a.ascent_date >= ?'
      params.push(dateFrom)
    }

    if (dateTo) {
      whereClause += ' AND a.ascent_date <= ?'
      params.push(dateTo)
    }

    // Get total count
    const countResult = await c.env.DB.prepare(
      `SELECT COUNT(*) as count
     FROM user_route_ascents a
     JOIN routes r ON a.route_id = r.id
     WHERE ${whereClause}`
    )
      .bind(...params)
      .first<{ count: number }>()
    const total = countResult?.count || 0

    // Get paginated results with route info
    const ascents = await c.env.DB.prepare(
      `SELECT
       a.*,
       r.name as route_name,
       r.grade as route_grade,
       r.crag_id,
       c.name as crag_name
     FROM user_route_ascents a
     JOIN routes r ON a.route_id = r.id
     JOIN crags c ON r.crag_id = c.id
     WHERE ${whereClause}
     ORDER BY a.ascent_date DESC, a.created_at DESC
     LIMIT ? OFFSET ?`
    )
      .bind(...params, limit, offset)
      .all()

    return c.json({
      success: true,
      data: ascents.results.map((ascent: Record<string, unknown>) => ({
        ...ascent,
        photos: safeJsonParse<string[]>(ascent.photos as string, []),
        is_public: toBool(ascent.is_public as number),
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

// ============================================
// GET /ascents/stats - 取得攀爬統計
// ============================================
ascentsRoutes.get(
  '/stats',
  describeRoute({
    tags: ['Ascents'],
    summary: '取得攀爬統計',
    description:
      '取得當前使用者的攀爬統計資料，包含總攀爬次數、唯一路線數、唯一岩場數、按攀爬類型統計、按難度統計、最近 12 個月統計、最高難度及最近攀爬記錄',
    responses: {
      200: { description: '成功取得攀爬統計資料' },
      401: { description: '未授權，需要登入' },
      403: { description: '帳號已停權或無權存取' },
    },
  }),
  authMiddleware,
  ownerQuery,
  requireActiveAccount,
  async (c) => {
    const userId = c.get('userId')
    const year = c.req.query('year') // 可選的年份篩選

    // 年份篩選 SQL 片段
    let yearFilter = ''
    const yearParams: string[] = []
    if (year) {
      const yearNum = parseInt(year, 10)
      if (isNaN(yearNum) || yearNum < 1900 || yearNum > new Date().getFullYear() + 10) {
        return c.json(
          { success: false, error: 'Bad Request', message: 'Invalid year parameter' },
          400
        )
      }
      yearFilter = ` AND a.ascent_date >= ? AND a.ascent_date < ?`
      yearParams.push(`${yearNum}-01-01`, `${yearNum + 1}-01-01`)
    }

    // 總攀爬統計
    const totalStats = await c.env.DB.prepare(
      `SELECT
       COUNT(*) as total_ascents,
       COUNT(DISTINCT a.route_id) as unique_routes,
       COUNT(DISTINCT r.crag_id) as unique_crags
     FROM user_route_ascents a
     JOIN routes r ON a.route_id = r.id
     WHERE a.user_id = ?${yearFilter}`
    )
      .bind(userId, ...yearParams)
      .first<{ total_ascents: number; unique_routes: number; unique_crags: number }>()

    // 按攀爬類型統計
    const byType = await c.env.DB.prepare(
      `SELECT a.ascent_type, COUNT(*) as count
     FROM user_route_ascents a
     WHERE a.user_id = ?${yearFilter}
     GROUP BY a.ascent_type`
    )
      .bind(userId, ...yearParams)
      .all<{ ascent_type: string; count: number }>()

    // 按難度統計
    const byGrade = await c.env.DB.prepare(
      `SELECT r.grade, COUNT(*) as count
     FROM user_route_ascents a
     JOIN routes r ON a.route_id = r.id
     WHERE a.user_id = ? AND r.grade IS NOT NULL${yearFilter}
     GROUP BY r.grade
     ORDER BY r.grade`
    )
      .bind(userId, ...yearParams)
      .all<{ grade: string; count: number }>()

    // 最近 12 個月統計（不受年份篩選影響）
    const byMonth = await c.env.DB.prepare(
      `SELECT
       strftime('%Y-%m', ascent_date) as month,
       COUNT(*) as count
     FROM user_route_ascents
     WHERE user_id = ? AND ascent_date >= date('now', '-12 months')
     GROUP BY month
     ORDER BY month DESC`
    )
      .bind(userId)
      .all<{ month: string; count: number }>()

    // 最高難度（按路線類型）
    const highestGrades = await c.env.DB.prepare(
      `SELECT r.route_type, MAX(r.grade) as highest_grade
     FROM user_route_ascents a
     JOIN routes r ON a.route_id = r.id
     WHERE a.user_id = ? AND a.ascent_type NOT IN ('attempt')${yearFilter}
     GROUP BY r.route_type`
    )
      .bind(userId, ...yearParams)
      .all<{ route_type: string; highest_grade: string }>()

    // 最近 5 筆攀爬記錄
    const recentAscents = await c.env.DB.prepare(
      `SELECT
       a.*,
       r.name as route_name,
       r.grade as route_grade,
       c.name as crag_name
     FROM user_route_ascents a
     JOIN routes r ON a.route_id = r.id
     JOIN crags c ON r.crag_id = c.id
     WHERE a.user_id = ?${yearFilter}
     ORDER BY a.ascent_date DESC, a.created_at DESC
     LIMIT 5`
    )
      .bind(userId, ...yearParams)
      .all()

    return c.json({
      success: true,
      data: {
        year: year ? parseInt(year) : null,
        total_ascents: totalStats?.total_ascents || 0,
        unique_routes: totalStats?.unique_routes || 0,
        unique_crags: totalStats?.unique_crags || 0,
        by_type: byType.results.reduce(
          (acc, item) => {
            acc[item.ascent_type] = item.count
            return acc
          },
          {} as Record<string, number>
        ),
        by_grade: byGrade.results.reduce(
          (acc, item) => {
            acc[item.grade] = item.count
            return acc
          },
          {} as Record<string, number>
        ),
        by_month: byMonth.results,
        highest_grades: highestGrades.results.reduce(
          (acc, item) => {
            acc[item.route_type] = item.highest_grade
            return acc
          },
          {} as Record<string, string>
        ),
        recent_ascents: recentAscents.results.map((ascent: Record<string, unknown>) => ({
          ...ascent,
          photos: safeJsonParse<string[]>(ascent.photos as string, []),
        })),
      },
    })
  }
)

// ============================================
// GET /ascents/:id - 取得單筆攀爬記錄
// ============================================
ascentsRoutes.get(
  '/:id',
  describeRoute({
    tags: ['Ascents'],
    summary: '取得單筆攀爬記錄',
    description:
      '依據 ID 取得單筆攀爬記錄的詳細資訊，包含路線、岩場及使用者資料。私人記錄僅擁有者可查看',
    responses: {
      200: { description: '成功取得攀爬記錄' },
      403: { description: '禁止存取，此攀爬記錄為私人' },
      404: { description: '找不到攀爬記錄' },
    },
  }),
  optionalAuthMiddleware,
  async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const id = c.req.param('id')
    const userId = c.get('userId')

    const ascent = await c.env.DB.prepare(
      `SELECT
       a.*,
       r.name as route_name,
       r.grade as route_grade,
       r.crag_id,
       c.name as crag_name,
       u.is_active AS owner_active,
       u.username,
       u.display_name,
       u.avatar_url
     FROM user_route_ascents a
     JOIN routes r ON a.route_id = r.id
     JOIN crags c ON r.crag_id = c.id
     JOIN users u ON a.user_id = u.id
     WHERE a.id = ?`
    )
      .bind(id)
      .first()

    if (!ascent) {
      return c.json({ success: false, error: 'Not Found', message: 'Ascent not found' }, 404)
    }

    // 檢查隱私設定
    const { owner_active, ...record } = ascent
    if (!ascent.is_public && (ascent.user_id !== userId || owner_active !== 1)) {
      return c.json({ success: false, error: 'Forbidden', message: 'This ascent is private' }, 403)
    }

    return c.json({
      success: true,
      data: {
        ...record,
        photos: safeJsonParse<string[]>(ascent.photos as string, []),
        is_public: toBool(ascent.is_public as number),
      },
    })
  }
)

// ============================================
// 新客戶端只送 /with-privacy，遇到尚未支援帳號隱私設定的舊 API 就會停止寫入。
// 保留 / 供既有客戶端使用，兩條路徑共用驗證與隱私規則。
// ============================================
const operationConflict = {
  success: false,
  error: 'AscentOperationConflict',
  message: '這次新增已處理，內容已變更或刪除，請先核對個人紀錄',
}
const operationExpired = {
  success: false,
  error: 'Gone',
  message: '新增請求已過期，請先查看個人紀錄',
}
const operationTtlMs = 24 * 60 * 60 * 1000
const allowedClockSkewMs = 5 * 60 * 1000

// 寫入、重送和清理都以 D1 的毫秒時間為準，避免同一秒內清理後又寫入過期操作。
const operationNowSql = "ROUND(unixepoch('subsec') * 1000)"

export async function cleanupExpiredAscentOperations(db: D1Database) {
  await db
    .prepare(`DELETE FROM ascent_create_operations WHERE expires_at <= ${operationNowSql}`)
    .run()
}

const createAscent = new Hono<{ Bindings: Env }>()
createAscent.post(
  '/',
  describeRoute({
    tags: ['Ascents'],
    summary: '新增攀爬記錄',
    description:
      '為當前使用者新增一筆攀爬記錄，需提供路線 ID、攀爬類型及攀爬日期。同一次送出沿用 operation_id，重送回傳原紀錄。舊版未提供時每次均視為新的操作。',
    responses: {
      201: { description: '成功新增攀爬記錄' },
      400: { description: '請求參數錯誤，缺少必要欄位或路線不存在' },
      401: { description: '未授權，需要登入' },
      403: { description: '帳號已停權或無權存取' },
      409: { description: '原紀錄已刪除、內容不符或照片不可用' },
      410: { description: '操作識別碼已過期' },
    },
  }),
  authMiddleware,
  ownerQuery,
  requireActiveAccount,
  visibilityInput,
  async (c) => {
    const userId = c.get('userId')
    const visibility = c.req.valid('json')
    const body = visibility as Omit<Partial<UserRouteAscent>, 'is_public'> & { is_public?: boolean }

    // 驗證必要欄位
    if (!body.route_id) {
      return c.json({ success: false, error: 'Bad Request', message: 'route_id is required' }, 400)
    }

    if (!body.ascent_type) {
      return c.json(
        { success: false, error: 'Bad Request', message: 'ascent_type is required' },
        400
      )
    }

    if (!isValidAscentType(body.ascent_type)) {
      return c.json(
        {
          success: false,
          error: 'Bad Request',
          message: `Invalid ascent_type. Must be one of: ${VALID_ASCENT_TYPES.join(', ')}`,
        },
        400
      )
    }

    if (!body.ascent_date) {
      return c.json(
        { success: false, error: 'Bad Request', message: 'ascent_date is required' },
        400
      )
    }

    const operationId = visibility.operation_id
    let expiresAt = 0
    if (operationId !== undefined) {
      const issuedAt = operationIssuedAt(operationId)
      const now = Date.now()
      if (issuedAt == null || issuedAt > now + allowedClockSkewMs) {
        return c.json(
          { success: false, error: 'InvalidOperation', message: '請確認裝置時間及操作識別碼' },
          400
        )
      }
      expiresAt = issuedAt + operationTtlMs
      if (now >= expiresAt) return c.json(operationExpired, 410)
    }

    // 驗證路線存在
    const route = await c.env.DB.prepare('SELECT id FROM routes WHERE id = ?')
      .bind(body.route_id)
      .first()

    if (!route) {
      return c.json({ success: false, error: 'Bad Request', message: 'Route not found' }, 400)
    }

    const id = generateId()

    const explicit =
      visibility.is_public === false
        ? 0
        : visibility.is_public && visibility.visibility_confirmed
          ? 1
          : null
    // 以實際儲存的欄位比對重送。操作表不另外保存使用者的內容。
    const values = [
      body.route_id,
      body.ascent_type,
      body.ascent_date,
      body.attempts_count || 1,
      body.rating || null,
      body.perceived_grade || null,
      body.notes || null,
      body.photos ? JSON.stringify(body.photos) : null,
      body.youtube_url || null,
      body.instagram_url || null,
    ] as const
    const guard = operationId
      ? `AND ? > ${operationNowSql} AND NOT EXISTS (SELECT 1 FROM ascent_create_operations WHERE user_id=? AND operation_id=?)`
      : ''
    const insert = c.env.DB.prepare(
      `INSERT INTO user_route_ascents (
       id, user_id, route_id, ascent_type, ascent_date,
       attempts_count, rating, perceived_grade, notes,
       photos, youtube_url, instagram_url, is_public
     ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?,${ASCENT_DEFAULT_SQL})
       WHERE ${activeAccount} ${guard} RETURNING id`
    ).bind(
      id,
      userId,
      ...values,
      explicit,
      userId,
      userId,
      ...(operationId ? [expiresAt, userId, operationId] : [])
    )
    const statements = [insert, refreshPublicStats(c.env.DB, body.route_id)]
    if (operationId) {
      // 與新增同批提交。重送沒有寫入新 id，不能登記第二筆操作。
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO ascent_create_operations(ascent_id,user_id,operation_id,expires_at)
         SELECT id,user_id,?,? FROM user_route_ascents WHERE id=? AND user_id=?`
        ).bind(operationId, expiresAt, id, userId)
      )
    }
    const write = await saveAscent(c.env.DB, statements)
    if (!write) return c.json(photoConflict, 409)
    const created = write.results.length > 0
    let savedId = id
    if (!created) {
      if (!operationId) return c.json(forbidden, 403)
      // 不重新計算帳號預設，也不覆蓋後續編輯。已刪除的紀錄不能復活。
      const prior = await c.env.DB.prepare(
        `SELECT ? <= ${operationNowSql} AS expired, (
           SELECT a.id FROM ascent_create_operations o
           JOIN user_route_ascents a ON a.id=o.ascent_id AND a.user_id=o.user_id
           WHERE o.user_id=? AND o.operation_id=? AND o.expires_at > ${operationNowSql}
             AND a.route_id=? AND a.ascent_type=? AND a.ascent_date=? AND a.attempts_count=?
             AND a.rating IS ? AND a.perceived_grade IS ? AND a.notes IS ? AND a.photos IS ?
             AND a.youtube_url IS ? AND a.instagram_url IS ? AND (? IS NULL OR a.is_public=?)
             AND ${activeAccount}
         ) AS id`
      )
        .bind(expiresAt, userId, operationId, ...values, explicit, explicit, userId)
        .first<{ expired: number; id: string | null }>()
      if (prior?.expired) return c.json(operationExpired, 410)
      if (!prior?.id) return c.json(operationConflict, 409)
      savedId = prior.id
    }

    // 取得完整記錄
    const ascent = await c.env.DB.prepare(
      `SELECT a.*, r.name as route_name, r.grade as route_grade, c.name as crag_name
     FROM user_route_ascents a
     JOIN routes r ON a.route_id = r.id
     JOIN crags c ON r.crag_id = c.id
     WHERE a.id = ? AND a.user_id = ? AND ${activeAccount}`
    )
      .bind(savedId, userId, userId)
      .first()
    if (!ascent) return c.json(forbidden, 403)

    // 只讓首次寫入觸發推薦與目標進度。推薦異常不能掩蓋已儲存的結果。
    if (created) {
      c.executionCtx.waitUntil(
        (async () => {
          const service = new RecommendationService(c.env)
          if (await service.checkDailySystemLimit(userId)) await service.generate(userId, 'ascent')
        })().catch(() => console.error('[ascents] recommendation failed'))
      )
      // 非同步更新目標進度（不阻塞回應）
      c.executionCtx.waitUntil(
        new GoalService(c.env.DB)
          .checkAndUpdateAfterAscent(userId, {
            route_name: (ascent?.route_name as string) ?? '',
            grade: (ascent?.route_grade as string) ?? '',
            route_type: body.ascent_type,
            crag_name: (ascent?.crag_name as string) ?? null,
          })
          .catch((err) => console.error('[goals] auto-update failed', err))
      )
    }

    return c.json(
      {
        success: true,
        data: {
          ...ascent,
          photos: safeJsonParse<string[]>(ascent?.photos as string, []),
          is_public: toBool(ascent?.is_public as number),
        },
      },
      201
    )
  }
)

ascentsRoutes.route('/', createAscent)
ascentsRoutes.route('/with-privacy', createAscent)

// ============================================
// PUT /ascents/:id - 更新攀爬記錄
// ============================================
ascentsRoutes.put(
  '/:id',
  describeRoute({
    tags: ['Ascents'],
    summary: '更新攀爬記錄',
    description:
      '更新指定 ID 的攀爬記錄，僅記錄擁有者可進行更新。可更新攀爬類型、日期、嘗試次數、評分、感知難度、筆記、照片、影片連結及公開狀態',
    responses: {
      200: { description: '成功更新攀爬記錄' },
      400: { description: '請求參數錯誤，沒有要更新的欄位' },
      401: { description: '未授權，需要登入' },
      403: { description: '禁止存取，只能編輯自己的攀爬記錄' },
      404: { description: '找不到攀爬記錄' },
    },
  }),
  authMiddleware,
  ownerQuery,
  requireActiveAccount,
  visibilityInput,
  async (c) => {
    const id = c.req.param('id')
    const userId = c.get('userId')
    const visibility = c.req.valid('json')
    const body = visibility as Omit<Partial<UserRouteAscent>, 'is_public'> & { is_public?: boolean }

    // 確認記錄存在且屬於當前使用者
    const existing = await c.env.DB.prepare(
      'SELECT id, user_id, route_id, is_public FROM user_route_ascents WHERE id = ?'
    )
      .bind(id)
      .first<{ id: string; user_id: string; route_id: string; is_public: number }>()

    if (!existing) {
      return c.json({ success: false, error: 'Not Found', message: 'Ascent not found' }, 404)
    }

    if (existing.user_id !== userId) {
      return c.json(
        { success: false, error: 'Forbidden', message: 'You can only edit your own ascents' },
        403
      )
    }

    const updates: string[] = []
    const values: (string | number | null)[] = []

    const fields = [
      'ascent_type',
      'ascent_date',
      'attempts_count',
      'rating',
      'perceived_grade',
      'notes',
      'youtube_url',
      'instagram_url',
    ]

    for (const field of fields) {
      if (body[field as keyof UserRouteAscent] !== undefined) {
        updates.push(`${field} = ?`)
        values.push(body[field as keyof UserRouteAscent] as string | number | null)
      }
    }

    if (body.photos !== undefined) {
      updates.push('photos = ?')
      values.push(JSON.stringify(body.photos))
    }

    if (body.is_public !== undefined) {
      if (body.is_public && !existing.is_public && !visibility.visibility_confirmed) {
        return c.json(
          { success: false, error: 'Bad Request', message: '請確認是否公開此紀錄' },
          400
        )
      }
      // 舊客戶端編輯公開紀錄時可能連同原值送出，不得覆寫剛由其他分頁改為私密的設定。
      if (!body.is_public || visibility.visibility_confirmed) {
        updates.push('is_public = ?')
        values.push(body.is_public ? 1 : 0)
      }
    }

    if (updates.length === 0) {
      return c.json({ success: false, error: 'Bad Request', message: 'No fields to update' }, 400)
    }

    updates.push("updated_at = datetime('now')")
    values.push(id, userId, existing.route_id, userId)

    const write = await saveAscent(c.env.DB, [
      c.env.DB.prepare(
        `UPDATE user_route_ascents SET ${updates.join(', ')} WHERE id = ? AND user_id = ? AND route_id = ? AND ${activeAccount} RETURNING id`
      ).bind(...values),
      refreshPublicStats(c.env.DB, existing.route_id),
    ])
    if (!write) return c.json(photoConflict, 409)
    if (!write.results.length) return c.json(forbidden, 403)
    if (body.photos !== undefined && c.env.ASCENT_PHOTOS)
      c.executionCtx.waitUntil(cleanupAscentPhotos(c.env, id))

    const ascent = await c.env.DB.prepare(
      `SELECT a.*, r.name as route_name, r.grade as route_grade, c.name as crag_name
     FROM user_route_ascents a
     JOIN routes r ON a.route_id = r.id
     JOIN crags c ON r.crag_id = c.id
     WHERE a.id = ? AND a.user_id = ? AND ${activeAccount}`
    )
      .bind(id, userId, userId)
      .first()
    if (!ascent) return c.json(forbidden, 403)

    return c.json({
      success: true,
      data: {
        ...ascent,
        photos: safeJsonParse<string[]>(ascent?.photos as string, []),
        is_public: toBool(ascent?.is_public as number),
      },
    })
  }
)

// ============================================
// DELETE /ascents/:id - 刪除攀爬記錄
// ============================================
ascentsRoutes.delete(
  '/:id',
  describeRoute({
    tags: ['Ascents'],
    summary: '刪除攀爬記錄',
    description: '刪除指定 ID 的攀爬記錄，僅記錄擁有者可進行刪除。刪除後會自動更新路線的攀爬統計',
    responses: {
      200: { description: '成功刪除攀爬記錄' },
      401: { description: '未授權，需要登入' },
      403: { description: '禁止存取，只能刪除自己的攀爬記錄' },
      404: { description: '找不到攀爬記錄' },
    },
  }),
  authMiddleware,
  ownerQuery,
  requireActiveAccount,
  async (c) => {
    const id = c.req.param('id')
    const userId = c.get('userId')

    const existing = await c.env.DB.prepare(
      'SELECT id, user_id, route_id FROM user_route_ascents WHERE id = ?'
    )
      .bind(id)
      .first<{
        id: string
        user_id: string
        route_id: string
      }>()

    if (!existing) {
      return c.json({ success: false, error: 'Not Found', message: 'Ascent not found' }, 404)
    }

    if (existing.user_id !== userId) {
      return c.json(
        { success: false, error: 'Forbidden', message: 'You can only delete your own ascents' },
        403
      )
    }

    const [write] = await c.env.DB.batch([
      c.env.DB.prepare(
        `DELETE FROM user_route_ascents WHERE id = ? AND user_id = ? AND route_id = ? AND ${activeAccount} RETURNING id`
      ).bind(id, userId, existing.route_id, userId),
      refreshPublicStats(c.env.DB, existing.route_id),
    ])
    if (!write.results.length) return c.json(forbidden, 403)

    if (c.env.ASCENT_PHOTOS) c.executionCtx.waitUntil(cleanupAscentPhotos(c.env, id))
    return c.json({ success: true, message: 'Ascent deleted successfully' })
  }
)

// ============================================
// GET /routes/:routeId/ascents - 取得路線的公開攀爬記錄
// ============================================
ascentsRoutes.get(
  '/route/:routeId',
  describeRoute({
    tags: ['Ascents'],
    summary: '取得路線的公開攀爬記錄',
    description: '取得指定路線的所有公開攀爬記錄，包含攀爬者資訊，支援分頁',
    responses: {
      200: { description: '成功取得路線的攀爬記錄列表' },
    },
  }),
  optionalAuthMiddleware,
  async (c) => {
    const routeId = c.req.param('routeId')
    const { page, limit, offset } = parsePagination(c.req.query('page'), c.req.query('limit'))

    const countResult = await c.env.DB.prepare(
      'SELECT COUNT(*) as count FROM user_route_ascents WHERE route_id = ? AND is_public = 1'
    )
      .bind(routeId)
      .first<{ count: number }>()
    const total = countResult?.count || 0

    const ascents = await c.env.DB.prepare(
      `SELECT
       a.*,
       u.username,
       u.display_name,
       u.avatar_url
     FROM user_route_ascents a
     JOIN users u ON a.user_id = u.id
     WHERE a.route_id = ? AND a.is_public = 1
     ORDER BY a.ascent_date DESC, a.created_at DESC
     LIMIT ? OFFSET ?`
    )
      .bind(routeId, limit, offset)
      .all()

    return c.json({
      success: true,
      data: ascents.results.map((ascent: Record<string, unknown>) => ({
        ...ascent,
        photos: safeJsonParse<string[]>(ascent.photos as string, []),
        is_public: toBool(ascent.is_public as number),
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

// ============================================
// GET /routes/:routeId/ascents/summary - 取得路線攀爬摘要
// ============================================
ascentsRoutes.get(
  '/route/:routeId/summary',
  describeRoute({
    tags: ['Ascents'],
    summary: '取得路線攀爬摘要',
    description:
      '取得指定路線的攀爬統計摘要，包含總攀爬次數、唯一攀爬者數、平均評分及按攀爬類型統計',
    responses: {
      200: { description: '成功取得路線攀爬摘要' },
    },
  }),
  async (c) => {
    const routeId = c.req.param('routeId')

    const summary = await c.env.DB.prepare(
      `SELECT
       COUNT(*) as total_ascents,
       COUNT(DISTINCT user_id) as unique_climbers,
       AVG(rating) as avg_rating,
       COUNT(CASE WHEN rating IS NOT NULL THEN 1 END) as rating_count
     FROM user_route_ascents
     WHERE route_id = ? AND is_public = 1`
    )
      .bind(routeId)
      .first()

    const byType = await c.env.DB.prepare(
      `SELECT ascent_type, COUNT(*) as count
     FROM user_route_ascents
     WHERE route_id = ? AND is_public = 1
     GROUP BY ascent_type`
    )
      .bind(routeId)
      .all<{ ascent_type: string; count: number }>()

    return c.json({
      success: true,
      data: {
        total_ascents: summary?.total_ascents || 0,
        unique_climbers: summary?.unique_climbers || 0,
        avg_rating: summary?.avg_rating || null,
        rating_count: summary?.rating_count || 0,
        by_type: byType.results.reduce(
          (acc, item) => {
            acc[item.ascent_type] = item.count
            return acc
          },
          {} as Record<string, number>
        ),
      },
    })
  }
)
