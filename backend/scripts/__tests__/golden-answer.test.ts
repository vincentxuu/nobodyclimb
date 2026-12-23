import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AISource } from '@nobodyclimb/types'
import { expect, it } from 'vitest'
import { type GoldenExpectation, scoreGoldenAnswer } from '../lib/golden-answer'

type Fixture = GoldenExpectation & { id: string; ground_truth_answer: string }
const cases: Fixture[] = JSON.parse(
  readFileSync(join(__dirname, '../../tests/golden-test-set.json'), 'utf8')
).cases
const dir = join(__dirname, '../../../apps/web/src/data/crags')
const routes = new Map<string, AISource>()
for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
  const { crag, areas, routes: catalog } = JSON.parse(readFileSync(join(dir, file), 'utf8'))
  for (const r of catalog) {
    if (r.status !== 'published') continue
    const url = `/crag/${crag.id}/route/${r.id}`
    routes.set(url, {
      url,
      id: 'doc-' + r.id,
      type: 'route',
      score: 1,
      title: r.name,
      excerpt: r.description ?? '',
      latestVideoUrl: r.youtubeVideos?.[0],
      route_details: {
        grade: r.grade,
        route_type: r.type,
        crag_name: crag.name,
        area_name: areas.find((a: { id: string }) => a.id === r.areaId)?.name,
        length: r.length,
      },
    })
  }
}
function score(tc: Fixture, answer: string, sources: AISource[] = []) {
  return scoreGoldenAnswer(tc, answer, tc.expected_tool, sources, tc.expected_filters ?? {})
}
function sourcesFor(tc: Fixture) {
  return Array.from(
    tc.ground_truth_answer.matchAll(/\]\((\/crag\/[^)]+\/route\/[^)]+)\)/g),
    ([, url]) => {
      const source = routes.get(url)
      if (!source) throw new Error(url)
      return source
    }
  )
}
it('所有題目即使工具和篩選正確也不可只複述問題', () => {
  for (const tc of cases)
    expect(score(tc, tc.query + '。').reasons, tc.id).toContain('空白、複述題目或只回覆題目片段')
})
it.each(cases.filter((tc) => tc.route_rule))('$id 參考答案符合已發布路線、影片與題意', (tc) => {
  expect(score(tc, tc.ground_truth_answer, sourcesFor(tc)).reasons).toEqual([])
})
it('必要事實和查無資料的參考答案通過內容檢查', () => {
  for (const tc of cases.filter(
    (c) => !c.route_rule && (c.required_facts || c.expected_counts || c.expect_unknown)
  )) {
    const reasons = score(tc, tc.ground_truth_answer).reasons
    expect(
      reasons.filter((r) => !r.includes('來源')),
      tc.id
    ).toEqual([])
  }
})
it('數字不能來自 URL 或更長的數字', () => {
  const tc = cases.find((c) => c.id === 'GT-008')!
  for (const n of ['1616', '6160', '616.5', '[很多](/616)'])
    expect(score(tc, '龍洞共有' + n + '條路線').reasons).toContain('缺少必要事實 616')
})
it('同名路線需正確配對岩區，且兩個來源都須在前五名', () => {
  const tc = cases.find((c) => c.id === 'GT-101')!
  const [a, b] = sourcesFor(tc)
  const others = Array.from(routes.values())
    .filter((r) => r !== a && r !== b)
    .slice(0, 4)
  expect(score(tc, tc.ground_truth_answer, [a, ...others, b]).reasons).toContain(
    '前五筆來源缺少 GZ-ASSEMBLING-001'
  )
  expect(
    score(tc, tc.ground_truth_answer.replace('後門', '集合場'), [a, b]).reasons.join()
  ).toContain('未正確標示岩區')
  expect(
    score({ ...tc, must_not_source_ids: ['GZ-ASSEMBLING-001'] }, tc.ground_truth_answer, [
      a,
      b,
    ]).reasons.join()
  ).toContain('來源包含排除項目')
})
it('未記載難關時，不可自行補上或以占位文字代替', () => {
  const tc = cases.find((c) => c.id === 'GT-102')!
  for (const claim of ['難關在第三個固定點', '路線描述或比較說明', ''])
    expect(
      score(tc, tc.ground_truth_answer.replace('現有資料沒有記載難關位置', claim), sourcesFor(tc))
        .passed
    ).toBe(false)
})

it('同級的完攀路線須排除，僅嘗試且指定再挑戰的奇爬須保留', () => {
  const tc = cases.find((c) => c.id === 'GT-104')!
  const done = routes.get('/crag/kenting/route/KT-SW-011')!
  const sources = [...sourcesFor(tc), done]
  const again = tc.ground_truth_answer.replace(
    /- \[跳島戰術\].+/,
    `- [${done.title}](${done.url})（5.12b），運攀。`
  )
  expect(score(tc, again, sources).reasons.join()).toContain('推薦了應排除的路線')
  expect(score(tc, again.replace(/首選.+/, ''), sources).reasons.join()).toContain(
    'KT-SW-003：正文缺少指定路線'
  )
})

it('數量與對應岩場和難度綁定，對調仍然失敗', () => {
  const crags = cases.find((c) => c.id === 'GT-025')!
  const grades = cases.find((c) => c.id === 'GT-091')!
  for (const tc of [crags, grades]) expect(score(tc, tc.ground_truth_answer).passed).toBe(true)
  expect(
    score(crags, '龍洞 120 條、墾丁 616 條、壽山 107 條、德芙蘭 53 條、關子嶺 50 條').reasons
  ).toContain('龍洞 條數應為 616')
  expect(
    score(grades, grades.ground_truth_answer.replace('5.10 145、5.11 132', '5.10 132、5.11 145'))
      .reasons
  ).toContain('5.11 條數應為 132')
})
