import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { scoreGoldenAnswer } from '../../../../../scripts/lib/golden-answer'
import golden from '../../../../../tests/golden-test-set.json'
import { extractLocationFilter } from '../../../core/nlp'
import { enrichRouteSources } from '../../../core/route-details'
import { applyRecommendationIntent } from '../recommendation-intent'
import { textToSqlStep } from '../steps/text-to-sql'
import { toolSelectionStep } from '../steps/tool-selection'
import type { PipelineContext } from '../types'
import { create } from './catalog-fixture'

function fixture(query: string, template?: string, params: Record<string, unknown> = {}) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`
 CREATE TABLE crags(id TEXT PRIMARY KEY,name TEXT);
 CREATE TABLE areas(id TEXT PRIMARY KEY,name TEXT);
 CREATE TABLE routes(id TEXT PRIMARY KEY,name TEXT,grade TEXT,route_type TEXT,crag_id TEXT,area_id TEXT,status TEXT,description TEXT,tips TEXT,height INTEGER);
 CREATE TABLE route_videos(id TEXT PRIMARY KEY,route_id TEXT,video_id TEXT,created_at TEXT);
 CREATE TABLE videos(id TEXT PRIMARY KEY,youtube_id TEXT,published_at TEXT);
 INSERT INTO crags VALUES ('north','北岩'),('south','南岩');
 INSERT INTO areas VALUES ('wall','長牆');
 INSERT INTO routes VALUES
 ('a','同名','5.10b','sport','north','wall','published',NULL,NULL,8),
 ('b','同名','5.10c','sport','north','wall','published',NULL,NULL,14),
 ('c','超出難度','5.9','sport','north','wall','published',NULL,NULL,15),
 ('d','不同類型','5.10a','trad','north','wall','published',NULL,NULL,16),
 ('e','封閉','5.10a','sport','north','wall','published',NULL,'請勿攀登',15),
 ('f','無效影片','5.10a','sport','north','wall','published',NULL,NULL,12),
 ('g','未公開','5.10a','sport','north','wall','draft',NULL,NULL,12),
 ('h','不同岩場','5.13c','sport','south','wall','published',NULL,NULL,12),
 ('i','未定級',NULL,'sport','south','wall','published',NULL,NULL,12);
 INSERT INTO videos SELECT id, CASE WHEN id='f' THEN 'https://invalid' ELSE id END, '2025-01-01' FROM routes;
 INSERT INTO route_videos SELECT id,id,id,NULL FROM routes;
 INSERT INTO videos VALUES ('latest','new_clip','2026-01-01');
 INSERT INTO route_videos VALUES ('latest','a','latest',NULL);
 `)
  const db = {
    prepare: (sql: string) => ({
      bind: (...args: (string | number | null)[]) => ({
        all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
      }),
    }),
  }
  const ctx = {
    env: { DB: db, CACHE: { put: vi.fn() } },
    pipelineConfig: { list_response_limit: 10 },
    preloadedCrags: sqlite.prepare('SELECT * FROM crags').all(),
    queryService: { logQuery: vi.fn(async () => 'q1'), extractLocationFilter },
    queryType: 'sql',
    sqlTemplate: template,
    sqlParams: params,
    request: { query },
    trace: {},
    tokenBreakdown: {},
    startTime: Date.now(),
  } as unknown as PipelineContext
  return { ctx, sqlite }
}

