import { createRequire } from 'node:module'
import { SignJWT } from 'jose'
import { expect, it } from 'vitest'
import type { Env } from '../../types'
import { usersRoutes } from '../users'

// 使用 Wrangler 所附的本機 D1，涵蓋 SQLite changes() 測試替身沒計入的 trigger 寫入。
const wrangler = createRequire(import.meta.resolve('wrangler'))
const { Miniflare } = wrangler('miniflare') as typeof import('miniflare')

it('D1 連帶撤銷多筆分享時仍能正確回報停用成功', async () => {
  const mf = new Miniflare({
    modules: true,
    compatibilityDate: '2024-12-01',
    script: 'export default {fetch(){return new Response(null)}}',
    d1Databases: ['DB'],
  })
  try {
    const db = await mf.getD1Database('DB')
    for (const statement of [
      'CREATE TABLE users(id TEXT PRIMARY KEY,role TEXT,is_active INTEGER,last_active_at TEXT,updated_at TEXT)',
      "INSERT INTO users VALUES('admin','admin',1,NULL,NULL),('alice','user',1,NULL,NULL)",
      'CREATE TABLE goal_drafts(user_id TEXT,status TEXT,discarded_at TEXT,undo_token_hash TEXT,snapshot TEXT)',
      "INSERT INTO goal_drafts(user_id,status) VALUES('alice','pending')",
      'CREATE TABLE shares(owner TEXT,revoked INTEGER DEFAULT 0)',
      "INSERT INTO shares(owner) VALUES('alice'),('alice')",
      'CREATE TRIGGER revoke AFTER UPDATE OF is_active ON users WHEN NEW.is_active=0 BEGIN UPDATE shares SET revoked=1 WHERE owner=NEW.id; END;',
    ])
      await db.prepare(statement).run()
    const key = crypto.randomUUID()
    const token = await new SignJWT({ sub: 'admin', role: 'admin' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('local')
      .sign(new TextEncoder().encode(key))
    const res = await usersRoutes.request(
      '/admin/alice/status',
      {
        method: 'PUT',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: false }),
      },
      { DB: db, JWT_SECRET: key, JWT_ISSUER: 'local' } as unknown as Env
    )
    expect(
      await db.prepare("SELECT is_active FROM users WHERE id='alice'").first('is_active')
    ).toBe(0)
    expect(await db.prepare('SELECT SUM(revoked) AS n FROM shares').first('n')).toBe(2)
    expect(await db.prepare('SELECT status FROM goal_drafts').first('status')).toBe('discarded')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, data: { id: 'alice', is_active: 0 } })
  } finally {
    await mf.dispose()
  }
})
