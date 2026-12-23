import type { AIDocument, AIDocumentMetadata } from '../../types'
import { gradeToNumeric } from './climbing-schema'

export function routeMetadata(doc: Pick<AIDocument, 'metadata'>): AIDocumentMetadata {
  try {
    return JSON.parse(doc.metadata ?? '{}') ?? {}
  } catch {
    return {}
  }
}

export function routeGrade(meta: AIDocumentMetadata): number {
  return typeof meta.grade === 'string'
    ? gradeToNumeric(meta.grade.toLowerCase())
    : typeof meta.grade_numeric === 'number'
      ? meta.grade_numeric
      : 0
}

// 向量與全文結果合併後依文件重驗，避免全文搜尋帶回其他岩場或難度。
export function matchesRouteFilter(
  doc: Pick<AIDocument, 'type' | 'metadata' | 'source_id'>,
  filter: Record<string, unknown>
) {
  const type = filter.type as { $eq?: string } | undefined
  if (type?.$eq && type.$eq !== doc.type) return false
  const grade = filter.grade_numeric as { $gte?: number; $lte?: number } | undefined
  if (doc.type !== 'route' && (grade || filter.route_type || filter.area_id)) return false
  const meta = routeMetadata(doc)
  if (doc.type === 'crag') meta.crag_id = doc.source_id
  for (const key of ['crag_id', 'area_id', 'region', 'route_type'] as const) {
    const condition = filter[key] as { $eq?: string; $in?: string[] } | undefined
    if (condition?.$eq && condition.$eq !== meta[key]) return false
    if (condition?.$in && !condition.$in.includes(meta[key] ?? '')) return false
  }
  if (!grade) return true
  const value = routeGrade(meta)
  if (!value || value < (grade.$gte ?? 0) || value > (grade.$lte ?? Infinity)) return false
  // 5.12 與 5.12a 的數值相同，只有數值無法證明精確的字母級數。
  if (grade.$gte === grade.$lte && value >= 100 && !/^5\.\d+[a-d]$/i.test(meta.grade ?? ''))
    return false
  return true
}

export function filterRouteDocuments(
  documents: Map<string, AIDocument>,
  filter: Record<string, unknown>
) {
  if (
    !filter.grade_numeric &&
    !filter.route_type &&
    !filter.crag_id &&
    !filter.area_id &&
    !filter.region
  )
    return
  for (const [id, doc] of documents) {
    if (!matchesRouteFilter(doc, filter)) documents.delete(id)
  }
}
