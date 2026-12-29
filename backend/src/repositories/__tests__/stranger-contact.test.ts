import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { CURRENT_CONTACT_SQL, STRANGER_CONTACT_SQL, STRANGER_LISTING_SQL } from '../climber-privacy'

const wrangler = createRequire(import.meta.resolve('wrangler'))
const { Miniflare } = wrangler('miniflare') as typeof import('miniflare')
const mf = new Miniflare({
  modules: true,
  compatibilityDate: '2024-12-01',
  script: 'export default {fetch(){return new Response(null)}}',
  d1Databases: ['DB'],
})
let db: Awaited<ReturnType<typeof mf.getD1Database>>

// M7、M10 尚無正式收件匣。僅在本機 D1 模擬模組持有的資料與通知佇列。
beforeAll(async () => {
  db = await mf.getD1Database('DB')
  const schema = readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8')
  for (const table of ['"users"', 'climber_privacy_settings', 'follows']) {
    const ddl = schema.match(new RegExp('CREATE TABLE IF NOT EXISTS ' + table + ' [^;]+;'))?.[0]
    if (!ddl) throw Error(table)
    await db.prepare(ddl).run()
  }
  await db
    .prepare(
      'CREATE TABLE inbox(sender_id TEXT,recipient_id TEXT,sender_revision INTEGER,recipient_revision INTEGER,accepted INTEGER DEFAULT 0)'
    )
    .run()
  await db.prepare('CREATE TABLE queued(recipient_id TEXT)').run()
  await db
    .prepare(
      "INSERT INTO users(id,username,email) VALUES ('a','a','a@example.test'),('b','b','b@example.test'),('c','c','c@example.test')"
    )
    .run()
  await db
    .prepare("INSERT INTO follows(id,follower_id,following_id) VALUES('ab','a','b'),('ba','b','a')")
    .run()
})
afterAll(() => mf.dispose())
beforeEach(async () => {
  await db.batch(
    [
      'DELETE FROM inbox',
      'DELETE FROM queued',
      'DELETE FROM climber_privacy_settings',
      'UPDATE users SET is_active=1',
      "INSERT INTO climber_privacy_settings(id,user_id,age_band) VALUES ('pa','a','adult'),('pb','b','adult')",
    ].map((sql) => db.prepare(sql))
  )
})

const send = (sender = 'a', recipient = 'b') =>
  db
    .prepare(`INSERT INTO inbox(sender_id,recipient_id,sender_revision,recipient_revision)
 ${STRANGER_CONTACT_SQL} RETURNING sender_id`)
    .bind(sender, recipient)
const list = async (viewer: string) =>
  (
    await db
      .prepare(
        `SELECT post.user_id FROM (SELECT id AS user_id FROM users) post WHERE ${STRANGER_LISTING_SQL}`
      )
      .bind(viewer)
      .all()
  ).results
const read = (recipient = 'b') =>
  db
    .prepare(`SELECT sender_id FROM inbox WHERE ${CURRENT_CONTACT_SQL}`)
    .bind('a', recipient)
    .first()
const accept = (recipient = 'b') =>
  db
    .prepare(
      `UPDATE inbox SET accepted=1 WHERE accepted=0 AND ${CURRENT_CONTACT_SQL} RETURNING recipient_id`
    )
    .bind('a', recipient)
    .first()
const queue = () =>
  db
    .prepare(
      `INSERT INTO queued SELECT recipient_id FROM inbox WHERE ${CURRENT_CONTACT_SQL} RETURNING recipient_id`
    )
    .bind('a', 'b')
    .first()
it('兩個有效成年帳號可見，第三人不能代收或代為接受，接受只生效一次', async () => {
  expect(await list('a')).toEqual([{ user_id: 'b' }])
  expect(await send().first()).toEqual({ sender_id: 'a' })
  await db
    .prepare("INSERT INTO climber_privacy_settings(id,user_id,age_band) VALUES('pc','c','adult')")
    .run()
  expect(await read('c')).toBeNull()
  expect(await accept('c')).toBeNull()
  expect(await read()).toEqual({ sender_id: 'a' })
  expect(await queue()).toEqual({ recipient_id: 'b' })
  expect(await accept()).toEqual({ recipient_id: 'b' })
  expect(await accept()).toBeNull()
})
it.each([
  ['a', 'a'],
  ['a', 'c'],
  ['c', 'b'],
  ['a', 'missing'],
  ['missing', 'b'],
])('排除本人、缺少年齡或不存在的帳號 %s → %s', async (a, b) => {
  expect(await send(a, b).first()).toBeNull()
  expect(await list(a)).not.toContainEqual({ user_id: b })
})
for (const who of ['a', 'b']) {
  it.each(['under_18', 'unknown', 'inactive'])(
    '互追不算授權，' + who + ' 改為 %s 後擋下已準備的寫入及舊邀請',
    async (state) => {
      expect(await send().first()).toBeTruthy()
      const prepared = send()
      if (state === 'inactive')
        await db.prepare('UPDATE users SET is_active=0 WHERE id=?').bind(who).run()
      else
        await db
          .prepare(
            'UPDATE climber_privacy_settings SET age_band=?,revision=revision+1 WHERE user_id=?'
          )
          .bind(state, who)
          .run()
      expect(await prepared.first()).toBeNull()
      expect(await list('a')).toEqual([])
      expect(await list('b')).toEqual([])
      expect(await read()).toBeNull()
      expect(await queue()).toBeNull()
      expect(await accept()).toBeNull()
      expect(await db.prepare('SELECT COUNT(*) n FROM inbox WHERE accepted=0').first('n')).toBe(1)
      expect(await db.prepare('SELECT COUNT(*) n FROM queued').first('n')).toBe(0)
      if (state !== 'inactive') {
        await db
          .prepare(
            "UPDATE climber_privacy_settings SET age_band='adult',revision=revision+1 WHERE user_id=?"
          )
          .bind(who)
          .run()
        expect(await read()).toBeNull()
        expect(await accept()).toBeNull()
        expect(await queue()).toBeNull()
        expect(await send().first()).toBeTruthy()
      }
    }
  )
}
