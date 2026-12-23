import { gradeOrderSql } from './grade-order'

// 在完整的合格集合上計數，各難度輪流取樣，避免 LIMIT 只留下最低幾級。
// 同級優先選有名稱、可說明理由的路線；最後依難度還原上下文的展示順序。
export function rankCandidatesSql(filteredSql: string): string {
  const difficulty = gradeOrderSql('grade')
  return `
    WITH eligible AS (${filteredSql}),
    ranked AS (
      SELECT eligible.*, COUNT(*) OVER () AS total_count,
        ROW_NUMBER() OVER (
          PARTITION BY grade
          ORDER BY COALESCE(TRIM(name), '') IN ('', '未命名'),
                   COALESCE(TRIM(description), '') = '', name, id
        ) AS grade_rank
      FROM eligible
    ),
    selected AS (
      SELECT * FROM ranked
      ORDER BY grade_rank, ${difficulty}, grade, id LIMIT 20
    )
    SELECT id, crag_id, name, grade, route_type, description, bolt_count, height, crag_name, total_count
    FROM selected ORDER BY ${difficulty}, grade, grade_rank`
}
