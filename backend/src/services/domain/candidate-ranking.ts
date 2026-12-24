import { gradeOrderSql } from './grade-order'

// 在完整的合格集合上計數，各難度輪流取樣，避免 LIMIT 只留下最低幾級。
// 同級優先選有名稱、可說明理由的路線；最後依難度還原上下文的展示順序。
export function rankCandidatesSql(
  filteredSql: string,
  { groupByType, prefer }: { groupByType: boolean; prefer: boolean }
): string {
  const difficulty = gradeOrderSql('grade')
  // 沒指定類型時，一批只展示一種類型。優先涵蓋 a–d，同分先列運攀。
  // 在分組前計數，避免把本批類型的筆數當成所有符合條件的路線數。
  const scope = groupByType
    ? `WHERE route_type IS (
        SELECT route_type FROM eligible GROUP BY route_type
        ORDER BY COUNT(DISTINCT CASE WHEN lower(grade) GLOB '*[a-d]' THEN lower(grade) END) DESC,
                 route_type = 'sport' DESC, COUNT(*) DESC, route_type LIMIT 1
      )`
    : ''
  return `
    WITH eligible AS (${filteredSql}),
    ranked AS (
      SELECT eligible.*, (SELECT COUNT(*) FROM eligible) AS total_count,
        ROW_NUMBER() OVER (
          PARTITION BY grade
          ORDER BY COALESCE(TRIM(name), '') IN ('', '未命名'),
                   COALESCE(description LIKE '%鬆動%' OR description LIKE '%落石%'
                     OR description LIKE '%請勿%' OR description LIKE '%斷裂%'
                     OR description LIKE '%無 Anchor%' OR description LIKE '%有誤%'
                     OR description LIKE '%錯誤%' OR description LIKE '%偏差%', 0),
                   COALESCE(height, '') = '', COALESCE(bolt_count, 0) = 0,
                   COALESCE(TRIM(description), '') = '', name, id
        ) AS grade_rank
      FROM eligible ${scope}
    ),
    selected AS (
      SELECT * FROM ranked
      ORDER BY ${prefer ? 'id IN (SELECT value FROM json_each(?)) DESC,' : ''} grade_rank, ${difficulty}, grade, id LIMIT 20
    )
    SELECT id, crag_id, name, grade, route_type, description, bolt_count, height, crag_name, area_name, total_count
    FROM selected ORDER BY ${difficulty}, grade, grade_rank`
}
