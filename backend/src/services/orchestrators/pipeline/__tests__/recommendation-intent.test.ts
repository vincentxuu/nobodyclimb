import { expect, it } from 'vitest'
import { scoreGoldenAnswer } from '../../../../../scripts/lib/golden-answer'
import golden from '../../../../../tests/golden-test-set.json'
import { enrichRouteSources } from '../../../core/route-details'
import { applyGenerationTimeoutFallback } from '../generation-fallback'
import { structuredRequest } from '../recommendation-intent'
import { llmGenerationStep } from '../steps/llm-generation'
import { textToSqlStep } from '../steps/text-to-sql'
import { toolSelectionStep } from '../steps/tool-selection'

import { create } from './catalog-fixture'

it.each([
  'GT-032',
  'GT-098',
  'GT-099',
  'GT-103',
  'GT-104',
  'GT-105',
])('%s 使用實際站內路線驗證分類、SQL 候選和空模型備援', async (id) => {
  const tc = golden.cases.find((c) => c.id === id)!
  const ctx = create(tc.query)
  await toolSelectionStep.execute(ctx)
  expect(ctx.queryType).toBe('hybrid')
  await textToSqlStep.execute(ctx)
  if (id === 'GT-104') {
    expect(ctx.climbed_route_ids?.sort()).toEqual(['KT-DAR-007', 'KT-SW-011'])
    expect(ctx.sqlCandidates?.[0].name).toBe('奇爬')
  }
  if (id === 'GT-103') {
    applyGenerationTimeoutFallback(ctx)
    expect(ctx.answer).toContain('牛仔外角已封閉')
  }
  await llmGenerationStep.execute(ctx)
  for (const source of ctx.sources ?? []) expect(ctx.context).toContain(source.id)
  expect(ctx.context).toContain(ctx.sqlContext)
  const sources = await enrichRouteSources(ctx.env.DB, ctx.sources ?? [])
  const result = scoreGoldenAnswer(
    tc,
    ctx.answer ?? '',
    ctx.parsedQuery?.tool ?? '',
    sources,
    ctx.sqlParams ?? {}
  )
  expect(result.reasons, ctx.answer).toEqual([])
})
it.each(['GT-043', 'GT-106'])('%s 指定有影片，不能只選一般推薦候選', async (id) => {
  const ctx = create(golden.cases.find((c) => c.id === id)!.query)
  await toolSelectionStep.execute(ctx)
  expect(ctx.sqlTemplate).toBe('ROUTES_WITH_VIDEOS')
  expect(ctx.sqlParams).toMatchObject({
    grade: '5.10',
    crag_name: '龍洞',
    ...(id === 'GT-106' ? { limit: 2, route_type: 'sport' } : {}),
  })
})
it('個人查詢、指定類似路線保留原流程', () => {
  expect(structuredRequest('我完攀過哪些路線？')).toBe(false)
  expect(structuredRequest('我剛爬完結婚路線，推薦類似的')).toBe(false)
})

it('沒有完攀紀錄與尚未完攀都不能當成已完成，明示難度優先', async () => {
  const ctx = create('我沒有完攀紀錄，奇爬尚未完攀，請推薦墾丁兩條 5.12b 運攀路線')
  await toolSelectionStep.execute(ctx)
  expect(ctx.sqlParams).toMatchObject({ crag_name: '墾丁', grade: '5.12b', route_type: 'sport' })
  expect(ctx.climbed_route_ids ?? []).toEqual([])
  expect(ctx.recommendationIntent?.notice).not.toContain('以你完攀')
})

it('模型只選一條或重複同一 ID，符合條件的候選充足時仍應補足指定條數', async () => {
  const ctx = create('我最高完攀 5.11c，推薦 3 條可以突破的路線')
  await toolSelectionStep.execute(ctx)
  expect(ctx.sqlParams).toMatchObject({ grade_min: '5.11d', grade_max: '5.12a' })
  await textToSqlStep.execute(ctx)
  const id = ctx.sqlCandidates?.[0].id
  Object.assign(ctx.env, { AI: { run: async () => ({ response: JSON.stringify([id, id]) }) } })
  await llmGenerationStep.execute(ctx)
  expect(new Set(ctx.sources?.map((s) => s.id)).size).toBe(3)
})

it('同時提供最高難度和完攀路線時，保留兩個條件', async () => {
  const ctx = create('我最高完攀 5.12b，也爬過奇爬，推薦墾丁下一條突破路線')
  await toolSelectionStep.execute(ctx)
  expect(ctx.sqlParams).toMatchObject({ grade_min: '5.12c', grade_max: '5.12d' })
  expect(ctx.climbed_route_ids).toHaveLength(1)
})
