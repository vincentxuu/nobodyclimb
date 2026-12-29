import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '../../types'
import { biographiesRoutes } from '../biographies'
import { localD1 } from './local-d1'

const secret = crypto.randomUUID()
const schema = readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8')
const id = 'abcd1234abcd1234abcd1234abcd1234'
let sql: DatabaseSync
const cache = { get: vi.fn(), put: vi.fn(), delete: vi.fn(async () => {}) }
beforeEach(() => {
  vi.clearAllMocks()
  cache.get.mockReset()
  sql = new DatabaseSync(':memory:')
  sql.exec(schema)
  sql.exec(`INSERT INTO users(id,username,email) VALUES ('alice','alice','a@example.com'),('bob','bob','b@example.com');
 INSERT INTO climber_privacy_settings(id,user_id,age_band) VALUES ('p','alice','under_18');
 INSERT INTO biographies(id,user_id,name,slug,visibility,is_featured,one_liners_data,stories_data)
 VALUES ('${id}','alice','岩友甲','test-profile','public',1,'{"old":"舊版私密回答"}','{"old":"舊版私密故事"}');`)
})
afterEach(() => sql.close())

async function request(path: string, user = '', method = 'GET', body?: unknown) {
  const token = await new SignJWT({ sub: user })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('test')
    .sign(new TextEncoder().encode(secret))
  const response = await biographiesRoutes.request(
    path,
    {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: user ? 'Bearer ' + token : '' },
      body: JSON.stringify(body),
    },
    { DB: localD1(sql), CACHE: cache, JWT_SECRET: secret, JWT_ISSUER: 'test' } as unknown as Env
  )
  return {
    status: response.status,
    cache: response.headers.get('Cache-Control'),
    text: await response.text(),
  }
}

describe('人物誌可見範圍', () => {
  it.each([
    '/slug/test-profile',
    '/featured?limit=4',
    '/leaderboard/followers',
    '/leaderboard/likes_received',
    '/leaderboard/goals_completed',
  ])('%s 轉私密後不沿用公開快取', async (path) => {
    const published = await request(path)
    expect(published.status).toBe(200)
    expect(published.text).toContain('岩友甲')
    cache.get.mockResolvedValue(JSON.stringify(JSON.parse(published.text).data))
    sql.exec("UPDATE biographies SET visibility='private'")
    for (const user of ['', 'bob']) {
      const hidden = await request(path, user)
      expect(hidden.text).not.toContain('岩友甲')
      expect(hidden.status).toBe(path.startsWith('/slug/') ? 404 : 200)
      expect(hidden.cache).toContain('no-store')
    }
    expect(cache.get).not.toHaveBeenCalled()
    expect(cache.put).not.toHaveBeenCalled()
  })
  it.each(['POST', 'PUT'])('%s 私密更新不產生公開 metadata', async (method) => {
    const result = await request(method === 'PUT' ? '/me' : '/', 'alice', method, {
      name: '私人姓名',
      bio: '私人簡介',
      visibility: 'private',
    })
    expect(result.status).toBe(200)
    expect(cache.put).not.toHaveBeenCalled()
    expect(cache.delete).toHaveBeenCalledWith('bio-meta:' + id)
    expect((await request('/slug/test-profile', 'bob')).status).toBe(404)
    const own = await request('/slug/test-profile', 'alice')
    expect(own.text).toContain('私人姓名')
    expect(own.cache).toContain('no-store')
  })
  it.each([
    '/slug/test-profile',
    '/' + id,
  ])('%s 公開內容以獨立表為準，不交付舊版快照', async (path) => {
    sql.exec(
      `INSERT INTO biography_core_stories(id,biography_id,question_id,content) VALUES ('c','${id}','climbing_origin','公開回答')`
    )
    const result = await request(path)
    expect(result.status).toBe(200)
    expect(result.text).not.toContain('舊版私密')
    expect(result.text).toContain('公開回答')
  })
  it('自動儲存私密回答時，僅本人在詳情與清單可見', async () => {
    const save = await request('/me/autosave', 'alice', 'PUT', {
      one_liners_data: {
        climbing_origin: { answer: '限定本人', visibility: 'private' },
        other: { answer: '公開項目', visibility: 'public' },
      },
      stories_data: { uncategorized: { story: { answer: '不公開故事', visibility: 'private' } } },
    })
    expect(save.status).toBe(200)
    for (const path of ['/', '/slug/test-profile', '/featured']) {
      for (const user of ['', 'bob']) {
        const result = await request(path, user)
        expect(result.text).toContain('公開項目')
        expect(result.text).not.toMatch(/限定本人|不公開故事|舊版私密/)
      }
      if (path !== '/featured') {
        const own = await request(path, 'alice')
        expect(own.text).toContain('限定本人')
        expect(own.text).toContain('不公開故事')
      }
    }
  })
})

it.each([
  'like',
  'likers',
  'followers',
  'following',
  'comments',
  'stats',
])('私密人物誌不向訪客顯示 %s', async (suffix) => {
  sql.exec(
    `INSERT INTO biography_likes(id,user_id,biography_id) VALUES ('l','bob','${id}');UPDATE biographies SET visibility='private'`
  )
  for (const user of ['', 'bob']) {
    const result = await request('/' + id + '/' + suffix, user)
    expect(result.status).toBe(404)
    expect(result.text).not.toContain('bob')
  }
  if (suffix === 'like' || suffix === 'likers') {
    const mine = await request('/' + id + '/' + suffix, 'alice')
    expect(mine.status).toBe(200)
    expect(mine.text).toContain(suffix === 'like' ? '"likes":1' : 'bob')
  }
})
it('搜尋含單引號的姓名時，列表與分頁總數使用相同權限', async () => {
  sql.exec("UPDATE biographies SET name='O''Brien',visibility='private'")
  for (const user of ['', 'bob', 'alice']) {
    const result = await request('/?search=O%27Brien', user)
    expect(result.status).toBe(200)
    const { pagination, data } = JSON.parse(result.text)
    expect(pagination.total).toBe(user === 'alice' ? 1 : 0)
    expect(data).toHaveLength(pagination.total)
  }
})

it('公開人物誌可按讚、查看狀態及取消', async () => {
  const path = '/' + id + '/like'
  expect(JSON.parse((await request(path + 'rs')).text).data).toEqual({ likers: [], total: 0 })
  for (const liked of [true, false]) {
    const data = { liked, likes: Number(liked) }
    expect(JSON.parse((await request(path, 'alice', 'POST')).text).data).toEqual(data)
    expect(JSON.parse((await request(path, 'alice')).text).data).toEqual(data)
    expect(JSON.parse((await request(path, 'bob')).text).data).toEqual({ ...data, liked: false })
  }
})
