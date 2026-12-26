import { describe, expect, it } from 'vitest'
import { countMatchedFilters } from '../lib/golden-filters'

const expected = { location: '龍洞', type: 'sport', grade_gte: '5.10a', grade_lte: '5.10d' }

describe('Golden 篩選欄位比對', () => {
  it('同時支援原先平面欄位、SQL 參數及 Vectorize 條件', () => {
    expect(countMatchedFilters(expected, expected)).toBe(4)
    expect(
      countMatchedFilters(expected, { crag_name: '龍洞', route_type: 'sport', grade: '5.10' })
    ).toBe(4)
    expect(
      countMatchedFilters(expected, {
        type: { $eq: 'route' },
        route_type: { $eq: 'sport' },
        crag_id: { $eq: 'longdong' },
        grade_numeric: { $gte: 100, $lte: 103 },
      })
    ).toBe(4)
    expect(countMatchedFilters(expected, { grade_min: '5.10a', grade_max: '5.10b' })).toBe(1)
    expect(countMatchedFilters({ grade_gte: '5.8' }, { grade_numeric: { $gte: 80 } })).toBe(1)
  })

  it('岩區可回溯岩場；不可把多岩場、衝突條件算成單一岩場', () => {
    expect(countMatchedFilters(expected, { area_id: { $eq: 'clocktower' } })).toBe(1)
    expect(countMatchedFilters(expected, { crag_id: { $in: ['longdong'] } })).toBe(1)
    expect(countMatchedFilters(expected, { crag_id: { $in: ['longdong', 'kenting'] } })).toBe(0)
    expect(
      countMatchedFilters(expected, { crag_id: 'longdong', area_id: { $eq: 'ultimate-wall' } })
    ).toBe(0)
  })

  it('不能把文件種類、空條件、格式錯誤或邊界相近視為命中', () => {
    expect(
      countMatchedFilters(expected, {
        type: { $eq: 'route' },
        grade_numeric: { $gte: 99, $lte: 104 },
      })
    ).toBe(0)
    expect(
      countMatchedFilters(expected, { type: 'sport', route_type: { $in: ['trad', 'sport'] } })
    ).toBe(0)
    expect(countMatchedFilters(expected, { grade_min: '5.10?', grade_max: '5.10da' })).toBe(0)
    expect(countMatchedFilters(expected, {})).toBe(0)
  })
})
