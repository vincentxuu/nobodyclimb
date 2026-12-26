import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import type { AIChatMessage, Env } from '../../types'
import { QueryService } from '../entry'
import { routeAlternatives } from '../orchestrators/route-alternatives'

function database() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`
    CREATE TABLE crags (id TEXT, name TEXT, region TEXT);
    INSERT INTO crags VALUES ('ld', '龍洞', '北部'), ('kt', '墾丁', '南部');
    CREATE TABLE areas (id TEXT, crag_id TEXT, name TEXT);
    INSERT INTO areas VALUES ('gate','ld','校門口'), ('back','ld','後門');
    CREATE TABLE routes (id TEXT, crag_id TEXT, area_id TEXT, name TEXT, grade TEXT,
      route_type TEXT, description TEXT, tips TEXT, bolt_count INTEGER, height INTEGER, status TEXT);
    INSERT INTO routes (id,crag_id,area_id,name,grade,route_type,status,tips) VALUES
      ('outside','ld','back','別區','5.11a','sport','published',NULL),
      ('top','ld','gate','上方架繩線','5.11d','toprope','published',NULL),
      ('trad','ld','gate','傳攀線','5.11b','trad','published',NULL),
      ('south','kt',NULL,'南方','5.11c','sport','published',NULL),
      ('hard','ld','gate','困難','5.12a','sport','published',NULL),
      ('closed','ld','gate','封閉','5.11a','sport','published','禁止攀登');
    CREATE TABLE route_videos (id, route_id, video_id, created_at);
    CREATE TABLE videos (id, youtube_id, published_at);
  `)
  const insert = sqlite.prepare(
    "INSERT INTO routes (id,crag_id,area_id,name,grade,route_type,status) VALUES (?,'ld','gate',?,?,'sport','published')"
  )
  for (let i = 0; i < 26; i++) insert.run(String(i), '路線' + i, '5.11' + 'abcd'[i % 4])
  const all = (sql: string, ...args: string[]) => ({ results: sqlite.prepare(sql).all(...args) })
  return {
    prepare: (sql: string) => ({
      all: () => all(sql),
      bind: (...args: string[]) => ({ all: () => all(sql, ...args) }),
    }),
  } as unknown as D1Database
}
function start(): AIChatMessage[] {
  return [
    { role: 'user', content: '推薦龍洞校門口 5.11 運攀路線' },
    { role: 'assistant', content: '[路線0](/crag/ld/route/0)' },
  ]
}

describe('對話換批', () => {
  it('從全體合格路線扣掉看過和完攀的 ID，跨越 20 筆取樣上限，耗盡也不回頭', async () => {
    const get = vi.fn()
    const service = new QueryService({ DB: database(), CACHE: { get } } as unknown as Env)
    vi.spyOn(service, 'logQuery').mockResolvedValue('log')
    const chat_history = start()
    const seen = new Set<string>(['0', '1'])
    for (const query of [
      '推薦其他5.11路線',
      '換一批',
      '再推薦',
      '還有其他的嗎',
      '不一樣的路線',
      '更多路線',
      '換一批',
      '換一批',
    ]) {
      const result = await service.ask({ query, chat_history, climbed_route_ids: ['1'] })
      expect(result.sources).toHaveLength(seen.size === 26 ? 0 : 4)
      if (seen.size === 26) expect(result.answer).toContain('沒有其他')
      for (const source of result.sources) {
        expect(source.route_details?.area_name).toBe('校門口')
        expect(source.route_details?.route_type).toBe('sport')
        expect(source.route_details?.grade).toMatch(/^5\.11[a-d]$/)
        expect(seen.has(source.id)).toBe(false)
        expect(result.answer).toContain(source.url)
        seen.add(source.id)
      }
      chat_history.push(
        { role: 'user', content: query },
        { role: 'assistant', content: result.answer }
      )
    }
    expect(seen.size).toBe(26)
    expect(get).not.toHaveBeenCalled()
  })
  it.each([
    ['再推薦兩條 5.11a', 2, '4'],
    ['換一批，改成傳攀', 1, 'trad'],
    ['換一批，改成上方架繩', 1, 'top'],
    ['換一批，改成墾丁', 1, 'south'],
    ['墾丁呢', 1, 'south'],
    ['其他 5.12 路線', 1, 'hard'],
  ])('%s 以本輪指定條件優先', async (query, count, id) => {
    const result = await routeAlternatives(database(), { query, chat_history: start() })
    expect(result?.sources).toHaveLength(count)
    if (count === 1) expect(result?.sources[0].id).toBe(id)
    else expect(result?.answer).not.toMatch(/5\.11[bcd]/)
  })
  it('不要再重複仍能取得指定數量的新路線', async () => {
    const result = await routeAlternatives(database(), {
      query: '再推薦 2 條，不要再重複',
      chat_history: start(),
    })
    expect(result?.sources).toHaveLength(2)
    expect(result?.sources.map((s) => s.id)).not.toContain('0')
  })
  it('插問第一條的細節後，換批仍沿用最初條件', async () => {
    const history = start()
    history.push(
      { role: 'user', content: '第一條多長？' },
      { role: 'assistant', content: '長度未知' }
    )
    const result = await routeAlternatives(database(), {
      query: '還有其他 5.11 嗎？',
      chat_history: history,
    })
    expect(result?.sources).toHaveLength(4)
    expect(result?.trace).toMatchObject({
      remaining: 25,
      params: { crag_name: '龍洞', area_name: '校門口', route_type: 'sport' },
    })
  })
  it('切換岩場再追問其它路線，保留級數、類型並排除已看過的路線', async () => {
    const chat_history = start()
    chat_history.push(
      { role: 'user', content: '墾丁呢' },
      { role: 'assistant', content: '[南方](/crag/kt/route/south)' }
    )
    const result = await routeAlternatives(database(), { query: '推薦其它路線', chat_history })
    expect(result?.trace).toMatchObject({
      params: { crag_name: '墾丁', grade: '5.11', route_type: 'sport' },
      remaining: 0,
    })
    expect(result?.sources).toEqual([])
  })
  it.each([
    '不要傳攀',
    '不要龍洞',
    '不要5.11',
  ])('否定條件先釐清，不反向推薦 %s', async (constraint) => {
    const result = await routeAlternatives(database(), {
      query: '換一批，' + constraint,
      chat_history: start(),
    })
    expect(result?.trace).toMatchObject({ result: 'clarify_filters' })
    expect(result?.sources).toEqual([])
  })
  it('資料庫失敗時不宣稱候選已用盡', async () => {
    const db = database()
    vi.spyOn(db, 'prepare').mockImplementation(() => {
      throw new Error('database unavailable')
    })
    const result = await routeAlternatives(db, { query: '換一批', chat_history: start() })
    expect(result?.answer).toContain('稍後再試')
    expect(result?.trace).toMatchObject({ result: 'query_error' })
  })
  it.each([
    '晚餐呢',
    '其他人完攀哪些路線',
    '阿里山岩場有其他5.11路線嗎',
    '這些哪一條最短',
    '其他岩場有推薦嗎',
    '還有其他影片嗎',
    '推薦龍洞 5.11',
    '其他路線有多少條',
  ])('%s 保留原流程', async (query) => {
    expect(await routeAlternatives(database(), { query, chat_history: start() })).toBeNull()
  })
})