describe('SQL 直接回答', () => {
  it('比較多個岩場時不會只取第一筆，未定級列入總數並另列', async () => {
    const { ctx } = fixture('比較北岩和南岩的難度分布', 'GRADE_DISTRIBUTION', { crag_name: '北岩' })
    const { earlyReturn } = await textToSqlStep.execute(ctx)
    expect(earlyReturn?.answer).toContain('北岩共 7 條路線，5.9 有 1 條、5.10 有 6 條')
    expect(earlyReturn?.answer).toContain('南岩共 2 條路線，5.13 有 1 條、其他或未定級 有 1 條')
    expect(earlyReturn?.sources).toEqual([])
  })
  it('5.1 不會以前綴誤選 5.10 的路線', async () => {
    const { ctx } = fixture('北岩有 5.1 路線嗎？', 'COUNT_ROUTES_AT_CRAG', {
      crag_name: '北岩',
      grade: '5.1',
    })
    const { earlyReturn } = await textToSqlStep.execute(ctx)
    expect(earlyReturn?.answer).toContain('北岩沒有符合 5.1 的路線')
  })
  it('指定難度查無結果時保留限制，顯示該岩場最高難度', async () => {
    const { ctx } = fixture('北岩有 5.12 路線嗎？', 'COUNT_ROUTES_AT_CRAG', {
      crag_name: '北岩',
      grade: '5.12',
    })
    const { earlyReturn } = await textToSqlStep.execute(ctx)
    expect(earlyReturn?.answer).toContain('北岩沒有符合 5.12')
    expect(earlyReturn?.answer).toContain('5.10c')
    expect(earlyReturn?.answer).not.toContain('共 0 條')
  })
  it.each([
    ['北岩只推薦有影片的兩條 5.10 運攀路線', 2],
    ['推薦一條北岩 5.10 運攀，附攀爬影片', 1],
    ['北岩推薦幾條有影片的 5.10 運攀路線', 2],
  ] as const)('影片搜尋保留條數、難度、類型與同名連結 %s', async (query, n) => {
    const { ctx } = fixture(query)
    expect(await applyRecommendationIntent(ctx, query, ['北岩', '南岩'], [], [])).toBe(true)
    expect(ctx.sqlTemplate).toBe('ROUTES_WITH_VIDEOS')
    const { earlyReturn } = await textToSqlStep.execute(ctx)
    expect(earlyReturn?.sources.map((s) => s.id)).toEqual(['a', 'b'].slice(0, n))
    expect(earlyReturn?.answer).toContain(
      '[同名](/crag/north/route/a) [觀看影片](https://youtube.com/watch?v=new_clip)'
    )
    if (n === 2)
      expect(earlyReturn?.answer).toContain(
        '[同名](/crag/north/route/b) [觀看影片](https://youtube.com/watch?v=b)'
      )
    expect(earlyReturn?.answer.match(/觀看影片/g)).toHaveLength(n)
    expect(ctx.queryService.logQuery).toHaveBeenCalledOnce()
  })
  it('影片篩選後仍排除已完攀路線並說明不足', async () => {
    const { ctx } = fixture('推薦兩條北岩 5.10 運攀路線，附影片', 'ROUTES_WITH_VIDEOS', {
      crag_name: '北岩',
      grade: '5.10',
      route_type: 'sport',
    })
    ctx.climbed_route_ids = ['a']
    const { earlyReturn } = await textToSqlStep.execute(ctx)
    expect(earlyReturn?.sources.map((s) => s.id)).toEqual(['b'])
    expect(earlyReturn?.answer).toContain('只有 1 條')
  })
  it('有影片且符合條件的指定路線優先於一般排序', async () => {
    const { ctx } = fixture('推薦一條北岩 5.10 運攀路線，附影片', 'ROUTES_WITH_VIDEOS', {
      crag_name: '北岩',
      grade_min: '5.10a',
      grade_max: '5.10d',
      route_type: 'sport',
    })
    ctx.recommendationIntent = { preferred: ['b', 'c'], notice: '' }
    const { earlyReturn } = await textToSqlStep.execute(ctx)
    expect(earlyReturn?.sources.map((s) => s.id)).toEqual(['b'])
  })
  it('查無影片不可放寬要求推薦其他類型或無影片路線', async () => {
    const { ctx } = fixture('推薦有影片的北岩 5.12 路線', 'ROUTES_WITH_VIDEOS', {
      crag_name: '北岩',
      grade: '5.12',
    })
    const { earlyReturn } = await textToSqlStep.execute(ctx)
    expect(earlyReturn?.answer).toContain('沒有找到')
    expect(earlyReturn?.sources).toEqual([])
  })
})

it.each([
  'GT-027',
  'GT-072',
  'GT-060',
  'GT-043',
  'GT-106',
])('%s 用站內岩場資料比對答案與實際影片來源', async (id) => {
  const tc = golden.cases.find((c) => c.id === id)!
  const ctx = create(tc.query)
  // 精確條件不依賴模型選工具。
  const parse = vi.fn()
  ctx.queryService.parseQueryWithLLM = parse
  await toolSelectionStep.execute(ctx)
  expect(parse).not.toHaveBeenCalled()
  expect(ctx.queryType).toBe('sql')
  await textToSqlStep.execute(ctx)
  const { answer, sources } = ctx.earlyReturn!
  const trace = ctx.trace.query_parsing as { tool: string; params: Record<string, string> }
  const enriched = await enrichRouteSources(ctx.env.DB, sources)
  expect(scoreGoldenAnswer(tc, answer, trace.tool, enriched, trace.params).reasons, answer).toEqual(
    []
  )
})
