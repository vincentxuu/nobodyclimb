import type { AISearchRequest, ParsedQuery } from '../../types'
import { parseRouteType } from './climbing-schema'
import { parseYdsFilter, ydsNumericRange } from './yds-filter'

// 建立 Vectorize metadata 過濾條件（search API 用）
export function buildFilter(request: AISearchRequest): Record<string, unknown> {
  const filter: Record<string, unknown> = {}

  if (request.type) {
    filter['type'] = { $eq: request.type }
  }
  if (request.filters?.crag_id) {
    filter['crag_id'] = { $eq: request.filters.crag_id }
  }
  if (request.filters?.route_type) {
    filter['route_type'] = { $eq: request.filters.route_type }
  }
  if (request.filters?.grade_min !== undefined || request.filters?.grade_max !== undefined) {
    const gradeFilter: Record<string, number> = {}
    if (request.filters?.grade_min !== undefined) {
      gradeFilter['$gte'] = request.filters.grade_min
    }
    if (request.filters?.grade_max !== undefined) {
      gradeFilter['$lte'] = request.filters.grade_max
    }
    filter['grade_numeric'] = gradeFilter
  }

  return filter
}

// 將 ParsedQuery.params 轉換成 Vectorize metadata filter
// 需要 DB 查詢將名稱解析為 ID
export async function buildFiltersFromParsed(
  db: D1Database,
  parsed: ParsedQuery
): Promise<Record<string, unknown>> {
  const filter: Record<string, unknown> = {}
  const { params, tool } = parsed

  // 根據工具類型設定 type 過濾
  if (tool === 'search_routes') {
    filter['type'] = { $eq: 'route' }
  } else if (tool === 'search_crags') {
    filter['type'] = { $eq: 'crag' }
  }

  // 指定岩場時，岩區也必須屬於該岩場。查無 ID 不能讓查詢退化成全站搜尋。
  let cragId: string | undefined
  if (params.crag_name) {
    const crag = await db
      .prepare('SELECT id FROM crags WHERE name = ? LIMIT 1')
      .bind(params.crag_name)
      .first<{ id: string }>()
    cragId = crag?.id
    if (cragId || tool === 'search_routes') filter.crag_id = { $eq: cragId ?? '__unresolved__' }
  }
  if (params.area_name) {
    const area = await db
      .prepare('SELECT id FROM areas WHERE name = ? AND (? IS NULL OR crag_id = ?) LIMIT 1')
      .bind(params.area_name, cragId ?? null, cragId ?? null)
      .first<{ id: string }>()
    if (area || tool === 'search_routes') filter.area_id = { $eq: area?.id ?? '__unresolved__' }
  }

  // 解析地區
  if (params.region && !filter['area_id'] && !filter['crag_id']) {
    filter['region'] = { $eq: params.region }
  }

  if (tool !== 'search_crags' && typeof params.route_type === 'string') {
    const type = parseRouteType(params.route_type)
    if (type) filter['route_type'] = { $eq: type }
  }

  // Clef 以 grade_min / grade_max 表示區間，LLM 也可能直接傳 grade 字串。
  const grade = typeof params.grade === 'string' ? parseYdsFilter(params.grade) : {}
  if ('grade_min' in params && typeof params.grade_min === 'string')
    grade.grade_min = parseYdsFilter(params.grade_min).grade
  if ('grade_max' in params && typeof params.grade_max === 'string')
    grade.grade_max = parseYdsFilter(params.grade_max).grade
  const range = ydsNumericRange(grade)
  if (range) filter['grade_numeric'] = range

  return filter
}
