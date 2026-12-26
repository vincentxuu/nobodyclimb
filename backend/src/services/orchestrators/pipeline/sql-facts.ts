import { routeTypeLabel } from '../../core/documents'
import { requestedRecommendationCount } from '../../core/recommendation-count'
import { candidateTitle } from '../../core/sql-sources'
import type { SqlExecuteResult, TextToSqlService } from '../../domain/text-to-sql'

type GradeCounts = Awaited<ReturnType<TextToSqlService['gradeDistributions']>>

// 各岩場都要顯示總數與分布。子級按 YDS 主級合併，無有效級數不可誤算進 5.0。
export function compareGrades(crags: { id: string; name: string }[], grades: GradeCounts) {
  return crags
    .map((crag) => {
      let total = 0
      const counts = new Map<string, number>()
      for (const row of grades) {
        if (row.crag_id !== crag.id) continue
        total += row.count
        const key = row.grade?.match(/^5\.\d+/)?.[0] ?? '其他或未定級'
        counts.set(key, (counts.get(key) ?? 0) + row.count)
      }
      const distribution = Array.from(counts, ([grade, count]) => `${grade} 有 ${count} 條`).join(
        '、'
      )
      return `- ${crag.name}共 ${total} 條路線${distribution ? '，' + distribution : ''}。`
    })
    .join('\n')
}

export function noMatchingGrade(
  row: Record<string, unknown>,
  params: Record<string, unknown>,
  grades: GradeCounts
) {
  const grade =
    params.grade ||
    [params.grade_min && `${params.grade_min} 以上`, params.grade_max && `${params.grade_max} 以下`]
      .filter(Boolean)
      .join('、')
  const type = typeof params.route_type === 'string' ? routeTypeLabel(params.route_type) : ''
  const highest = grades
    .map((r) => r.grade)
    .filter((g) => g && /^5\.\d+[a-d]?$/.test(g))
    .at(-1)
  return `${row.crag_name}沒有符合 ${grade} 的${type}路線。${highest ? `此岩場記錄的最高 YDS 難度為 ${highest}。` : ''}`
}

export function videoAnswer(result: SqlExecuteResult, query: string) {
  const rows = result.rows.filter((r) => !r.route_status)
  if (!rows.length) return '沒有找到符合條件且附有攀爬影片的路線。'
  const requested = requestedRecommendationCount(query)
  const shortfall = requested && requested > rows.length && result.total === rows.length
  const header = shortfall
    ? `符合條件且有影片的路線只有 ${rows.length} 條，少於你指定的 ${requested} 條。`
    : `以下 ${rows.length} 條路線都有攀爬影片。`
  const lines = rows.map((row) => {
    const name = candidateTitle(row)
    const info = [
      row.grade,
      routeTypeLabel(String(row.route_type ?? '')),
      row.crag_name,
      row.area_name,
    ]
      .filter(Boolean)
      .join(' · ')
    return `- [${name}](/crag/${row.crag_id}/route/${row.id})（${info}）`
  })
  return [header, ...lines].join('\n')
}
