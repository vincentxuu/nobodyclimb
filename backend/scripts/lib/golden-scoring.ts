/**
 * Golden 題目的關鍵字評分與題庫驗證（evaluate-rag.ts 與單元測試共用）
 *
 * - expected_answer_keywords：回答至少要命中一半（大小寫不敏感）
 * - forbidden_answer_keywords：回答出現任一個就算失敗，用來抓「資料庫沒有卻編出答案」
 *   （例如問阿里山卻回了路線名稱、難度範圍）
 */

export const GOLDEN_CATEGORIES = ['simple', 'complex', 'general-knowledge', 'edge-case'] as const
export const GOLDEN_TOOLS = [
  'search_routes',
  'search_crags',
  'general_knowledge',
  'search_sql',
  'hybrid',
] as const

/** 關鍵字命中率門檻：命中 >= 一半才算通過 */
export const KEYWORD_PASS_RATIO = 0.5

export interface KeywordScore {
  /** 命中比例（沒有預期關鍵字時為 1） */
  coverage: number
  /** 回答中出現的禁止關鍵字（原始寫法） */
  forbiddenHits: string[]
  passed: boolean
}

export function scoreAnswerKeywords(
  answer: string,
  expected: string[] = [],
  forbidden: string[] = []
): KeywordScore {
  const text = answer.toLowerCase()
  const hits = expected.filter((kw) => text.includes(kw.toLowerCase())).length
  const coverage = expected.length > 0 ? hits / expected.length : 1
  const forbiddenHits = forbidden.filter((kw) => kw.trim() && text.includes(kw.toLowerCase()))
  return {
    coverage,
    forbiddenHits,
    passed: coverage >= KEYWORD_PASS_RATIO && forbiddenHits.length === 0,
  }
}

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === 'string' && s.trim().length > 0)

/** 檢查單一題目欄位，回傳錯誤訊息（空陣列代表合法） */
export function validateGoldenCase(c: Record<string, unknown>): string[] {
  const errors: string[] = []
  if (typeof c.id !== 'string' || !/^GT-\d{3}$/.test(c.id)) errors.push('id 必須是 GT-NNN')
  if (typeof c.query !== 'string' || !c.query.trim()) errors.push('query 不可為空')
  if (!GOLDEN_CATEGORIES.includes(c.category as (typeof GOLDEN_CATEGORIES)[number])) {
    errors.push(`category 不合法：${String(c.category)}`)
  }
  if (!GOLDEN_TOOLS.includes(c.expected_tool as (typeof GOLDEN_TOOLS)[number])) {
    errors.push(`expected_tool 不合法：${String(c.expected_tool)}`)
  }
  if (!isStringArray(c.expected_answer_keywords) || c.expected_answer_keywords.length === 0) {
    errors.push('expected_answer_keywords 必須是非空字串陣列')
  }
  if (c.forbidden_answer_keywords !== undefined) {
    if (!isStringArray(c.forbidden_answer_keywords) || c.forbidden_answer_keywords.length === 0) {
      errors.push('forbidden_answer_keywords 必須是非空字串陣列')
    } else if (isStringArray(c.expected_answer_keywords)) {
      const expected = c.expected_answer_keywords.map((k) => k.toLowerCase())
      const overlap = c.forbidden_answer_keywords.filter((k) =>
        expected.some((e) => e.includes(k.toLowerCase()))
      )
      if (overlap.length > 0) {
        errors.push(`forbidden_answer_keywords 與預期關鍵字衝突：${overlap.join('、')}`)
      }
    }
  }
  if (c.ci !== undefined && typeof c.ci !== 'boolean') errors.push('ci 必須是 boolean')
  if (c.tags !== undefined && (!isStringArray(c.tags) || c.tags.length === 0)) {
    errors.push('tags 必須是非空字串陣列')
  }
  if (c.ground_truth_answer !== undefined && typeof c.ground_truth_answer !== 'string') {
    errors.push('ground_truth_answer 必須是字串')
  }
  if (
    c.expected_filters !== undefined &&
    c.expected_filters !== null &&
    (typeof c.expected_filters !== 'object' || Array.isArray(c.expected_filters))
  ) {
    errors.push('expected_filters 必須是物件或 null')
  }
  return errors
}
