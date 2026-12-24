import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import kenting from '../../../../../apps/web/src/data/crags/kenting.json'
import longdong from '../../../../../apps/web/src/data/crags/longdong.json'
import { renderGradeSelection } from '../../orchestrators/recommendation-candidates'
import { TextToSqlService } from '../text-to-sql'

function makeDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE crags (id TEXT PRIMARY KEY, name TEXT, region TEXT);
    INSERT INTO crags VALUES ('kenting', '墾丁', '南部'), ('other', '另一岩場', '北部');
    CREATE TABLE areas (id TEXT PRIMARY KEY, crag_id TEXT, name TEXT);
    CREATE TABLE routes (
      id TEXT PRIMARY KEY, crag_id TEXT, name TEXT, grade TEXT, route_type TEXT,
      description TEXT, tips TEXT, bolt_count INTEGER, height INTEGER, area_id TEXT, status TEXT
    );
    INSERT INTO routes (id, crag_id, name, grade, route_type, status) VALUES
      ('draft', 'kenting', '草稿', '5.12a', 'sport', 'draft'),
      ('other', 'other', '外地', '5.12a', 'sport', 'published');
  `)
  for (const area of kenting.areas) {
    db.prepare("INSERT INTO areas VALUES (?, 'kenting', ?)").run(area.id, area.name)
  }
  const insert =
    db.prepare(`INSERT INTO routes (id,crag_id,name,grade,route_type,description,area_id,status)
    VALUES (?, 'kenting', ?, ?, ?, ?, ?, ?)`)
  for (const r of kenting.routes) {
    insert.run(r.id, r.name, r.grade, r.type, r.description ?? null, r.areaId, r.status)
  }
  return {
    prepare: (sql: string) => ({
      bind: (...args: string[]) => ({
        all: async () => ({ results: db.prepare(sql).all(...args) }),
      }),
    }),
  } as unknown as D1Database
}

describe('推薦候選分層取樣', () => {
  const svc = new TextToSqlService(makeDb())
  const params = { crag_name: '墾丁', grade: '5.12', route_type: 'sport' }

  it('先完整篩選再取 20 條，四個子級都有且優先展示有名稱的路線', async () => {
    const rows = await svc.queryCandidates(params)
    expect(rows).toHaveLength(20)
    expect(
      rows.every(
        (r) => r.total_count === 34 && r.crag_id === 'kenting' && r.name && r.name !== '未命名'
      )
    ).toBe(true)
    for (const grade of ['5.12a', '5.12b', '5.12c', '5.12d']) {
      expect(rows.filter((r) => r.grade === grade)).toHaveLength(5)
    }
    expect(await svc.queryCandidates(params)).toEqual(rows)
  })

  it('精準限制岩區、難度與排除完攀後才計數', async () => {
    const criteria = { ...params, area_name: '陽光牆', grade: '5.12a', region: '南部' }
    const expected = kenting.routes.filter(
      (r) => r.grade === '5.12a' && r.areaId === 'sunshine-wall' && r.name !== '閃電'
    )
    const rows = await svc.queryCandidates(criteria, ['KT-SW-014'])
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.total_count === expected.length)).toBe(true)
    expect(rows.map((r) => r.id).sort()).toEqual(expected.map((r) => r.id).sort())
  })

  it.each([
    { crag_name: '墾' },
    { area_name: '無此岩區' },
    { region: '北部' },
    { route_type: 'trad' },
    { route_type: '無此類型' },
    { grade: '5.1' },
    { grade: '5.12-???' },
    { grade: undefined, grade_min: '???' },
  ])('找不到指定條件時不放寬 %j', async (overrides) => {
    expect(await svc.queryCandidates({ ...params, ...overrides })).toEqual([])
  })
})

import { buildParsedQueryFromClef } from '../../core/clef-router'
import { injectRouteLinks } from '../../core/documents'
import { llmGenerationNode } from '../../orchestrators/ai-graph/nodes/llm-generation'
import { textToSqlNode } from '../../orchestrators/ai-graph/nodes/text-to-sql'
import type { GraphState } from '../../orchestrators/ai-graph/state'
import { llmGenerationStep } from '../../orchestrators/pipeline/steps/llm-generation'
import { textToSqlStep } from '../../orchestrators/pipeline/steps/text-to-sql'
import type { PipelineContext } from '../../orchestrators/pipeline/types'

// 依事故當時的分類重播，只有分類結果及生成模型由測試替代。
it.each(['pipeline', 'graph'])('%s 從原句到回覆都保留墾丁 5.12，攔下模型錯誤否定', async (mode) => {
  const query = '推薦我墾丁可以爬什麼12的路線'
  const parsed = buildParsedQueryFromClef({ tool: { choice: 'hybrid' } }, query, ['墾丁'], [], [])
  if (parsed.kind !== 'ok') throw Error('分類失敗')
  const bad = '找不到符合條件的路線，最高只到 5.10a。'
  const ctx = {
    request: { query },
    env: { DB: makeDb(), AI: { run: async () => ({ response: bad }) } },
    llmProvider: { chat: async () => ({ content: bad }) },
    queryType: parsed.parsed.query_type,
    sqlParams: parsed.parsed.params,
    queryService: { injectRouteLinks },
    recentHistory: [],
    trace: {},
    tokenBreakdown: {},
    prompts: {},
    startTime: Date.now(),
    pipelineConfig: { llm_model: 'mock', chat_history_depth: 6, max_tokens_generation: 800 },
  } as unknown as PipelineContext
  if (mode === 'pipeline') {
    await textToSqlStep.execute(ctx)
    await llmGenerationStep.execute(ctx)
  } else {
    const state = ctx as unknown as GraphState
    Object.assign(state, await textToSqlNode(state))
    Object.assign(state, await llmGenerationNode(state))
  }
  expect(ctx.sqlContext).toContain('共 34 條')
  expect(ctx.sqlCandidates).toHaveLength(20)
  expect(ctx.answer).not.toContain('5.10a')
  expect(ctx.sources).toHaveLength(4)
  for (const grade of ['5.12a', '5.12b', '5.12c', '5.12d']) expect(ctx.answer).toContain(grade)
  for (const source of ctx.sources ?? []) {
    const route = kenting.routes.find((r) => r.id === source.id)
    expect(route?.grade).toMatch(/^5\.12[a-d]$/)
    expect(ctx.answer).toContain('/crag/kenting/route/' + source.id)
  }
})

it('龍洞 5.11 從首輪到用盡，每批只推薦同類型、不重複且難度明確的路線', async () => {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`
    CREATE TABLE crags(id,name);
    INSERT INTO crags VALUES ('longdong','龍洞');
    CREATE TABLE areas(id,crag_id,name);
    CREATE TABLE routes(id,crag_id,name,grade,route_type,description,tips,bolt_count,height,status,area_id);
  `)
  const stmt = sqlite.prepare("INSERT INTO routes VALUES (?,'longdong',?,?,?,?,?,?,?,?,?)")
  for (const r of longdong.routes)
    stmt.run(
      r.id,
      r.name,
      r.grade,
      r.type,
      r.description ?? null,
      r.tips ?? null,
      r.boltCount ?? null,
      r.length ?? null,
      r.status,
      r.areaId ?? null
    )
  const service = new TextToSqlService({
    prepare: (sql: string) => ({
      bind: (...args: string[]) => ({
        all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
      }),
    }),
  } as unknown as D1Database)
  const params = { grade: '5.11', crag_name: '龍洞' }
  const seen = new Set<string>()
  for (let i = 0; i < 60; i++) {
    const candidates = await service.queryCandidates(params, [...seen])
    if (!candidates.length) break
    expect(candidates[0].total_count).toBe(126 - seen.size)
    const query = i ? '推薦其他5.11路線' : '推薦龍洞5.11路線'
    const raw = i
      ? { mode: 'alternatives' as const }
      : JSON.stringify(candidates.slice(0, 4).map((r) => r.id))
    const { rows, answer } = renderGradeSelection(raw, candidates, query)
    expect(new Set(rows.map((r) => r.route_type)).size).toBe(1)
    if (i < 3) {
      expect(rows.map((r) => r.grade)).toEqual(['5.11a', '5.11b', '5.11c', '5.11d'])
      expect(answer).toContain('4 條運攀')
      expect(answer).toContain('本批最長')
    }
    for (const r of rows) {
      expect(r.grade).toMatch(/^5\.11[a-d]$/)
      expect(r.description ?? '').not.toMatch(/難度未定|難度評級低於/)
      expect(seen.has(String(r.id))).toBe(false)
      seen.add(String(r.id))
    }
  }
  expect(seen.size).toBe(126)
  for (const type of ['trad', 'toprope']) {
    const candidates = await service.queryCandidates({ ...params, route_type: type })
    expect(candidates.length).toBeGreaterThan(0)
    expect(candidates.every((row) => row.route_type === type)).toBe(true)
    if (type === 'toprope')
      expect(renderGradeSelection('[]', candidates).answer).toContain('上方架繩')
  }
  sqlite.close()
})
