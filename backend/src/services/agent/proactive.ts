import { allowGoalContext } from '../../utils/ai-privacy'
import { gradeToNumeric } from '../core/climbing-schema'
import { GoalService } from '../domain/goals'

export interface ProactiveContext {
  recentActivity?: string
  goalHints?: string[]
  memoryHighlights?: string[]
}

interface RecentAscentRow {
  route_name: string
  grade: string | null
  crag_name: string | null
  ascent_date: string
}

async function getRecentWeekAscents(db: D1Database, userId: string): Promise<RecentAscentRow[]> {
  try {
    const result = await db
      .prepare(
        `SELECT r.name AS route_name, r.grade, c.name AS crag_name, a.ascent_date
         FROM user_route_ascents a
         JOIN users u ON u.id = a.user_id AND u.is_active = 1
         JOIN routes r ON a.route_id = r.id
         LEFT JOIN crags c ON r.crag_id = c.id
         WHERE a.user_id = ? AND a.ascent_date >= date('now', '-7 days')
         ORDER BY a.ascent_date DESC
         LIMIT 10`
      )
      .bind(userId)
      .all<RecentAscentRow>()
    return result.results ?? []
  } catch {
    return []
  }
}

async function getGoalHints(db: D1Database, userId: string): Promise<string[]> {
  try {
    const goals = await new GoalService(db).getActiveGoals(userId, false, 5)
    return goals.filter(allowGoalContext).map((g) => {
      let hint = `目標：${g.target}`
      if (g.current_value) hint += `（進度：${g.current_value}）`
      return hint
    })
  } catch {
    return []
  }
}

export async function gatherProactiveContext(
  db: D1Database,
  userId: string | null
): Promise<ProactiveContext> {
  if (!userId) return {}

  const [weekAscents, goalHints] = await Promise.all([
    getRecentWeekAscents(db, userId),
    getGoalHints(db, userId),
  ])

  const ctx: ProactiveContext = {}

  if (weekAscents.length > 0) {
    const maxGrade = weekAscents.reduce((best, a) => {
      const n = gradeToNumeric(a.grade)
      return n > gradeToNumeric(best) ? (a.grade ?? best) : best
    }, '')
    const crags = [...new Set(weekAscents.map((a) => a.crag_name).filter(Boolean))]
    const parts = [`最近 7 天完攀 ${weekAscents.length} 條路線`]
    if (maxGrade) parts[0] += `（最高 ${maxGrade}）`
    if (crags.length > 0) parts.push(`去了${crags.join('、')}`)
    ctx.recentActivity = parts.join('，')
  }

  if (goalHints.length > 0) ctx.goalHints = goalHints

  return ctx
}

export function buildProactivePromptSection(ctx: ProactiveContext): string | null {
  const lines: string[] = []

  if (ctx.recentActivity) lines.push(`- ${ctx.recentActivity}`)
  if (ctx.goalHints) {
    for (const hint of ctx.goalHints) lines.push(`- ${hint}`)
  }
  if (ctx.memoryHighlights) {
    for (const h of ctx.memoryHighlights) lines.push(`- ${h}`)
  }

  if (lines.length === 0) return null

  return `【使用者近況（自然相關時可提及，不要每次都主動說）】\n${lines.join('\n')}`
}
