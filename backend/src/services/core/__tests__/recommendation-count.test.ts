import { describe, expect, it } from 'vitest'
import { applyGenerationTimeoutFallback } from '../../orchestrators/pipeline/generation-fallback'
import type { PipelineContext } from '../../orchestrators/pipeline/types'
import { buildHybridCandidateSources } from '../../orchestrators/pipeline/utils'
import {
  gradeSelectionPrompt,
  needsGradeSelection,
  renderGradeSelection,
} from '../../orchestrators/recommendation-candidates'
import { injectRouteLinks } from '../documents'
import { limitRouteRecommendations, requestedRecommendationCount } from '../recommendation-count'

const query = '我最高完攀 5.10d，推薦 3 條可以嘗試突破的路線'
const next = '我爬了斜陽跟新竹客家人，推薦墾丁下一條'
const rows = ['高檔快扣', '無名', '斜線', '秘密開關', '北風', '海浪'].map((name, i) => ({
  id: String(i + 1),
  name,
  grade: '5.1' + i + 'a',
  crag_id: 'longdong',
}))
const sources = buildHybridCandidateSources(rows)

describe('推薦條數', () => {
  it.each([
    [query, 3],
    [next, 1],
    ['再推薦一條', 1],
    ['我爬過 4 條，請推薦兩條', 2],
    ['推薦墾丁 12 的路線', undefined],
    ['推薦 5.12 的運攀', undefined],
    ['推薦 １２ 條路線', 12],
    ['推薦十二條路線', 12],
    ['再推荐三条', 3],
    ['Recommend 2 routes', 2],
    ['推薦第一條在哪？', undefined],
  ] as const)('%s', (text, count) => expect(requestedRecommendationCount(text)).toBe(count))
  it('沒有指定目標難度但有明確條數時，也從候選 ID 挑選', () => {
    expect(
      needsGradeSelection({ queryType: 'hybrid', sqlCandidates: rows, request: { query } })
    ).toBe(true)
    expect(gradeSelectionPrompt(query)).toContain('最多 3 條')
    expect(
      renderGradeSelection('["4","4","1","fake","6","2"]', rows, query).rows.map((r) => r.id)
    ).toEqual(['4', '1', '6'])
  })
  it('同名候選依選取的 ID 產生各自的連結', () => {
    const same = rows.slice(0, 2).map((row) => ({ ...row, name: '同名' }))
    const { answer } = renderGradeSelection('["2","1"]', same, query)
    const linked = injectRouteLinks(answer, buildHybridCandidateSources(same))
    expect(linked.match(/\[\*\*同名\*\*\]\([^)]+\)/g)).toEqual([
      '[**同名**](/crag/longdong/route/2)',
      '[**同名**](/crag/longdong/route/1)',
    ])
  })
  it('模型失敗時不超額；候選不足時不補不符條件的路線', () => {
    expect(renderGradeSelection('[]', rows).rows).toHaveLength(4)
    expect(renderGradeSelection('格式錯誤', rows, next).rows).toHaveLength(1)
    expect(
      renderGradeSelection(
        '[]',
        rows.map((r) => ({ ...r, grade: '5.12a' })),
        query
      ).rows
    ).toHaveLength(3)
    const few = renderGradeSelection('["1","2"]', rows, query)
    expect(few.rows).toHaveLength(2)
    expect(few.answer).toContain('本次列出 2 條')
  })
  it('逾時的備援與來源也只展示要求的下一條', () => {
    const ctx = {
      queryType: 'hybrid',
      request: { query: next },
      sqlCandidates: rows,
      trace: {},
    } as unknown as PipelineContext
    applyGenerationTimeoutFallback(ctx)
    expect(ctx.sources).toHaveLength(1)
    expect(ctx.answer).toContain('共 1 條')
  })
  it('首選加其他三條只取三條，保留額外安全提醒、封閉警告與追問', () => {
    const original = [
      '首選 ⛰ 高檔快扣，難度等級：5.10d。',
      '- ⛰ 無名，5.10d。',
      '- 斜線，5.10d。',
      '- 秘密開關，5.10d。',
      '- 北風，已封閉。',
      '注意落石。',
      '---SUGGESTIONS---',
      '1. 海浪有多長？',
    ].join('\n')
    const linked = injectRouteLinks(original, sources)
    const answer = limitRouteRecommendations(linked, query, sources)
    expect(answer).toBe(
      linked
        .split('\n')
        .filter((line) => !line.includes('秘密開關'))
        .join('\n')
    )
    expect(limitRouteRecommendations(answer, query, sources)).toBe(answer)
    expect(limitRouteRecommendations(linked, '龍洞有哪些路線', sources)).toBe(linked)
    expect(limitRouteRecommendations(linked, '列出所有適合新手的路線', sources)).toBe(linked)
  })
})

it('明確偏好優先，不為了補齊子級換掉模型選中的裂隙路線', () => {
  const candidates = ['a', 'a', 'a', 'a', 'b', 'c', 'd'].map((letter, i) => ({
    id: String(i),
    name: '測試' + i,
    grade: '5.11' + letter,
    route_type: 'trad',
    description: i < 4 ? '裂隙' : '岩板',
  }))
  const result = renderGradeSelection('["0","1","2","3"]', candidates, '推薦龍洞 5.11 裂隙路線')
  expect(result.rows.map((r) => r.id)).toEqual(['0', '1', '2', '3'])
})
