/** 攀岩領域統一 schema 轉換層：難度系統、攀登類型等 domain-specific 轉換 */

/** YDS grade → sortable numeric（5.10a=100, 5.12d=123） */
export function gradeToNumeric(grade: string | null | undefined): number {
  if (!grade) return 0
  const match = grade.match(/5\.(\d+)([a-d])?/)
  if (!match) return 0
  return parseInt(match[1], 10) * 10 + (match[2] ? 'abcd'.indexOf(match[2]) : 0)
}

/** 回傳包含中心 grade ± spread 的 grade_numeric 範圍 */
export function gradeRange(center: number, spread: number): { $gte: number; $lte: number } {
  return { $gte: center - spread, $lte: center + spread }
}

// 「抱石難關」描述的是動作風格，運攀與傳攀路線也可能出現。
export const BOULDER_STYLE =
  /抱石\s*(?:型|式|風格|般)?(?:的)?\s*(?:難關|難點|動作|段落|段|起攀)|\bboulder(?:ing)?\s+(?:crux|move|sequence)\b/gi

const ROUTE_TYPES = [
  ['sport', /運動?攀|\bsport\b/i],
  ['trad', /傳統?攀|\btrad(?:itional)?\b/i],
  ['boulder', /抱石|\bboulder(?:ing)?\b/i],
  ['toprope', /上方架繩|上方確保|\btop[ -]?rope\b/i],
  ['mixed', /混合攀登|^混合$|\bmixed\b/i],
] as const

/** 解析明確的單一路線類型，多個類型並列時不限制成第一個。 */
export function parseRouteType(
  input: string
): 'sport' | 'trad' | 'boulder' | 'mixed' | 'toprope' | null {
  const text = input.replace(BOULDER_STYLE, ' ')
  const matches = ROUTE_TYPES.filter(([, pattern]) => pattern.test(text))
  return matches.length === 1 ? matches[0][0] : null
}
