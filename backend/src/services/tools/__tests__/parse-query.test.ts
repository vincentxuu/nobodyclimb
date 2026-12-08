import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { inferSqlQuery } from '../parse-query'

// 岩場 / 區域名稱：正式站從 D1 讀，這裡取 apps/web/src/data/crags 的子集，足以涵蓋題庫
const CRAGS = ['龍洞', '德芙蘭', '關子嶺', '墾丁', '壽山']
const AREAS = ['校門口', '鐘塔', '長巷', '音樂廳', '大禮堂', '第一洞', '第二洞', '黃金谷', '後門']

type GoldenCase = { id: string; query: string; expected_tool: string }
const golden = (
  JSON.parse(
    readFileSync(new URL('../../../../tests/golden-test-set.json', import.meta.url), 'utf8')
  ) as { cases: GoldenCase[] }
).cases

describe('題庫標籤與 inferSqlQuery regex 一致', () => {
  it('標成 search_routes 的題目不會被 regex 改送 search_sql', () => {
    const overridden = golden
      .filter((c) => c.expected_tool === 'search_routes')
      .filter((c) => inferSqlQuery(c.query, CRAGS, AREAS) !== null)
      .map((c) => `${c.id} ${c.query}`)
    expect(overridden).toEqual([])
  })

  it('岩場內依難度 / 類型列路線的題目標成 search_sql', () => {
    for (const id of ['GT-001', 'GT-006', 'GT-010', 'GT-012', 'GT-019']) {
      const c = golden.find((g) => g.id === id)
      expect(c?.expected_tool, id).toBe('search_sql')
      expect(inferSqlQuery(c!.query, CRAGS, AREAS)?.template, id).toBe('LIST_ROUTES_BY_CRITERIA')
    }
  })
})

describe('inferSqlQuery 參數', () => {
  it('單一難度用 grade 前綴比對', () => {
    expect(inferSqlQuery('龍洞有哪些 5.10 的路線？', CRAGS, AREAS)).toEqual({
      template: 'LIST_ROUTES_BY_CRITERIA',
      params: { crag_name: '龍洞', grade: '5.10' },
    })
  })

  // 「以上 / 以下」的 grade_min / grade_max 見 domain/__tests__/text-to-sql-counts.test.ts
  it('「5.11 到 5.12」轉成 grade_min + grade_max（數值比較，5.12 上限含 5.12a–d）', () => {
    expect(inferSqlQuery('墾丁 5.11 到 5.12 的路線有哪些？', CRAGS, AREAS)).toEqual({
      template: 'LIST_ROUTES_BY_CRITERIA',
      params: { crag_name: '墾丁', grade_min: '5.11', grade_max: '5.12' },
    })
  })

  it('問到岩場區域時不覆寫（SQL 模板沒有區域篩選，交給 search_routes）', () => {
    expect(inferSqlQuery('龍洞校門口有什麼路線？', CRAGS, AREAS)).toBeNull()
  })

  it('沒指定難度 / 類型的整個岩場清單仍走 GRADE_DISTRIBUTION', () => {
    expect(inferSqlQuery('龍洞有哪些路線？', CRAGS, AREAS)?.template).toBe('GRADE_DISTRIBUTION')
  })
})
