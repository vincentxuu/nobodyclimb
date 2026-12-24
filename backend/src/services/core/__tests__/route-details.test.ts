import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import type { AISource, Env } from '../../../types'
import { QueryService } from '../../entry'
import { enrichRouteSources, enrichStoredRoutes } from '../route-details'

function setup() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE routes(id, crag_id, area_id, grade, route_type, height, description, tips, status);
    CREATE TABLE crags(id, name);
    CREATE TABLE areas(id, name);
    CREATE TABLE route_videos(id, route_id, video_id, created_at);
    CREATE TABLE videos(id, youtube_id, published_at);
    INSERT INTO crags VALUES ('c','墾丁');
    INSERT INTO areas VALUES ('area','陽光牆');
    INSERT INTO routes VALUES ('r','c','area','5.12c','sport','16m 公尺',NULL,NULL,'published'),
      ('closed','c',NULL,'5.10d',NULL,NULL,NULL,'路線封閉','published'),
      ('draft','c',NULL,NULL,NULL,NULL,NULL,NULL,'draft');
    INSERT INTO route_videos VALUES ('v1','r','a',1), ('v2','r','b',2);
    INSERT INTO videos VALUES ('a','old',10), ('b','new',20), ('c','https://invalid',30), ('d','',40);
    INSERT INTO route_videos VALUES ('v3','r','c',3), ('v4','r','d',4);
  `)
  const prepare = vi.fn((sql: string) => ({
    bind: (...ids: string[]) => ({ all: async () => ({ results: db.prepare(sql).all(...ids) }) }),
  }))
  return { DB: { prepare } as unknown as D1Database, prepare }
}

const source: AISource = {
  type: 'route',
  id: 'document-1',
  url: '/crag/c/route/r',
  title: '12 Plus',
  excerpt: '',
  score: 0,
}

describe('路線資料回傳與回放', () => {
  it('一次查詢多條路線，保留封閉警示，排除草稿、錯誤岩場與未提供的欄位', async () => {
    const { DB, prepare } = setup()
    const rows = await enrichRouteSources(DB, [
      source,
      ...['/crag/c/route/closed', '/crag/c/route/draft', '/crag/other/route/r'].map((url) => ({
        ...source,
        url,
      })),
    ])
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(rows[0]).toMatchObject({
      latestVideoUrl: 'https://youtube.com/watch?v=new',
      route_details: {
        grade: '5.12c',
        length: '16m',
        route_type: 'sport',
        crag_name: '墾丁',
        area_name: '陽光牆',
      },
    })
    expect(rows[1].route_details?.closure).toBe('closed')
    expect(rows[1].route_details?.length).toBeUndefined()
    expect(rows[2].route_details).toBeUndefined()
    expect(rows[3].route_details).toBeUndefined()
  })
  it('讀歷史僅補助理已引用的路線，不動舊文與已儲存的欄位', async () => {
    const { DB, prepare } = setup()
    const content = '[12 Plus](/crag/c/route/r)'
    const old = { ...source }
    const saved = { ...source, route_details: { grade: '5.12b' } }
    await enrichStoredRoutes(DB, [
      { role: 'assistant', content, sources: [old, saved] },
      { role: 'user', content, sources: [source] },
    ])
    expect(old.route_details?.grade).toBe('5.12c')
    expect(saved.route_details.grade).toBe('5.12b')
    expect(source.route_details).toBeUndefined()
    expect(prepare).toHaveBeenCalledTimes(1)
  })
  it('日文快取命中也清理格式並補影片，保留日文漢字，重跑不重複', async () => {
    const { DB } = setup()
    const cached = {
      answer: '## 国内\n* [12 Plus](/crag/c/route/r)。。',
      sources: [source],
      suggested_questions: ['国は？'],
    }
    const get = vi.fn(async () => JSON.stringify(cached))
    const service = new QueryService({ DB, CACHE: { get } } as unknown as Env)
    vi.spyOn(service, 'logQuery').mockResolvedValue('id')
    const ask = () => service.ask({ query: 'ルート', locale: 'ja' })
    const result = await ask()
    expect(result.answer).toBe(
      '国内\n- [12 Plus](/crag/c/route/r) [觀看影片](https://youtube.com/watch?v=new)。'
    )
    expect(result.suggested_questions).toEqual(['国は？'])
    get.mockResolvedValue(JSON.stringify(result))
    expect(await ask()).toEqual(result)
  })
  it('資料查詢失敗仍保留原始來源', async () => {
    const db = {
      prepare: () => {
        throw new Error('offline')
      },
    } as unknown as D1Database
    expect(await enrichRouteSources(db, [source])).toEqual([source])
  })
})
