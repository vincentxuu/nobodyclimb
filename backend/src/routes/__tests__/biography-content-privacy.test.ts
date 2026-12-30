import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { BiographyContentRepository } from '../../repositories/biography-content-repository'
import type { Bindings } from '../../types'
import { biographyContentRoutes } from '../biography-content'
import { localD1 } from './local-d1'

const secret = crypto.randomUUID()
let sql: DatabaseSync
beforeEach(() => {
  sql = new DatabaseSync(':memory:')
  sql.exec(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'))
  sql.exec(`
 INSERT INTO users(id,username,email) VALUES('alice','alice','alice@example.test'),('bob','bob','bob@example.test');
 INSERT INTO biographies(id,user_id,name,slug) VALUES ('bio','alice','Alice','alice');
 INSERT INTO core_story_questions(id,title) VALUES('climbing_origin','起源');
 INSERT INTO biography_core_stories(id,biography_id,question_id,content) VALUES ('core','bio','climbing_origin','故事標記');
 INSERT INTO biography_one_liners(id,biography_id,question_id,answer) VALUES ('one','bio','one','故事標記');
 INSERT INTO biography_stories(id,biography_id,question_id,content) VALUES ('story','bio','story','故事標記');
 INSERT INTO choice_answers(id,biography_id,question_id,custom_text) VALUES ('ans','bio','question','故事標記');
 `)
})
afterEach(() => sql.close())
async function call(path: string, user = '', method = 'GET') {
  const token = await new SignJWT({ sub: user })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('test')
    .sign(new TextEncoder().encode(secret))
  const resp = await biographyContentRoutes.request(
    path,
    { method, headers: { Authorization: user ? 'Bearer ' + token : '' } },
    { DB: localD1(sql), JWT_SECRET: secret, JWT_ISSUER: 'test' } as Bindings
  )
  return { status: resp.status, text: await resp.text(), cache: resp.headers.get('cache-control') }
}
const rows = [
  ['core-stories', 'core'],
  ['one-liners', 'one'],
  ['stories', 'story'],
]
const publish = () => sql.exec("UPDATE biographies SET visibility='public'")
it.each([
  ...rows.map(([type]) => type),
  'choice-answers',
])('%s 私密時僅本人能讀，公開後匿名可讀，再轉私密後停止回傳', async (type) => {
  const path = '/biographies/bio/' + type
  expect((await call(path, 'alice')).text).toContain('故事標記')
  for (const user of ['bob', '']) expect((await call(path, user)).text).not.toContain('故事標記')
  publish()
  const result = await call(path)
  expect(result.text).toContain('故事標記')
  expect(result.cache).toContain('no-store')
  sql.exec("UPDATE biographies SET visibility='private'")
  expect((await call(path)).text).not.toContain('故事標記')
})
it.each(rows)('%s 詳情和熱門內容依人物誌權限篩選', async (type, id) => {
  const path = '/' + type + '/' + id + '/detail'
  expect((await call(path, 'alice')).text).toContain('故事標記')
  for (const user of ['bob', '']) expect((await call(path, user)).status).toBe(404)
  expect((await call('/popular/' + type)).text).not.toContain('故事標記')
  publish()
  expect((await call(path)).text).toContain('故事標記')
  expect((await call('/popular/' + type)).text).toContain('故事標記')
})
it.each(rows)('%s 私密時不可讀取互動或新增按讚', async (type, id) => {
  const path = '/' + type + '/' + id + '/'
  for (const suffix of ['comments', 'likers', 'reactors?reaction_type=me_too', 'reactions']) {
    for (const user of ['bob', '']) expect((await call(path + suffix, user)).status).toBe(404)
  }
  expect((await call(path + 'like', 'bob', 'POST')).status).toBe(404)
  expect((await call(path + 'comments', 'alice')).status).toBe(200)
  publish()
  expect((await call(path + 'comments')).status).toBe(200)
})
it('人物誌聚合內容僅向本人提供隱藏列', async () => {
  const repo = new BiographyContentRepository(localD1(sql))
  const load = async (user?: string) =>
    JSON.stringify([
      (await repo.batchGetOneLiners(['bio'], user)).get('bio'),
      (await repo.batchGetStories(['bio'], user)).get('bio'),
    ])
  expect(await load()).not.toContain('故事標記')
  publish()
  expect((await load()).match(/故事標記/g)).toHaveLength(3)
  sql.exec(
    'UPDATE biography_core_stories SET is_hidden=1; UPDATE biography_one_liners SET is_hidden=1; UPDATE biography_stories SET is_hidden=1'
  )
  expect(await load('bob')).not.toContain('故事標記')
  expect((await load('alice')).match(/故事標記/g)).toHaveLength(3)
})

it('同步三類回答的私密設定，文字更新不影響權限，管理員隱藏不可覆蓋', async () => {
  publish()
  sql.exec(
    'DELETE FROM biography_core_stories;DELETE FROM biography_one_liners;DELETE FROM biography_stories'
  )
  const repo = new BiographyContentRepository(localD1(sql))
  async function sync(data: { answer?: string; visibility?: string }) {
    await repo.syncOneLiners('bio', { climbing_origin: data, one: data })
    await repo.syncStories('bio', { uncategorized: { story: data } })
  }
  const tables = ['biography_core_stories', 'biography_one_liners', 'biography_stories']
  const hidden = () =>
    tables.map((table) => sql.prepare(`SELECT is_hidden FROM ${table}`).get()?.is_hidden)
  await sync({ answer: '文字', visibility: 'private' })
  expect(hidden()).toEqual([1, 1, 1])
  await sync({ answer: '新文字' })
  expect(hidden()).toEqual([1, 1, 1])
  await sync({ visibility: 'public' })
  expect(hidden()).toEqual([0, 0, 0])
  await sync({ answer: '更新', visibility: 'private' })
  expect(hidden()).toEqual([1, 1, 1])
  for (const table of tables) sql.exec(`UPDATE ${table} SET hidden_by='bob'`)
  await sync({ answer: '更新', visibility: 'public' })
  expect(hidden()).toEqual([1, 1, 1])
})

it('完整 100 筆分頁的批次內容查詢仍符合 D1 綁定參數上限', async () => {
  const db = localD1(sql)
  const prepare = db.prepare
  db.prepare = (query) => {
    expect(query.match(/\?/g)?.length).toBeLessThanOrEqual(100)
    return prepare(query)
  }
  const repo = new BiographyContentRepository(db)
  const ids = [...Array.from({ length: 99 }, (_, index) => String(index)), 'bio']
  expect((await repo.batchGetStories(ids, 'alice')).has('bio')).toBe(true)
  expect((await repo.batchGetOneLiners(ids, 'alice')).has('bio')).toBe(true)
})
