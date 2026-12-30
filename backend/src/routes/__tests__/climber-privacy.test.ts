import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BiographyService } from '../../services/biography-service'
import { GoalService } from '../../services/domain/goals'
import { RecommendationService } from '../../services/domain/recommendation'
import type { Env } from '../../types'
import { ascentsRoutes } from '../ascents'
import { climberPrivacyRoutes } from '../climber-privacy'
import { climbingLocationsRoutes } from '../climbing-locations'
import { quizRoutes } from '../quiz'
import { localD1 } from './local-d1'

const migration = readFileSync(
  new URL('../../../migrations/0092_climber_privacy.sql', import.meta.url),
  'utf8'
)
const schema = readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8')
const secret = crypto.randomUUID()
const app = new Hono<{ Bindings: Env }>()
  .route('/ascents', ascentsRoutes)
  .route('/privacy', climberPrivacyRoutes)
  .route('/locations', climbingLocationsRoutes)
  .route('/quiz', quizRoutes)
let sql: DatabaseSync
let db: D1Database
beforeEach(() => {
  sql = new DatabaseSync(':memory:')
  sql.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT,display_name TEXT,avatar_url TEXT,personality_type TEXT DEFAULT 'PGB',last_active_at TEXT,is_active INTEGER DEFAULT 1);
 INSERT INTO users(id,username) VALUES ('alice','alice'),('bob','bob');
 CREATE TABLE crags(id TEXT PRIMARY KEY,name TEXT);
 INSERT INTO crags VALUES ('c','岩場');
 CREATE TABLE routes(id TEXT PRIMARY KEY,crag_id TEXT,name TEXT,grade TEXT,route_type TEXT,ascent_count INTEGER DEFAULT 0,community_rating_avg REAL,community_rating_count INTEGER);
 INSERT INTO routes(id,crag_id,name,grade) VALUES('r','c','路線','5.10a');`)
  sql.exec(schema.match(/CREATE TABLE IF NOT EXISTS user_route_ascents [^;]+;/)![0])
  sql.exec(migration)
  db = localD1(sql)
  vi.spyOn(RecommendationService.prototype, 'checkDailySystemLimit').mockResolvedValue(false)
  vi.spyOn(GoalService.prototype, 'checkAndUpdateAfterAscent').mockImplementation(
    async () => undefined
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  sql.close()
})
async function call(path: string, method = 'GET', body?: unknown, user = 'alice') {
  const token = await new SignJWT({ sub: user })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('test')
    .sign(new TextEncoder().encode(secret))
  const response = await app.request(
    path,
    {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: user ? 'Bearer ' + token : '' },
      body: JSON.stringify(body),
    },
    { DB: db, JWT_SECRET: secret, JWT_ISSUER: 'test' } as Env,
    { waitUntil: () => {} } as ExecutionContext
  )
  if (
    path.startsWith('/privacy') ||
    path.startsWith('/locations') ||
    (path.startsWith('/ascents') && !path.startsWith('/ascents/route/'))
  )
    expect(response.headers.get('cache-control')).toContain('no-store')
  const json = await response.json()
  expect(json.success).toBe(response.ok)
  return { status: response.status, data: json.data }
}
const privacy = '/privacy?expected_user_id=alice'
const minor = { age_band: 'under_18', ascent_visibility: 'default', revision: 0 }
const adult = { ...minor, age_band: 'adult' }
const base = {
  route_id: 'r',
  ascent_type: 'redpoint',
  ascent_date: '2026-01-01',
  rating: 5,
  perceived_grade: '5.13a',
}
const publish = { is_public: true, visibility_confirmed: true }
const create = (fields = {}, user = 'alice') =>
  call('/ascents', 'POST', { ...base, ...fields }, user)
const stats = () =>
  sql.prepare('SELECT ascent_count,community_rating_avg,community_rating_count FROM routes').get()
describe('攀登隱私', () => {
  it.each([
    'list',
    'stats',
    'POST',
    'PUT',
    'DELETE',
  ])('登入帳號和請求發起者不同時拒絕 %s', async (action) => {
    const saved = await create({ notes: 'private' })
    const path =
      action === 'list' || action === 'POST'
        ? '/ascents'
        : action === 'stats'
          ? '/ascents/stats'
          : '/ascents/' + saved.data.id
    const method = action === 'list' || action === 'stats' ? 'GET' : action
    const body = action === 'POST' ? base : action === 'PUT' ? publish : undefined
    const response = await call(path + '?expected_user_id=bob', method, body)
    expect(response).toEqual({ status: 403, data: undefined })
    expect(sql.prepare('SELECT notes,is_public FROM user_route_ascents').all()).toEqual([
      { notes: 'private', is_public: 0 },
    ])
    expect((await call(path + '?expected_user_id=alice', method, body)).status).toBe(
      action === 'POST' ? 201 : 200
    )
  })
  it('本人可看私人列表及統計，訪客只可看公開詳情，回應不洩漏帳號狀態', async () => {
    const saved = await create({ notes: 'private' })
    const path = '/ascents/' + saved.data.id
    expect((await call('/ascents')).data).toMatchObject([{ notes: 'private' }])
    expect((await call('/ascents/stats')).status).toBe(200)
    expect((await call(path, 'GET', undefined, '')).status).toBe(403)
    expect((await call(path, 'PUT', publish)).status).toBe(200)
    const guest = await call(path, 'GET', undefined, '')
    expect(guest.status).toBe(200)
    expect(guest.data).not.toHaveProperty('owner_active')
  })
  it.each([
    'list',
    'stats',
    'detail',
    'POST',
    'PUT',
    'DELETE',
  ])('停權後拒絕私人紀錄操作 %s', async (action) => {
    await call(privacy, 'PUT', minor)
    const saved = await create({ notes: 'private' })
    sql.exec("UPDATE users SET is_active=0 WHERE id='alice'")
    const path = '/ascents/' + saved.data.id
    const response =
      action === 'list'
        ? await call('/ascents')
        : action === 'stats'
          ? await call('/ascents/stats')
          : action === 'POST'
            ? await create(publish)
            : await call(
                path,
                action === 'detail' ? 'GET' : action,
                action === 'PUT' ? publish : undefined
              )
    expect(response).toEqual({ status: 403, data: undefined })
    expect(sql.prepare('SELECT notes,is_public FROM user_route_ascents').all()).toEqual([
      { notes: 'private', is_public: 0 },
    ])
  })
  it.each([
    'POST',
    'PUT',
    'DELETE',
    '轉移PUT',
    '轉移DELETE',
  ])('寫入前停權或紀錄轉移時拒絕 %s', async (action) => {
    const saved = await create({ notes: 'private' })
    const moved = action.startsWith('轉移')
    const batch = db.batch.bind(db)
    vi.spyOn(db, 'batch').mockImplementationOnce((statements) => {
      sql.exec(
        moved
          ? "UPDATE user_route_ascents SET user_id='bob'"
          : "UPDATE users SET is_active=0 WHERE id='alice'"
      )
      return batch(statements)
    })
    const method = action.replace('轉移', '')
    const response =
      method === 'POST'
        ? await create(publish)
        : await call('/ascents/' + saved.data.id, method, method === 'PUT' ? publish : undefined)
    expect(response).toEqual({ status: 403, data: undefined })
    expect(sql.prepare('SELECT user_id,notes,is_public FROM user_route_ascents').all()).toEqual([
      { user_id: moved ? 'bob' : 'alice', notes: 'private', is_public: 0 },
    ])
    expect(stats()?.ascent_count).toBe(0)
    expect(GoalService.prototype.checkAndUpdateAfterAscent).toHaveBeenCalledTimes(1)
    expect(RecommendationService.prototype.checkDailySystemLimit).toHaveBeenCalledTimes(1)
  })
  it('依本人自填年齡段，不公開給其他帳號或接受過期設定', async () => {
    expect(schema).toContain(migration.split('-- 只重算')[0].trim())
    expect((await call(privacy)).data).toEqual({
      age_band: 'unknown',
      revision: 0,
      ascent_visibility: 'default',
      default_is_public: false,
    })
    expect((await call(privacy, 'PUT', minor, '')).status).toBe(401)
    expect((await call(privacy, 'PUT', minor, 'bob')).status).toBe(403)
    expect((await call(privacy, 'PUT', { ...minor, ascent_visibility: 'public' })).status).toBe(400)
    expect((await call(privacy, 'PUT', { ...minor, birthday: '2000-01-01' })).status).toBe(400)
    expect((await call(privacy, 'PUT', minor)).data).toMatchObject({
      age_band: 'under_18',
      revision: 1,
      default_is_public: false,
    })
    expect((await call(privacy, 'PUT', adult)).status).toBe(409)
    expect((await call(privacy, 'GET', undefined, 'bob')).status).toBe(403)
  })
  it('停權後即使 JWT 仍有效，也不能讀取年齡段與預設公開設定', async () => {
    expect((await call(privacy, 'PUT', minor)).status).toBe(200)
    sql.exec("UPDATE users SET is_active=0 WHERE id='alice'")
    expect(await call(privacy)).toEqual({ status: 403, data: undefined })
  })
  it.each([0, 1])('停權後不能建立或更新版本 %i 的公開設定', async (revision) => {
    if (revision === 1) expect((await call(privacy, 'PUT', minor)).status).toBe(200)
    sql.exec("UPDATE users SET is_active=0 WHERE id='alice'")
    const result = await call(privacy, 'PUT', { ...adult, revision })
    sql.exec("UPDATE users SET is_active=1 WHERE id='alice'")
    const current = await call(privacy)
    expect(result).toEqual({ status: 403, data: undefined })
    expect(current.status).toBe(200)
    expect(current.data).toMatchObject({
      revision,
      age_band: revision ? 'under_18' : 'unknown',
      default_is_public: false,
    })
  })
  it.each([
    ['尚未設定', null, {}, false],
    ['未成年', minor, {}, false],
    ['成年', adult, {}, true],
    ['成年預設私密', { ...adult, ascent_visibility: 'private' }, {}, false],
    ['逐筆私密', adult, { is_public: false }, false],
    ['未確認公開', minor, { is_public: true }, false],
    ['已確認公開', minor, publish, true],
  ] as const)('新版新增路徑依帳號及逐筆選擇決定公開範圍（%s）', async (_, settings, fields, visible) => {
    if (settings) expect((await call(privacy, 'PUT', settings)).status).toBe(200)
    const saved = await call('/ascents/with-privacy?expected_user_id=alice', 'POST', {
      ...base,
      ...fields,
    })
    expect(saved).toMatchObject({ status: 201, data: { user_id: 'alice', is_public: visible } })
    expect((await call('/ascents/route/r', 'GET', undefined, 'bob')).data).toHaveLength(
      visible ? 1 : 0
    )
  })
  it('新版新增路徑拒絕換帳號後的請求，完全不寫入', async () => {
    const saved = await call('/ascents/with-privacy?expected_user_id=bob', 'POST', base)
    expect(saved.status).toBe(403)
    expect(sql.prepare('SELECT id FROM user_route_ascents').all()).toEqual([])
  })
  it('未成年和未填寫時預設私密，舊版硬編碼 true 也不公開', async () => {
    expect((await create()).data.is_public).toBe(false)
    await call(privacy, 'PUT', minor)
    const saved = await create({ is_public: true })
    expect(saved.data.is_public).toBe(false)
    expect((await call('/ascents/' + saved.data.id, 'GET', undefined, 'bob')).status).toBe(403)
    expect((await call('/ascents/' + saved.data.id)).status).toBe(200)
    expect((await call('/ascents/route/r')).data).toEqual([])
    expect((await create({ is_public: 'false' })).status).toBe(400)
    expect((await create({ is_public: true, visibility_confirmed: 'true' })).status).toBe(400)
  })
  it('成年設定僅影響後續紀錄，明確私密優先', async () => {
    expect((await call(privacy, 'PUT', adult)).data.default_is_public).toBe(true)
    const saved = await create()
    expect(saved.data.is_public).toBe(true)
    expect((await create({ is_public: false })).data.is_public).toBe(false)
    await call(privacy, 'PUT', { ...adult, revision: 1, ascent_visibility: 'private' })
    expect((await create({ is_public: true })).data.is_public).toBe(false)
    expect((await call('/ascents/' + saved.data.id, 'GET', undefined, 'bob')).status).toBe(200)
  })
  it('公開排行和路線統計排除私密內容，含更新與刪除', async () => {
    await call(privacy, 'PUT', minor)
    const hidden = await create()
    const shared = await create({ ...publish, perceived_grade: '5.9', rating: 2 }, 'bob')
    expect(shared.data.is_public).toBe(true)
    expect(stats()).toEqual({ ascent_count: 1, community_rating_avg: 2, community_rating_count: 1 })
    const ranking = await call('/quiz/ranking/PGB')
    expect(ranking.data.total).toBe(1)
    expect(ranking.data.ranking).toMatchObject([
      { user_id: 'bob', ascent_count: 1, highest_grade: '5.9' },
    ])
    const path = '/ascents/' + hidden.data.id
    expect((await call(path, 'PUT', { is_public: true })).status).toBe(400)
    expect((await call(path, 'PUT', publish, 'bob')).status).toBe(403)
    expect((await call(path, 'PUT', publish)).data.is_public).toBe(true)
    expect(stats()?.community_rating_avg).toBe(3.5)
    expect((await call(path, 'PUT', { is_public: false })).data.is_public).toBe(false)
    expect(stats()?.community_rating_avg).toBe(2)
    await call('/ascents/' + shared.data.id, 'DELETE', undefined, 'bob')
    expect(stats()).toEqual({
      ascent_count: 0,
      community_rating_avg: null,
      community_rating_count: 0,
    })
  })
  it('升級時修正舊的路線評分，不改原紀錄', async () => {
    await create({ is_public: false })
    sql.exec('UPDATE routes SET community_rating_avg=5,community_rating_count=1')
    sql.exec(migration)
    expect(stats()?.community_rating_count).toBe(0)
    expect(sql.prepare('SELECT is_public FROM user_route_ascents').get()?.is_public).toBe(0)
  })
  it('首次建立人物誌預設私密，保留使用者主動公開的選項', async () => {
    const repo = { findByUserId: async () => null, create: async (data: unknown) => data }
    const service = new BiographyService(repo as never, {} as never, db)
    expect((await service.upsertMyBiography('alice', {})).visibility).toBe('private')
    expect((await service.upsertMyBiography('alice', { visibility: 'public' })).visibility).toBe(
      'public'
    )
  })
})

describe('足跡與人物誌的公開範圍', () => {
  const entry = { location: '岩場', country: '台灣', notes: '私人行程', photos: ['private.jpg'] }
  const list = () => call('/locations/biography/bio', 'GET', undefined, '')
  beforeEach(() => {
    sql.exec(`CREATE TABLE biographies(id TEXT PRIMARY KEY,user_id TEXT,visibility TEXT,climbing_locations TEXT);
    INSERT INTO biographies VALUES('bio','alice','public',NULL);`)
    sql.exec(schema.match(/CREATE TABLE IF NOT EXISTS climbing_locations [^;]+;/)![0])
  })
  it.each([
    'private',
    'community',
    'anonymous',
  ])('人物誌改為 %s 後，公開查詢也隱藏原有足跡與照片', async (visibility) => {
    await call('/locations', 'POST', { ...entry, is_public: true, visibility_confirmed: true })
    expect((await list()).data).toMatchObject([entry])
    sql.prepare('UPDATE biographies SET visibility=?').run(visibility)
    expect((await list()).data).toEqual([])
    expect((await call('/locations/biography/bio', 'GET', undefined, 'bob')).data).toEqual([])
    expect((await call('/locations')).data).toMatchObject([entry])
  })
  it.each([
    'unknown',
    'under_18',
  ])('%s 不因省略欄位或舊版預勾而發布，仍可明確切換', async (band) => {
    if (band === 'under_18') await call(privacy, 'PUT', minor)
    await call('/locations', 'POST', entry)
    const { data } = await call('/locations', 'POST', { ...entry, is_public: true })
    expect((await list()).data).toEqual([])
    expect(data.is_public).toBe(false)
    const url = '/locations/' + data.id
    await call(url, 'PUT', { is_public: true, visibility_confirmed: 'false' })
    expect((await list()).data).toEqual([])
    await call(url, 'PUT', { is_public: true, visibility_confirmed: true })
    expect((await list()).data).toMatchObject([entry])
    await call(url, 'PUT', { is_public: false })
    expect((await list()).data).toEqual([])
  })
  it('已刪除舊欄位的資料庫可安全略過移轉', async () => {
    sql.exec('ALTER TABLE biographies DROP COLUMN climbing_locations')
    expect(await call('/locations/migrate', 'POST')).toEqual({ status: 200, data: { migrated: 0 } })
  })
  it('未成年舊資料移轉不推定公開授權', async () => {
    await call(privacy, 'PUT', minor)
    sql
      .prepare('UPDATE biographies SET climbing_locations=?')
      .run(JSON.stringify([entry, { ...entry, is_public: true }]))
    expect((await call('/locations/migrate', 'POST')).data.migrated).toBe(2)
    expect((await list()).data).toEqual([])
    expect((await call('/locations')).data).toHaveLength(2)
  })
  it('成年使用者保留既有公開選擇，明確私密優先', async () => {
    await call(privacy, 'PUT', adult)
    await call('/locations', 'POST', { ...entry, is_public: true })
    await call('/locations', 'POST', { ...entry, is_public: false, visibility_confirmed: true })
    expect((await list()).data).toMatchObject([entry])
  })
})

it('未成年攀登紀錄照片依預設隱藏，移除後不因編輯筆記或公開紀錄而恢復', async () => {
  await call(privacy, 'PUT', minor)
  const photos = ['https://example.org/private.jpg']
  const { data } = await create({ photos })
  const path = '/ascents/' + data.id
  expect(data.is_public).toBe(false)
  expect(data.photos).toEqual(photos)
  for (const user of ['', 'bob'])
    expect((await call(path, 'GET', undefined, user)).data).toBeUndefined()
  expect((await call(path, 'PUT', { photos: [] }, 'bob')).status).toBe(403)
  expect((await call(path, 'PUT', { notes: '只改筆記' })).data.photos).toEqual(photos)
  expect((await call(path, 'PUT', { photos: [] })).data.photos).toEqual([])
  expect((await call(path, 'PUT', { notes: '另一個分頁' })).data.photos).toEqual([])
  expect((await call(path, 'PUT', publish)).data.is_public).toBe(true)
  for (const user of ['', 'bob'])
    expect((await call(path, 'GET', undefined, user)).data.photos).toEqual([])
})
