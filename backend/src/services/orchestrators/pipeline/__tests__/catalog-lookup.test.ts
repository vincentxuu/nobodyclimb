import { expect, it } from 'vitest'
import { scoreGoldenAnswer } from '../../../../../scripts/lib/golden-answer'
import golden from '../../../../../tests/golden-test-set.json'
import { injectRouteLinks } from '../../../core/documents'
import { enrichRouteSources } from '../../../core/route-details'
import { answerFromCatalog } from '../catalog-lookup'
import { toolSelectionStep } from '../steps/tool-selection'
import { create } from './catalog-fixture'

it.each([
  'GT-005',
  'GT-016',
  'GT-021',
  'GT-024',
  'GT-056',
  'GT-057',
  'GT-058',
  'GT-059',
  'GT-061',
  'GT-062',
  'GT-063',
  'GT-065',
  'GT-066',
  'GT-083',
  'GT-101',
  'GT-102',
])('%s 依站內資料回答，未知地點不補無關岩場', async (id) => {
  const tc = golden.cases.find((c) => c.id === id)!
  const ctx = create(tc.query)
  await toolSelectionStep.execute(ctx)
  const { answer, sources } = ctx.earlyReturn!
  const trace = ctx.trace.query_parsing as { tool: string; params: Record<string, string> }
  const enriched = await enrichRouteSources(ctx.env.DB, sources)
  const text = injectRouteLinks(answer, enriched, { existingLinksOnly: true })
  expect(scoreGoldenAnswer(tc, text, trace.tool, enriched, trace.params).reasons, text).toEqual([])
  if (tc.expect_unknown) expect(sources).toEqual([])
  if (id === 'GT-101') {
    expect(text.match(/觀看影片/g)).toHaveLength(1)
    expect(text).toMatch(/龍洞後門.*查無影片/)
    expect(text).toMatch(/關子嶺集合場.*觀看影片/)
  }
})
it.each([
  '太魯閣的「天天天藍」路線在哪？',
  '龍洞未知區的「鳥巢」難度？',
  '龍洞鐘塔和後門的「鳥巢」難度？',
  '「八字結」的難度？',
  '運攀有哪些路線？',
  '各岩場有 5.10 以上的路線嗎？',
  '什麼是岩場？',
  '龍洞有 5.15 的路線嗎？有的話推薦一條',
  '龍洞鐘塔有哪些 5.10 路線？',
  '我想找南部的岩場，難度在 5.10 左右，有推薦嗎？',
  '推薦和「鳥巢」類似的路線',
  '「鳥巢」是誰首攀的？',
])('需要額外條件或判斷的問題保留原流程 %s', async (query) => {
  const ctx = create(query)
  ctx.preloadedCrags = [{ id: 'longdong', name: '龍洞', region: '北部' }]
  ctx.preloadedAreas = [{ id: 'clocktower', name: '鐘塔' }]
  expect(await answerFromCatalog(ctx, query)).toBe(false)
})
