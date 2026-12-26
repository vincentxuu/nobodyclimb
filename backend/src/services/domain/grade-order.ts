// 難度排序（數值感知）與「最難 / 最簡單」排序意圖
//
// routes.grade 是 TEXT，`ORDER BY grade ASC` 走字典序：'5.10a' < '5.13a' < '5.6' < '5.9'。
// 壽山「最難的路線」（GT-078）因此拿到前 10 筆是 5.10a / 5.10b，模型就回答最難是 5.10b，
// 實際最難是 Y2K出差 5.13a。這裡把「5.」後面的數字轉成整數排，再排字尾 a-d；
// 非 YDS（V5、5.??、NULL）一律放最後。

export type GradeSort = 'asc' | 'desc'

export function gradeOrderSql(col: string, dir: GradeSort = 'asc'): string {
  const isYds = `(${col} LIKE '5.%' AND substr(${col}, 3, 1) BETWEEN '0' AND '9')`
  const major = `CAST(substr(${col}, 3) AS INTEGER)`
  const letter = `lower(substr(${col}, 3 + length(CAST(${major} AS TEXT)), 1))`
  const d = dir === 'desc' ? 'DESC' : 'ASC'
  return `CASE WHEN ${isYds} THEN 0 ELSE 1 END ASC, ${major} ${d}, ${letter} ${d}`
}

// 從使用者問題判斷要依難度由高到低或由低到高（「最難」「最簡單」）
const HARDEST_PATTERN = /最難|最硬|最高難度|難度最高|最高的難度|最具挑戰|最難爬|hardest/i
const EASIEST_PATTERN = /最簡單|最容易|最好爬|難度最低|最低難度|最入門|easiest/i

export function inferGradeSort(query: string | null | undefined): GradeSort | undefined {
  if (typeof query !== 'string') return undefined
  if (HARDEST_PATTERN.test(query)) return 'desc'
  if (EASIEST_PATTERN.test(query)) return 'asc'
  return undefined
}

export function normalizeGradeSort(value: unknown): GradeSort {
  if (typeof value !== 'string') return 'asc'
  const v = value.trim().toLowerCase()
  return v === 'desc' || v === 'grade_desc' || v === 'hardest' ? 'desc' : 'asc'
}

const LIST_TEMPLATES_WITH_SORT = new Set([
  'LIST_ROUTES_BY_CRITERIA',
  'LIST_ROUTES_AT_GRADE',
  'ROUTES_WITH_VIDEOS',
])
// 問「哪一條路線」而被分到分佈 / 單條查詢模板時，要改成清單才拿得到路線名稱
const ASKS_FOR_ROUTE = /哪一?條|哪些路線|路線/
const REROUTABLE_TEMPLATES = new Set(['GRADE_DISTRIBUTION', 'ROUTE_INFO_LOOKUP'])

// 「X 最難 / 最簡單的路線」：清單模板帶上難度排序方向；
// 被分到 GRADE_DISTRIBUTION / 沒有路線名稱的 ROUTE_INFO_LOOKUP 時改走 LIST_ROUTES_BY_CRITERIA。
// 在 text-to-sql 執行端做，不依賴 tool-selection 模型有沒有填 sort。
export function applyGradeSortIntent(
  template: string,
  params: Record<string, unknown>,
  query: string | null | undefined
): { template: string; params: Record<string, unknown> } {
  const sort = inferGradeSort(query)
  if (!sort) return { template, params }
  if (LIST_TEMPLATES_WITH_SORT.has(template)) {
    return { template, params: params.sort ? params : { ...params, sort } }
  }
  if (
    REROUTABLE_TEMPLATES.has(template) &&
    !params.route_name &&
    (params.crag_name || params.crag_id) &&
    ASKS_FOR_ROUTE.test(query ?? '')
  ) {
    return { template: 'LIST_ROUTES_BY_CRITERIA', params: { ...params, sort } }
  }
  return { template, params }
}
