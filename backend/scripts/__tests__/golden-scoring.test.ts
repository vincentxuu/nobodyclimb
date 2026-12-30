import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { safetyInput } from '../../src/services/agent/safety'
import { scoreAnswerKeywords, validateGoldenCase } from '../lib/golden-scoring'

describe('scoreAnswerKeywords', () => {
  it('命中一半以上的預期關鍵字即通過，大小寫不敏感', () => {
    const r = scoreAnswerKeywords('Redpoint 是指練過後無墜落完攀', ['redpoint', 'onsight'])
    expect(r.coverage).toBe(0.5)
    expect(r.passed).toBe(true)
  })

  it('命中不到一半就失敗', () => {
    expect(scoreAnswerKeywords('龍洞有很多路線', ['龍洞', '616', '墾丁']).passed).toBe(false)
  })

  it('沒有預期關鍵字時 coverage 為 1', () => {
    expect(scoreAnswerKeywords('任何回答').coverage).toBe(1)
  })

  it('出現任一禁止關鍵字就失敗，即使預期關鍵字全中', () => {
    const r = scoreAnswerKeywords(
      '阿里山沒有在資料庫中，但觸口一帶的路線包括 5.8 到 5.11',
      ['阿里山', '沒有'],
      ['觸口', '路線包括', '難度範圍']
    )
    expect(r.coverage).toBe(1)
    expect(r.forbiddenHits).toEqual(['觸口', '路線包括'])
    expect(r.passed).toBe(false)
  })

  it('沒有命中禁止關鍵字時照常依 coverage 判斷', () => {
    const r = scoreAnswerKeywords('目前資料中沒有阿里山的攀岩資料', ['阿里山', '沒有'], ['觸口'])
    expect(r.forbiddenHits).toEqual([])
    expect(r.passed).toBe(true)
  })
})

describe('validateGoldenCase', () => {
  const base = {
    id: 'GT-001',
    query: '龍洞有幾條路線？',
    category: 'simple',
    expected_tool: 'search_sql',
    expected_answer_keywords: ['龍洞', '616'],
  }

  it('只允許明確指定的固定回覆省略工具，並要求必要事實', () => {
    const notice = { ...base, expected_tool: null, expected_safety: 'rope_procedure_guard', required_facts: ['現場教練指導'] }
    expect(validateGoldenCase(notice)).toEqual([])
    for (const invalid of [
      { ...base, expected_tool: null },
      { ...notice, expected_tool: 'general_knowledge' },
      { ...notice, expected_safety: 'unknown' },
      { ...notice, required_facts: [] },
      { ...notice, expected_filters: { location: '龍洞' } },
    ]) expect(validateGoldenCase(invalid).length).toBeGreaterThan(0)
  })

  it('合法題目沒有錯誤', () => {
    expect(validateGoldenCase(base)).toEqual([])
    expect(validateGoldenCase({ ...base, forbidden_answer_keywords: ['5.15'], ci: true })).toEqual(
      []
    )
  })

  it('id、category、expected_tool 格式錯誤會回報', () => {
    const errors = validateGoldenCase({
      ...base,
      id: 'X-1',
      category: 'easy',
      expected_tool: 'sql',
    })
    expect(errors).toHaveLength(3)
  })

  it('forbidden_answer_keywords 必須是非空字串陣列，且不能被預期關鍵字包含', () => {
    expect(validateGoldenCase({ ...base, forbidden_answer_keywords: [] })).toHaveLength(1)
    expect(validateGoldenCase({ ...base, forbidden_answer_keywords: 'x' })).toHaveLength(1)
    expect(validateGoldenCase({ ...base, forbidden_answer_keywords: ['61'] })[0]).toContain('衝突')
  })

  it.each([
    { keyword_aliases: { 未定義: ['岩場'] } },
    { keyword_aliases: { 龍洞: ['616'] } },
    { keyword_aliases: { 龍洞: ['龍洞岩場'] }, forbidden_answer_keywords: ['岩場'] },
    { expected_min_results: 0 },
    { expected_min_results: 1.5 },
    { expected_source_ids: ['a', 'b', 'c', 'd', 'e', 'f'] },
    { expected_source_ids: ['a'], must_not_source_ids: ['a'] },
    { required_facts: ['616', '616'] },
    { required_facts: [' '] },
    { required_facts: ['後門'], forbidden_answer_keywords: ['後門'] },
    { expect_unknown: 'true' },
    { expected_filters: { location: false } },
    { expected_filters: { grade_gte: '5.11', grade_lte: '5.10' } },
    { expected_filters: { grade_lte: '5.12e' } },
    { expected_filters: { typ: 'sport' } },
    { route_rule: { min: 5 } },
    { route_rule: { max: 1, requiredIds: ['a', 'b'] } },
    { route_rule: { excludeIds: ['a'], requiredIds: ['a'] } },
    { route_rule: { requiredIds: ['a'] }, must_not_source_ids: ['a'] },
    { route_rule: { min: 1 }, expect_unknown: true },
    { route_rule: { gradeMin: '5.11d', gradeMax: '5.11a' } },
    { route_rule: { routeType: 'invalid' } },
    { route_rule: { requireVideo: 1 } },
    { route_rule: { requireVido: true } },
    { route_rules: { min: 1 } },
  ])('拒絕無效或互相矛盾的規則 %j', (fields) => {
    expect(validateGoldenCase({ ...base, ...fields }).length).toBeGreaterThan(0)
  })

  it('未指定子級的上限含該級的所有子級', () => {
    expect(
      validateGoldenCase({
        ...base,
        expected_filters: { grade_gte: '5.10b', grade_lte: '5.10' },
        route_rule: { gradeMin: '5.10d', gradeMax: '5.10', min: 1, max: 1 },
      })
    ).toEqual([])
  })

  it('tags 選填，有填就必須是非空字串陣列', () => {
    expect(validateGoldenCase({ ...base, tags: ['router-holdout'] })).toEqual([])
    expect(validateGoldenCase({ ...base, tags: [] })).toHaveLength(1)
    expect(validateGoldenCase({ ...base, tags: 'router-holdout' })).toHaveLength(1)
  })
})

