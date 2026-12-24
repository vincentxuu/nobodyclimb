import { DatabaseSync } from 'node:sqlite'
import defulan from '../../../../../../apps/web/src/data/crags/defulan.json'
import guanziling from '../../../../../../apps/web/src/data/crags/guanziling.json'
import kenting from '../../../../../../apps/web/src/data/crags/kenting.json'
import longdong from '../../../../../../apps/web/src/data/crags/longdong.json'
import shoushan from '../../../../../../apps/web/src/data/crags/shoushan.json'
import { injectRouteLinks } from '../../../core/documents'
import { extractLocationFilter, hasSimilarRouteIntent } from '../../../core/nlp'
import type { PipelineContext } from '../types'

const db = new DatabaseSync(':memory:')
db.exec(`
  CREATE TABLE crags(id TEXT PRIMARY KEY, name TEXT, region TEXT);
  CREATE TABLE areas(id TEXT PRIMARY KEY, crag_id TEXT, name TEXT);
  CREATE TABLE routes(id TEXT PRIMARY KEY, crag_id TEXT, area_id TEXT, name TEXT,
    grade TEXT, route_type TEXT, status TEXT, description TEXT, tips TEXT, bolt_count INTEGER, height INTEGER, ascent_count INTEGER DEFAULT 0);
  CREATE TABLE route_videos(id TEXT, route_id TEXT, video_id TEXT, created_at TEXT);
  CREATE TABLE videos(id TEXT, youtube_id TEXT, published_at TEXT);
`)
const add = db.prepare('INSERT INTO routes VALUES(?,?,?,?,?,?,?,?,?,?,?,0)')
for (const catalog of [guanziling, kenting, longdong, shoushan, defulan]) {
  const { crag } = catalog
  db.prepare('INSERT INTO crags VALUES(?,?,?)').run(crag.id, crag.name, crag.location.region)
  for (const a of catalog.areas)
    db.prepare('INSERT INTO areas VALUES(?,?,?)').run(a.id, crag.id, a.name)
  for (const r of catalog.routes) {
    // D1 匯入時以連字號取代 ID 中的小數點。
    const id = r.id.replaceAll('.', '-')
    const link = 'youtubeVideos' in r && r.youtubeVideos?.[0]
    if (link) {
      const video = new URL(link).searchParams.get('v')
      db.prepare('INSERT INTO videos VALUES(?,?,NULL)').run(id, video)
      db.prepare('INSERT INTO route_videos VALUES(?,?,?,NULL)').run(id, id, id)
    }
    add.run(
      id,
      crag.id,
      r.areaId ?? null,
      r.name,
      r.grade ?? null,
      r.type ?? null,
      r.status,
      r.description ?? null,
      'tips' in r ? (r.tips ?? null) : null,
      r.boltCount ?? null,
      r.length ?? null
    )
  }
}
const DB = {
  prepare(sql: string) {
    const bind = (...args: string[]) => ({
      all: async () => ({ results: db.prepare(sql).all(...args) }),
      first: async () => db.prepare(sql).get(...args) ?? null,
    })
    return { bind, ...bind() }
  },
}
export function create(query: string) {
  return {
    request: { query, no_cache: true },
    env: { DB, CACHE: { put: async () => {} }, AI: { run: async () => ({ response: '[]' }) } },
    queryService: {
      hasSimilarRouteIntent,
      injectRouteLinks,
      extractLocationFilter,
      logQuery: async () => 'test-query',
    },
    prompts: {},
    tokenBreakdown: {},
    trace: {},
    recentHistory: [],
    startTime: Date.now(),
    pipelineConfig: { llm_model: 'mock', chat_history_depth: 6, max_tokens_generation: 800 },
  } as unknown as PipelineContext
}
