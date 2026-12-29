import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { NotificationRepository } from '../../repositories/notification-repository'
import type { Env } from '../../types'
import { bucketListRoutes } from '../bucket-list'
import { localD1 } from './local-d1'

const secret = crypto.randomUUID()
let db: DatabaseSync
beforeEach(() => {
  db = new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'))
  db.exec(`
 INSERT INTO users(id,username,email) VALUES('alice','alice','a@example.test'),('bob','bob','b@example.test');
 INSERT INTO climber_privacy_settings(id,user_id,age_band) VALUES ('p','alice','under_18'),('q','bob','adult');
 INSERT INTO biographies(id,user_id,name,slug,visibility) VALUES ('a','alice','Alice','alice','public'),('b','bob','Bob','bob','public');
 INSERT INTO bucket_list_items(id,biography_id,title,is_public) VALUES ('goal','a','合成目標',1);
 INSERT INTO bucket_list_comments(id,bucket_list_item_id,user_id,content) VALUES('c','goal','alice','合成留言');
 INSERT INTO bucket_list_references(id,source_item_id,target_biography_id) VALUES('r','goal','b');
 `)
})
afterEach(() => db.close())
async function call(path: string, user = '', method = 'GET', body?: unknown) {
  const token = await new SignJWT({ sub: user })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('test')
    .sign(new TextEncoder().encode(secret))
  const r = await bucketListRoutes.request(
    path,
    {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: user ? 'Bearer ' + token : '' },
      body: JSON.stringify(body),
    },
    { DB: localD1(db), JWT_SECRET: secret, JWT_ISSUER: 'test' } as Env
  )
  return { status: r.status, text: await r.text(), cache: r.headers.get('cache-control') }
}
it.each([
  ['/a', '合成目標'],
  ['/item/goal', '合成目標'],
  ['/goal/comments', '合成留言'],
  ['/goal/references', 'Bob'],
])('人物誌轉私密後遮蔽 %s', async (path, marker) => {
  if (path === '/goal/references') {
    db.exec('DELETE FROM bucket_list_references')
    expect((await call('/goal/reference', 'bob', 'POST')).status).toBe(201)
  }
  expect((await call(path)).text).toContain(marker)
  db.exec("UPDATE biographies SET visibility='private' WHERE id='a'")
  for (const user of ['', 'bob']) {
    const hidden = await call(path, user)
    expect(hidden.text).not.toContain(marker)
    expect(hidden.status).toBe(path === '/item/goal' ? 404 : 200)
    expect(hidden.cache).toContain('no-store')
  }
  expect((await call(path, 'alice')).text).toContain(marker)
})
it.each(['like', 'comments', 'reference'])('私密人物誌拒絕外人 %s 且沒有副作用', async (action) => {
  db.exec(
    "DELETE FROM bucket_list_references;UPDATE biographies SET visibility='private' WHERE id='a'"
  )
  const response = await call('/goal/' + action, 'bob', 'POST', { content: '測試' })
  expect(response.status).toBe(404)
  expect(db.prepare('SELECT COUNT(*) n FROM bucket_list_likes').get()?.n).toBe(0)
  expect(db.prepare('SELECT COUNT(*) n FROM bucket_list_comments').get()?.n).toBe(1)
  expect(db.prepare('SELECT COUNT(*) n FROM bucket_list_references').get()?.n).toBe(0)
  expect(db.prepare('SELECT COUNT(*) n FROM bucket_list_items').get()?.n).toBe(1)
})
const own = '/a?expected_user_id=alice'
const publish = { is_public: true, visibility_confirmed: true, expected_user_id: 'alice' }
it.each([
  {},
  { is_public: true },
  { is_public: true, expected_user_id: 'alice' },
  { is_public: false },
])('建立時未明確公開的項目僅本人可看 %j', async (settings) => {
  const added = await call('/', 'alice', 'POST', { title: '本人草稿', ...settings })
  expect(added.status).toBe(201)
  const item = JSON.parse(added.text).data
  expect(item.is_public).toBe(0)
  expect((await call(own, 'alice')).text).toContain('本人草稿')
  for (const user of ['', 'bob', 'alice'])
    expect((await call('/a', user)).text).not.toContain('本人草稿')
  for (const user of ['', 'bob']) {
    expect((await call(own, user)).status).toBe(403)
    expect((await call('/item/' + item.id, user)).status).toBe(404)
  }
  expect((await call('/a?expected_user_id=bob', 'bob')).text).not.toContain('本人草稿')
  expect((await call('/item/' + item.id, 'alice')).status).toBe(200)
})
it('只有明確公開才可見，編輯不會改變原設定，收回後立即生效', async () => {
  const result = await call('/', 'alice', 'POST', { ...publish, title: '新增項目' })
  expect(result.status).toBe(201)
  const id = JSON.parse(result.text).data.id
  expect((await call('/a?category=other&status=active', 'bob')).text).toContain('新增項目')
  for (const [change, visible] of [
    [{ title: '更新' }, 1],
    [{ is_public: false }, 0],
    [{ is_public: true }, 0],
    [publish, 1],
    [{ is_public: false }, 0],
  ] as const) {
    const r = await call('/' + id, 'alice', 'PUT', change)
    expect(r.status).toBe(200)
    expect(JSON.parse(r.text).data.is_public).toBe(visible)
    expect((await call('/item/' + id, 'bob')).status).toBe(visible ? 200 : 404)
  }
})
it('拒絕錯誤資料、帳號切換和停權後的私人讀寫', async () => {
  for (const [data, status] of [
    [{ expected_user_id: 'bob' }, 403],
    [{ is_public: 'false' }, 400],
    [{ visibility_confirmed: true }, 403],
    [{ visibility_confirmed: 'true' }, 400],
  ] as const) {
    expect((await call('/', 'alice', 'POST', { title: '不應儲存', ...data })).status).toBe(status)
    expect((await call('/goal', 'alice', 'PUT', { title: '不應儲存', ...data })).status).toBe(
      status
    )
  }
  db.exec("UPDATE users SET is_active=0 WHERE id='alice'")
  expect((await call(own, 'alice')).text).not.toContain('合成目標')
  expect((await call('/item/goal', 'alice')).status).toBe(404)
  expect((await call('/', 'alice', 'POST', { title: '不應儲存' })).status).toBe(404)
  expect((await call('/goal', 'alice', 'PUT', { title: '不應儲存' })).status).toBe(404)
  expect(
    db.prepare("SELECT COUNT(*) n FROM bucket_list_items WHERE title='不應儲存'").get()?.n
  ).toBe(0)
})
it('公開時保留合法互動，隱藏後不再顯示留言與引用', async () => {
  expect((await call('/goal/like', 'bob', 'POST')).status).toBe(200)
  expect((await call('/goal/comments', 'bob', 'POST', { content: '測試留言' })).status).toBe(201)
  expect((await call('/goal/comments')).text).toContain('測試留言')
  db.exec('UPDATE bucket_list_items SET is_public=0')
  expect((await call('/goal/comments')).text).not.toContain('測試留言')
  expect((await call('/goal/references', 'bob')).text).not.toContain('Bob')
  expect((await call('/goal/comments', 'alice')).text).toContain('測試留言')
})
it.each(['under_18', 'unknown', 'adult'])('引用副本與通知遵守引用者年齡設定 %s', async (band) => {
  db.exec('DELETE FROM bucket_list_references')
  db.prepare("UPDATE climber_privacy_settings SET age_band=? WHERE user_id='bob'").run(band)
  const r = await call('/goal/reference', 'bob', 'POST')
  expect(r.status).toBe(201)
  expect(JSON.parse(r.text).data.is_public).toBe(Number(band === 'adult'))
  expect((await call('/goal/references')).text.includes('Bob')).toBe(band === 'adult')
  expect((await call('/b?expected_user_id=bob', 'bob')).text).toContain('合成目標')
  expect((await call('/goal/reference', 'bob', 'POST')).status).toBe(409)
  expect(
    db.prepare("SELECT COUNT(*) n FROM bucket_list_items WHERE biography_id='b'").get()?.n
  ).toBe(1)
  expect(db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id='alice'").get()?.n).toBe(
    Number(band === 'adult')
  )
})
it('停權後探索列表不再推薦，引用也不成立', async () => {
  expect((await call('/explore/trending')).text).toContain('合成目標')
  db.exec("DELETE FROM bucket_list_references;UPDATE users SET is_active=0 WHERE id='bob'")
  expect((await call('/goal/reference', 'bob', 'POST')).status).toBe(404)
  db.exec("UPDATE users SET is_active=0 WHERE id='alice'")
  expect((await call('/explore/trending')).text).not.toContain('合成目標')
})

