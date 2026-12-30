import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'

const schema = readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8')
const migration = readFileSync(
  new URL('../../../migrations/0098_public_route_ratings.sql', import.meta.url),
  'utf8'
)
// 95045524 的 PUT /ascents/:id，升級 D1 後直到 Worker 切換仍可能執行。
const legacyRefresh = `UPDATE routes SET
  ascent_count = (SELECT COUNT(*) FROM user_route_ascents WHERE route_id = ? AND is_public = 1),
  community_rating_avg = (SELECT AVG(rating) FROM user_route_ascents WHERE route_id = ? AND rating IS NOT NULL),
  community_rating_count = (SELECT COUNT(*) FROM user_route_ascents WHERE route_id = ? AND rating IS NOT NULL)
  WHERE id = ?`

let db: DatabaseSync
beforeEach(() => {
  db = new DatabaseSync(':memory:')
  db.exec(schema)
  db.exec(`PRAGMA recursive_triggers=ON;
    INSERT INTO users(id,username,email) VALUES ('u','test','test@example.invalid');
    INSERT INTO crags(id,name,slug) VALUES ('c','crag','crag');
    INSERT INTO routes(id,name,crag_id,community_rating_avg,community_rating_count)
      VALUES ('r','route','c',3,2),('s','other','c',0,0);
    INSERT INTO user_route_ascents(id,user_id,route_id,ascent_type,ascent_date,is_public,rating) VALUES
      ('a','u','r','flash','2026-01-02',0,5),('b','u','r','flash','2026-01-02',1,1),
      ('c','u','r','flash','2026-01-02',1,NULL),('d','u','s','flash','2026-01-02',1,4);`)
})
afterEach(() => db.close())

const stats = () =>
  db
    .prepare(
      "SELECT ascent_count, community_rating_avg AS avg, community_rating_count AS n FROM routes WHERE id='r'"
    )
    .get()
const writes = () => db.prepare('SELECT total_changes() AS n').get()!.n as number
const refresh = () => db.prepare(legacyRefresh).run('r', 'r', 'r', 'r')

it('升級既有資料庫時只修正受影響的統計，重跑不再寫入', () => {
  db.exec(
    'DROP TRIGGER IF EXISTS protect_public_route_ratings; DROP INDEX IF EXISTS idx_private_ascent_ratings;'
  )
  const before = writes()
  db.exec(migration)
  expect(stats()).toEqual({ ascent_count: 0, avg: 1, n: 1 })
  expect(writes() - before).toBe(1)
  db.exec(migration)
  expect(writes() - before).toBe(1)
  refresh()
  expect(stats()).toEqual({ ascent_count: 2, avg: 1, n: 1 })
})

it('新環境即使開啟遞迴觸發器，舊版重算也不會納入非公開評分或覆蓋公開攀登數', () => {
  const before = writes()
  refresh()
  expect(stats()).toEqual({ ascent_count: 2, avg: 1, n: 1 })
  expect(writes() - before).toBe(2)
  db.exec("UPDATE user_route_ascents SET rating=1 WHERE id='a'")
  refresh()
  expect(stats()).toEqual({ ascent_count: 2, avg: 1, n: 1 })
  db.exec("UPDATE user_route_ascents SET is_public=NULL WHERE id='b'")
  refresh()
  expect(stats()).toEqual({ ascent_count: 1, avg: null, n: 0 })
})

it('統計正確時不額外寫入，失敗交易中的修正也會回滾', () => {
  const before = writes()
  db.exec("UPDATE routes SET community_rating_avg=1, community_rating_count=1 WHERE id='r'")
  expect(writes() - before).toBe(1)
  db.exec("BEGIN; UPDATE user_route_ascents SET rating=4 WHERE id='b'")
  refresh()
  expect(stats()).toEqual({ ascent_count: 2, avg: 4, n: 1 })
  db.exec('ROLLBACK')
  expect(stats()).toEqual({ ascent_count: 0, avg: 1, n: 1 })
})
