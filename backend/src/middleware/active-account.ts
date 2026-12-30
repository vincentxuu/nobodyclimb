import type { MiddlewareHandler } from 'hono'
import type { Env } from '../types'

// 管理員豁免需要 JWT 與資料庫同時授權，舊的一般權杖不會自動升權。
export async function canAccessAccount(
  db: D1Database,
  userId: string,
  admin: boolean
): Promise<boolean> {
  const active = await db
    .prepare(
      'SELECT 1 FROM users WHERE id = ? AND is_active = 1' + (admin ? " AND role = 'admin'" : '')
    )
    .bind(userId)
    .first()
  return Boolean(active)
}

// JWT 到期前可能已停權、刪除或降權。先查現況再讀寫私人資料、扣額度或呼叫服務。
export const requireActiveAccount: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  c.header('Cache-Control', 'private, no-store')
  if (!(await canAccessAccount(c.env.DB, c.get('userId'), c.get('user')?.role === 'admin')))
    return c.json({ success: false, error: 'Forbidden', message: '帳號或權限已失效' }, 403)
  await next()
}