it.each(['unknown', 'under_18'])('私密副本不因 %s 改填成年或同名公開項目而曝光', async (band) => {
  db.exec('DELETE FROM bucket_list_references')
  db.prepare("UPDATE climber_privacy_settings SET age_band=? WHERE user_id='bob'").run(band)
  expect((await call('/goal/reference', 'bob', 'POST')).status).toBe(201)
  db.exec(`UPDATE climber_privacy_settings SET age_band='adult' WHERE user_id='bob';
 INSERT INTO bucket_list_items(id,biography_id,title,is_public) VALUES ('decoy','b','合成目標',1)`)
  expect(JSON.parse((await call('/goal/references', 'alice')).text).data).toEqual([])
})

it('無法確認副本權限的歷史引用不公開身分', async () => {
  expect(JSON.parse((await call('/goal/references')).text).data).toEqual([])
})

it.each([
  "UPDATE bucket_list_items SET is_public=0 WHERE biography_id='b'",
  "DELETE FROM bucket_list_items WHERE biography_id='b'",
  "UPDATE biographies SET visibility='private' WHERE id='b'",
  "UPDATE climber_privacy_settings SET age_band='under_18' WHERE user_id='bob'",
  "UPDATE users SET is_active=0 WHERE id='bob'",
  'DELETE FROM bucket_list_references',
])('撤回後同步隱藏引用及通知 %s', async (sql) => {
  db.exec('DELETE FROM bucket_list_references')
  const res = await call('/goal/reference', 'bob', 'POST')
  expect(res.status).toBe(201)
  const repo = new NotificationRepository(localD1(db))
  const list = () => repo.findByUserId('alice', { page: 1, limit: 10 })
  expect(await list()).toHaveLength(1)
  expect(await repo.countByUserId('alice', true)).toBe(1)
  expect((await call('/goal/references')).text).toContain('Bob')
  db.exec(sql)
  expect(await list()).toEqual([])
  expect(await repo.countByUserId('alice', true)).toBe(0)
  expect(await repo.countByUserId('alice')).toBe(0)
  expect(JSON.parse((await call('/goal/references')).text).data).toEqual([])
})