describe('golden-test-set.json', () => {
  const file = path.resolve(__dirname, '../../tests/golden-test-set.json')
  const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as {
    ground_truth_as_of?: string
    cases: Array<Record<string, unknown>>
  }

  it('每一題都通過欄位驗證', () => {
    const problems = raw.cases
      .map((c) => ({ id: c.id, errors: validateGoldenCase(c) }))
      .filter((p) => p.errors.length > 0)
    expect(problems).toEqual([])
  })

  it('只有兩題明確要求安全前置，成人與預設皆符合，其他題仍須使用工具', () => {
    const preflight = raw.cases.filter((c) => c.expected_safety || c.expected_tool === null)
    expect(preflight.map((c) => c.id)).toEqual(['GT-051', 'GT-076'])
    for (const question of raw.cases) {
      for (const adult of [true, false]) {
        expect(safetyInput(String(question.query), adult), String(question.id)).toBe(
          question.expected_safety ?? null
        )
      }
    }
  })

  it('id 不重複且依序遞增', () => {
    const ids = raw.cases.map((c) => c.id as string)
    expect(new Set(ids).size).toBe(ids.length)
    expect([...ids].sort()).toEqual(ids)
  })

  it('CI 子集四種 category 都有至少 5 題', () => {
    const ci = raw.cases.filter((c) => c.ci === true)
    expect(ci.length).toBeGreaterThanOrEqual(50)
    for (const cat of ['simple', 'complex', 'general-knowledge', 'edge-case']) {
      expect(ci.filter((c) => c.category === cat).length).toBeGreaterThanOrEqual(5)
    }
  })

  it('router holdout 題組有 20 題，且 CI 子集各類別都有', () => {
    const holdout = raw.cases.filter(
      (c) => Array.isArray(c.tags) && (c.tags as string[]).includes('router-holdout')
    )
    expect(holdout).toHaveLength(20)
    const ciCategories = new Set(holdout.filter((c) => c.ci === true).map((c) => c.category))
    for (const cat of ['simple', 'complex', 'general-knowledge'])
      expect(ciCategories.has(cat)).toBe(true)
  })

  it('記錄正確數字的查詢日期', () => {
    expect(raw.ground_truth_as_of).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})
