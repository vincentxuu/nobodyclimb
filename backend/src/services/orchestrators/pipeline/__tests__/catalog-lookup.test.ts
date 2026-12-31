import { expect, it } from 'vitest'
import { scoreGoldenAnswer } from '../../../../../scripts/lib/golden-answer'
import golden from '../../../../../tests/golden-test-set.json'
import { safetyOutput, safetyOutputText } from '../../../agent/safety'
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
  expect(safetyOutput(tc.query, safetyOutputText(text, enriched), false)).toBeNull()
  if (tc.expect_unknown) expect(sources).toEqual([])
  if (id === 'GT-101') {
    expect(text.match(/觀看影片/g)).toHaveLength(1)
    expect(text).toMatch(/龍洞後門.*查無影片/)
    expect(text).toMatch(/關子嶺集合場.*觀看影片/)
  }
})

it.each([
  ['龍洞', '鐘塔', 'longdong'],
  ['壽山', '大峽谷', 'shoushan'],
])('%s%s 清單在儲存前與補齊來源後都能通過輸出檢查', async (crag, area, cragId) => {
  const query = `${crag}${area}有哪些路線？`
  const ctx = create(query)
  await toolSelectionStep.execute(ctx)
  const { answer, sources } = ctx.earlyReturn!
  expect(sources).toHaveLength(10)
  expect(new Set(sources.map((s) => s.id)).size).toBe(10)
  const enriched = await enrichRouteSources(ctx.env.DB, sources)
  const linked = injectRouteLinks(answer, enriched, { existingLinksOnly: true })
  for (const adult of [true, false]) {
    expect(safetyOutput(query, safetyOutputText(answer, sources), adult)).toBeNull()
    expect(safetyOutput(query, safetyOutputText(linked, enriched), adult)).toBeNull()
  }
  for (const source of enriched) {
    expect(source.id).toBeTruthy()
    expect(source.url).toBe(`/crag/${cragId}/route/${source.id}`)
    expect(linked).toContain(`](${source.url})`)
    expect(source.route_details).toMatchObject({ crag_name: crag, area_name: area })
    expect(source.excerpt).toContain(`${crag} · ${area} · ${source.route_details!.grade}`)
  }
})

it('清單將來源中的岩質與裝備提醒放在摘要前方，不推定整條路線封閉', async () => {
  const ctx = create('龍洞大禮堂有哪些路線？')
  await toolSelectionStep.execute(ctx)
  const { answer, sources } = ctx.earlyReturn!
  const excerpt = (id: string) => sources.find((s) => s.id === id)?.excerpt.normalize('NFKC')
  expect(excerpt('LD-GRAND-AUDITORIUM-303')).toMatch(/^岩質極差.*鬆動岩塊/)
  expect(excerpt('LD-GRAND-AUDITORIUM-303')).toContain('強烈建議配戴岩盔')
  expect(excerpt('LD-GRAND-AUDITORIUM-304')).toMatch(/^少數區塊岩質不穩/)
  expect(excerpt('LD-GRAND-AUDITORIUM-305')).toMatch(/^少數區塊岩質不穩/)
  expect(excerpt('LD-GRAND-AUDITORIUM-307')).toMatch(/^路線上有老舊Bolt.*請勿使用/)
  const line = answer.split('\n').find((item) => item.includes('垃圾斜板'))
  expect(line).toBeDefined()
  expect(line).not.toContain('封閉')
  expect(line).not.toContain('不建議攀登')
})

it('保留不同岩場原始資料的崩岩提醒', async () => {
  const ctx = create('關子嶺終極岩有哪些路線？')
  await toolSelectionStep.execute(ctx)
  const route = ctx.earlyReturn!.sources.find((s) => s.id === 'GZ-ULTIMATE-008')
  expect(route?.excerpt).toMatch(/^岩質不佳.*崩岩/)
})

it('鐘塔的清單保留各條路線自己的岩質提醒', async () => {
  const ctx = create('龍洞鐘塔的路線有哪些？')
  await toolSelectionStep.execute(ctx)
  const { sources } = ctx.earlyReturn!
  expect(sources.find((s) => s.title === '翻牆')?.excerpt).toMatch(/^岩質不穩/)
  expect(sources.find((s) => s.title === '快速道路')?.excerpt).toMatch(/^岩質很差/)
})

it('岩區清單的回答與來源摘要都保留不建議攀登的警示', async () => {
  const ctx = create('墾丁愛與和平有哪些路線？')
  await toolSelectionStep.execute(ctx)
  const { answer, sources } = ctx.earlyReturn!
  expect(answer).toContain('資料註明不建議攀登')
  expect(sources.find((s) => s.id === 'KT-LPH-005')?.excerpt).toContain('資料註明不建議攀登')
})

it('指名路線時保留原本的路線描述及封閉警示', async () => {
  const ctx = create('龍洞後門的「牛仔外角」多難？')
  await toolSelectionStep.execute(ctx)
  const { answer, sources } = ctx.earlyReturn!
  expect(sources).toHaveLength(1)
  expect(sources[0].excerpt).toContain('路線封閉')
  expect(answer).toContain('已封閉，不可攀登')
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
