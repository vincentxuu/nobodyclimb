import { describe, expect, it } from 'vitest'
import { extractRouteFilters } from '../../tools/parse-query'
import { buildFiltersFromParsed } from '../filters'
import { extractGradeFilter } from '../nlp'

describe('SQL 與向量搜尋共用目標難度', () => {
  it.each([
    ['推薦我墾丁可以爬什麼12的路線', { grade: '5.12' }, 120, 123],
    ['墾丁有什麼12可以爬', { grade: '5.12' }, 120, 123],
    ['12', { grade: '5.12' }, 120, 123],
    ['１２Ｂ', { grade: '5.12b' }, 121, 121],
    ['墾丁 12 以上的路線', { grade_min: '5.12' }, 120, 153],
    ['龍洞 5.11c 以下', { grade_max: '5.11c' }, 0, 112],
    ['我爬過5.10，想試12的路線', { grade: '5.12' }, 120, 123],
    ['我目前11c，想挑戰第一條12', { grade: '5.12' }, 120, 123],
    [
      '我的攀登程度約 5.11d，請推薦難度在 5.12a–5.12b 的路線',
      { grade_min: '5.12a', grade_max: '5.12b' },
      120,
      121,
    ],
    ['11c 到 5.12 的路線', { grade_min: '5.11c', grade_max: '5.12' }, 112, 123],
    ['推薦墾丁 12 的運動攀路線', { grade: '5.12', route_type: 'sport' }, 120, 123],
    ['龍洞 11 的傳統攀路線', { grade: '5.11', route_type: 'trad' }, 110, 113],
  ])('%s', async (query, params, low, high) => {
    expect(extractRouteFilters(query)).toEqual(params)
    const range = { $gte: low, $lte: high }
    expect(extractGradeFilter(query)).toEqual(range)
    const filter = await buildFiltersFromParsed({} as D1Database, {
      tool: 'search_routes',
      confidence: 1,
      params,
    })
    expect(filter.grade_numeric).toEqual(range)
  })
  it.each([
    '推薦墾丁 12 條路線',
    '龍洞 12 米以下',
    '墾丁 12/12 的路線',
    'V12 的路線',
    '不想爬12的路線',
    '12 顆快扣',
    '2026-12-12',
  ])('%s 不能當成目標難度', (query) => {
    expect(extractRouteFilters(query)).toEqual({})
    expect(extractGradeFilter(query)).toBeNull()
  })
})

describe('抱石風格詞不限制路線類型', () => {
  it.each([
    ['推薦墾丁 5.12 有抱石難關的路線', { grade: '5.12' }],
    ['推薦墾丁 5.12 抱石式的路線', { grade: '5.12' }],
    ['推薦墾丁 5.12 抱石風格的路線', { grade: '5.12' }],
    ['推薦墾丁 5.12 運動攀 有抱石難關', { grade: '5.12', route_type: 'sport' }],
    ['推薦 5.12 抱石路線', { grade: '5.12', route_type: 'boulder' }],
    ['推薦抱石路線', { route_type: 'boulder' }],
    ['V5 抱石', { route_type: 'boulder' }],
  ])('%s', (query, params) => {
    expect(extractRouteFilters(query)).toEqual(params)
  })
})
