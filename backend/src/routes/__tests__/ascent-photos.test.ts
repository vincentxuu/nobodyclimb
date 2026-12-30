import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { generateOperationId } from '@nobodyclimb/utils'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanupAscentPhotos } from '../../services/domain/ascent-photos'
import { GoalService } from '../../services/domain/goals'
import { RecommendationService } from '../../services/domain/recommendation'
import type { Env } from '../../types'
import { ascentsRoutes } from '../ascents'
import { localD1 } from './local-d1'

const ddl = readFileSync(
  new URL('../../../migrations/0096_ascent_photos.sql', import.meta.url),
  'utf8'
)
const schema = readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8')
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVQI12P8zwAFTDAGAwATKQEDO7FpHgAAAABJRU5ErkJggg==',
  'base64'
)
const secret = crypto.randomUUID()
let db: DatabaseSync
let env: Env
const files = new Map<string, Uint8Array>()
const jobs: Promise<unknown>[] = []
const bucket = {
  put: vi.fn(async (key: string, bytes: Uint8Array) => {
    files.set(key, bytes)
    return {}
  }),
  get: vi.fn(async (key: string) => {
    const bytes = files.get(key)
    return bytes
      ? {
          arrayBuffer: async () => bytes.slice().buffer,
          httpMetadata: { contentType: 'image/png' },
        }
      : null
  }),
  delete: vi.fn(async (keys: string[] | string) => {
    for (const key of [keys].flat()) files.delete(key)
  }),
}
beforeEach(() => {
  db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,is_active INTEGER DEFAULT 1,last_active_at TEXT);
 INSERT INTO users(id) VALUES ('a'),('b');
 CREATE TABLE routes(id TEXT PRIMARY KEY,crag_id TEXT,name TEXT,grade TEXT,ascent_count INTEGER,community_rating_avg REAL,community_rating_count INTEGER);
 INSERT INTO routes(id,crag_id) VALUES ('r','c');
 CREATE TABLE crags(id TEXT PRIMARY KEY,name TEXT);
 INSERT INTO crags VALUES('c','site');
 CREATE TABLE climber_privacy_settings(user_id TEXT,age_band TEXT,ascent_visibility TEXT);
 INSERT INTO climber_privacy_settings VALUES('a','under_18','default');`)
  db.exec(schema.match(/CREATE TABLE IF NOT EXISTS user_route_ascents [^;]+;/)![0])
  db.exec(ddl)
  env = {
    DB: localD1(db),
    ASCENT_PHOTOS: bucket,
    JWT_SECRET: secret,
    JWT_ISSUER: 'test',
  } as unknown as Env
  vi.spyOn(GoalService.prototype, 'checkAndUpdateAfterAscent').mockResolvedValue(undefined)
  vi.spyOn(RecommendationService.prototype, 'checkDailySystemLimit').mockResolvedValue(false)
})
afterEach(async () => {
  await Promise.allSettled(jobs.splice(0))
  db.close()
  files.clear()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})
async function call(path: string, user = 'a', method = 'GET', body?: unknown) {
  const headers = new Headers()
  if (user) {
    const token = await new SignJWT({ sub: user })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('test')
      .sign(new TextEncoder().encode(secret))
    headers.set('Authorization', 'Bearer ' + token)
  }
  if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json')
  const response = await ascentsRoutes.request(
    path.replace(/^\/ascents/, '') || '/',
    { headers, method, body: body instanceof FormData ? body : JSON.stringify(body) },
    env,
    { waitUntil: (job: Promise<unknown>) => jobs.push(job) } as ExecutionContext
  )
  if (path.startsWith('/photos'))
    expect(response.headers.get('cache-control')).toContain('no-store')
  return response
}
const upload = (user = 'a', owner = user, bytes: Uint8Array = png, type = 'image/png') => {
  const form = new FormData()
  form.append('image', new Blob([new Uint8Array(bytes)], { type }), 'test.png')
  return call('/photos?expected_user_id=' + owner, user, 'POST', form)
}
async function add() {
  const response = await upload()
  expect(response.status).toBe(201)
  return ((await response.json()) as { data: { url: string } }).data.url
}
const create = (photos: string[], user = 'a') =>
  call('/', user, 'POST', {
    route_id: 'r',
    ascent_date: '2026-01-01',
    ascent_type: 'redpoint',
    photos,
  })
const get = (ref: string, user = 'a') => call(ref + (user ? '?expected_user_id=' + user : ''), user)
async function save(ref: string) {
  const response = await create([ref])
  expect(response.status).toBe(201)
  const { data } = (await response.json()) as { data: { id: string; is_public: boolean } }
  expect(data.is_public).toBe(false)
  return '/' + data.id
}
it('全量結構包含增量，重複執行不影響已有照片', async () => {
  expect(schema).toContain(ddl.trim())
  const ref = await add()
  db.exec(ddl)
  expect((await get(ref)).status).toBe(200)
})
it('照片綁定失敗不能占用操作識別碼，重送成功後也不能重綁或重發推薦', async () => {
  const operations = readFileSync(
    new URL('../../../migrations/0103_ascent_create_operations.sql', import.meta.url),
    'utf8'
  )
  expect(schema).toContain(operations.trim())
  db.exec(operations)
  const ref = await add()
  const operation_id = generateOperationId()
  const saveWith = (photos: string[]) =>
    call('/with-privacy', 'a', 'POST', {
      route_id: 'r',
      ascent_date: '2026-01-01',
      ascent_type: 'redpoint',
      photos,
      operation_id,
    })
  const unavailable = await add()
  await save(unavailable)
  const rejected = await saveWith([ref, unavailable])
  expect(rejected.status).toBe(409)
  expect(db.prepare('SELECT * FROM ascent_create_operations').all()).toEqual([])
  expect(db.prepare('SELECT COUNT(*) n FROM user_route_ascents').get()).toEqual({ n: 1 })
  vi.mocked(RecommendationService.prototype.checkDailySystemLimit).mockClear()
  const first = await saveWith([ref])
  expect(first.status).toBe(201)
  const { data } = (await first.json()) as { data: { id: string } }
  db.exec(operations)
  const replay = await saveWith([ref])
  expect(replay.status).toBe(201)
  expect(await replay.json()).toMatchObject({
    success: true,
    data: { id: data.id, photos: [ref], is_public: false },
  })
  expect(db.prepare('SELECT ascent_id FROM ascent_create_operations').all()).toEqual([
    { ascent_id: data.id },
  ])
  expect(db.prepare('SELECT COUNT(*) n FROM user_route_ascents').get()).toEqual({ n: 2 })
  expect(RecommendationService.prototype.checkDailySystemLimit).toHaveBeenCalledTimes(1)
})
it('未登入、帳號切換、停權、錯誤格式或未配置儲存時不寫檔', async () => {
  expect((await upload('')).status).toBe(401)
  expect((await upload('a', 'b')).status).toBe(403)
  expect((await upload('a', 'a', png, 'image/jpeg')).status).toBe(400)
  expect((await upload('a', 'a', new Uint8Array(10))).status).toBe(400)
  expect((await upload('a', 'a', new Uint8Array(512001))).status).toBe(413)
  db.exec("UPDATE users SET is_active=0 WHERE id='a'")
  expect((await upload()).status).toBe(403)
  env.ASCENT_PHOTOS = undefined
  expect((await upload('b')).status).toBe(503)
  expect(files.size).toBe(0)
})
it('未綁定只有本人能預覽，公開後可讀，轉私密立即拒絕，停權也不能讀', async () => {
  const ref = await add()
  expect((await get(ref)).status).toBe(200)
  expect((await call(ref)).status).toBe(404)
  expect((await get(ref, 'b')).status).toBe(404)
  expect((await call(ref + '?expected_user_id=a', 'b')).status).toBe(403)
  const path = await save(ref)
  expect((await get(ref, '')).status).toBe(404)
  expect(
    (await call(path, 'a', 'PUT', { is_public: true, visibility_confirmed: true })).status
  ).toBe(200)
  const image = await get(ref, '')
  expect(image.headers.get('cache-control')).toContain('no-store')
  expect(image.headers.get('content-type')).toBe('image/png')
  expect(Buffer.from(await image.arrayBuffer())).toEqual(png)
  await call(path, 'a', 'PUT', { is_public: false })
  expect((await get(ref, '')).status).toBe(404)
  db.exec("UPDATE users SET is_active=0 WHERE id='a'")
  expect((await get(ref)).status).toBe(404)
})
it('跨帳號或失效照片會回滾整筆寫入及其他照片的綁定', async () => {
  const ref = await add()
  expect((await create([ref], 'b')).status).toBe(409)
  expect((await create([ref, '/ascents/photos/' + 'a'.repeat(32)])).status).toBe(409)
  expect(db.prepare('SELECT state FROM ascent_photos').get()?.state).toBe('pending')
  expect(db.prepare('SELECT count(*) n FROM user_route_ascents').get()?.n).toBe(0)
  await save(ref)
  expect((await create([ref])).status).toBe(409)
  expect((await create([ref, ref])).status).toBe(400)
})
it.each([
  'remove',
  'delete',
  'account',
])('解除參照 %s 後立即不可讀，清檔失敗仍可重試', async (mode) => {
  const ref = await add()
  const path = await save(ref)
  bucket.delete.mockRejectedValueOnce(new Error('offline'))
  if (mode === 'account') {
    db.exec("DELETE FROM users WHERE id='a'")
    jobs.push(cleanupAscentPhotos(env))
  } else if (mode === 'delete') expect((await call(path, 'a', 'DELETE')).status).toBe(200)
  else expect((await call(path, 'a', 'PUT', { photos: [] })).status).toBe(200)
  const results = await Promise.allSettled(jobs)
  expect(results.some((r) => r.status === 'rejected')).toBe(true)
  expect(files.size).toBe(1)
  expect((await get(ref)).status).toBe(404)
  if (mode === 'remove') expect((await call(path, 'a', 'PUT', { photos: [ref] })).status).toBe(409)
  await cleanupAscentPhotos(env)
  expect(files.size).toBe(0)
  expect(db.prepare('SELECT count(*) n FROM ascent_photos').get()?.n).toBe(0)
})
it('逾期暫存與上傳中斷由排程清除，已綁定檔案不受影響', async () => {
  const keep = await add()
  await save(keep)
  const expired = await add()
  bucket.put.mockRejectedValueOnce(new Error('offline'))
  expect((await upload()).status).toBe(503)
  db.exec("UPDATE ascent_photos SET expires_at=unixepoch() WHERE state<>'attached'")
  expect((await get(expired)).status).toBe(404)
  expect((await create([expired])).status).toBe(409)
  await cleanupAscentPhotos(env)
  expect(files.size).toBe(1)
  expect((await get(keep)).status).toBe(200)
})
