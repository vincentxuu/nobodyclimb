import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gradeToNumeric } from '../../src/services/core/climbing-schema'

// 題庫用岩場中文名，Vectorize 只留下岩場或岩區 ID。沿用同版岩場快照，不依題目推測。
const cragNames = new Map<string, string>()
const areaCrags = new Map<string, string | null>()
const directory = join(__dirname, '../../../apps/web/src/data/crags')
for (const file of readdirSync(directory).filter((file) => file.endsWith('.json'))) {
  const { crag, areas } = JSON.parse(readFileSync(join(directory, file), 'utf8'))
  cragNames.set(crag.id, crag.name)
  for (const { id } of areas) {
    areaCrags.set(id, areaCrags.has(id) ? null : crag.name)
  }
}

// 題庫指定單一值；多岩場或多類型聯集不可算成正確限制。
function single(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value
  const filter = value as Record<string, unknown>
  if (Array.isArray(filter.$in)) return filter.$in.length === 1 ? filter.$in[0] : undefined
  return filter.$eq
}

function cragName(value: unknown) {
  const name = single(value)
  return typeof name === 'string' ? (cragNames.get(name) ?? name) : undefined
}

function bound(value: unknown, upper: boolean): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string' || !/^5\.(?:\d|1[0-5])[a-d]?$/.test(value)) return undefined
  // 與 ydsNumericRange 一致，未指定子級的上限包含 a 到 d。
  return gradeToNumeric(value) + (upper && !/[a-d]$/.test(value) ? 3 : 0)
}

export function countMatchedFilters(
  expected: Record<string, string>,
  actual: Record<string, unknown>
): number {
  return Object.entries(expected).filter(([key, value]) => {
    if (!value) return false
    if (key === 'location') {
      const location = actual.crag_id ?? actual.crag_name ?? actual.location
      const area = single(actual.area_id)
      const areaCrag = typeof area === 'string' ? areaCrags.get(area) : undefined
      return (
        (location != null || areaCrag != null) &&
        (location == null || cragName(location) === cragName(value)) &&
        (actual.area_id == null || areaCrag === cragName(value))
      )
    }
    if (key === 'type') {
      // type=route 是文件種類，攀登類型取自 route_type。舊版平面欄位才直接用 type。
      return single(actual.route_type ?? actual.type) === value
    }
    if (key === 'grade_gte' || key === 'grade_lte') {
      const upper = key === 'grade_lte'
      const range = actual.grade_numeric
      const endpoint =
        range && typeof range === 'object'
          ? ((range as Record<string, unknown>)[upper ? '$lte' : '$gte'] ?? single(range))
          : (range ?? actual[key] ?? actual[upper ? 'grade_max' : 'grade_min'] ?? actual.grade)
      const target = bound(value, upper)
      return target !== undefined && bound(endpoint, upper) === target
    }
    return single(actual[key]) === value
  }).length
}
