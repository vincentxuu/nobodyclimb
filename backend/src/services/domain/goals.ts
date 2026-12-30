import { gradeToNumeric } from '../core/climbing-schema'
import { adultTrainingGuard, restrictedTraining, visibleGoals } from './goal-training'

export class RestrictedGoalError extends Error {}
export class InactiveGoalOwnerError extends Error {}

const activeOwner = 'EXISTS (SELECT 1 FROM users WHERE id=user_goals.user_id AND is_active=1)'

export interface UserGoal {
  id: string
  user_id: string
  goal_type: 'grade' | 'route' | 'volume' | 'custom'
  title: string
  target: string
  current_value: string | null
  status: 'active' | 'achieved' | 'paused' | 'abandoned'
  notes: string | null
  target_date: string | null
  achieved_at: string | null
  created_at: string
  updated_at: string
}

export interface GoalProgressSummary {
  activeGoals: Array<UserGoal & { progressNote?: string }>
  recentlyAchieved: UserGoal[]
  suggestions: string[]
}

export class GoalService {
  constructor(private db: D1Database) {}

  async getActiveGoals(
    userId: string,
    includeAchieved = false,
    limit?: 3 | 5
  ): Promise<UserGoal[]> {
    const result = await this.db
      .prepare(
        `SELECT * FROM user_goals WHERE user_id = ? AND ${activeOwner}
         AND ${includeAchieved ? "status IN ('active','achieved')" : "status = 'active'"} ORDER BY created_at DESC, id DESC${limit === undefined ? '' : ' LIMIT ?'}`
      )
      .bind(userId, ...(limit === undefined ? [] : [limit]))
      .all<UserGoal>()
    return visibleGoals(this.db, userId, result.results ?? [], (goal) => restrictedTraining(goal))
  }

  async createGoal(
    userId: string,
    goal: {
      goal_type: UserGoal['goal_type']
      title: string
      target: string
      target_date?: string
      notes?: string
    }
  ): Promise<UserGoal> {
    const id = crypto.randomUUID()
    const now = new Date().toISOString()
    const restricted = restrictedTraining(goal)
    const result = await this.db
      .prepare(
        `INSERT INTO user_goals (id, user_id, goal_type, title, target, target_date, notes, created_at, updated_at)
         SELECT ?, id, ?, ?, ?, ?, ?, ?, ? FROM users WHERE id=? AND is_active=1 ${restricted ? adultTrainingGuard('users.id') : ''}`
      )
      .bind(
        id,
        goal.goal_type,
        goal.title,
        goal.target,
        goal.target_date ?? null,
        goal.notes ?? null,
        now,
        now,
        userId
      )
      .run()
    if (!result.meta.changes) {
      if (restricted) throw new RestrictedGoalError()
      throw new InactiveGoalOwnerError()
    }

    return {
      id,
      user_id: userId,
      goal_type: goal.goal_type,
      title: goal.title,
      target: goal.target,
      current_value: null,
      status: 'active',
      notes: goal.notes ?? null,
      target_date: goal.target_date ?? null,
      achieved_at: null,
      created_at: now,
      updated_at: now,
    }
  }

  // 手動操作也必須核對本人與年齡。寫入時比對剛驗證過的內容，避免同時修改繞過限制。
  private async updateActiveGoal(
    userId: string,
    goalId: string,
    currentValue?: string
  ): Promise<UserGoal | null> {
    const goal = await this.db
      .prepare(
        `SELECT * FROM user_goals WHERE id = ? AND user_id = ? AND status='active' AND ${activeOwner}`
      )
      .bind(goalId, userId)
      .first<UserGoal>()
    if (!goal) return null
    const restricted = restrictedTraining(goal, { current_value: currentValue })
    const now = new Date().toISOString()
    const action =
      currentValue === undefined ? "status='achieved', achieved_at=?" : 'current_value=?'
    return this.db
      .prepare(
        `UPDATE user_goals SET ${action},updated_at=? WHERE id = ? AND user_id = ? AND status='active'
       AND title IS ? AND target IS ? AND notes IS ? AND current_value IS ? AND updated_at IS ?
       AND ${activeOwner} ${restricted ? adultTrainingGuard('user_goals.user_id') : ''} RETURNING *`
      )
      .bind(
        currentValue ?? now,
        now,
        goalId,
        userId,
        goal.title,
        goal.target,
        goal.notes,
        goal.current_value,
        goal.updated_at
      )
      .first<UserGoal>()
  }

  async updateProgress(
    userId: string,
    goalId: string,
    currentValue: string
  ): Promise<UserGoal | null> {
    return this.updateActiveGoal(userId, goalId, currentValue)
  }

  async achieveGoal(userId: string, goalId: string): Promise<boolean> {
    return !!(await this.updateActiveGoal(userId, goalId))
  }

  async checkGoalProgress(
    userId: string,
    includeGoal?: (goal: UserGoal) => boolean
  ): Promise<GoalProgressSummary> {
    const [activeGoals, recent] = await Promise.all([
      this.getActiveGoals(userId),
      this.db
        .prepare(
          `SELECT * FROM user_goals WHERE user_id = ? AND ${activeOwner} AND status = 'achieved' ORDER BY achieved_at DESC LIMIT 3`
        )
        .bind(userId)
        .all<UserGoal>()
        .then((r) => r.results ?? []),
    ])

    const recentlyAchieved = await visibleGoals(this.db, userId, recent, (goal) =>
      restrictedTraining(goal)
    )
    const enriched: Array<UserGoal & { progressNote?: string }> = []
    const suggestions: string[] = []

    for (const goal of activeGoals) {
      if (includeGoal && !includeGoal(goal)) continue
      const entry: UserGoal & { progressNote?: string } = { ...goal }

      if (goal.goal_type === 'grade') {
        const note = await this.checkGradeProgress(userId, goal)
        if (note) entry.progressNote = note.note
        if (note?.suggestion) suggestions.push(note.suggestion)
      } else if (goal.goal_type === 'route') {
        const note = await this.checkRouteProgress(userId, goal)
        if (note) entry.progressNote = note.note
        if (note?.suggestion) suggestions.push(note.suggestion)
      } else if (goal.goal_type === 'volume') {
        const note = await this.checkVolumeProgress(userId, goal)
        if (note) entry.progressNote = note.note
        if (note?.suggestion) suggestions.push(note.suggestion)
      }

      enriched.push(entry)
    }

    return {
      activeGoals: enriched,
      recentlyAchieved: includeGoal ? recentlyAchieved.filter(includeGoal) : recentlyAchieved,
      suggestions,
    }
  }

  private async checkGradeProgress(
    userId: string,
    goal: UserGoal
  ): Promise<{ note: string; suggestion?: string } | null> {
    const targetNumeric = gradeToNumeric(goal.target)
    if (targetNumeric === 0) return null

    const highest = await this.db
      .prepare(
        `SELECT MAX(r.grade) as max_grade FROM user_route_ascents ra
         LEFT JOIN routes r ON ra.route_id = r.id
         WHERE ra.user_id = ?`
      )
      .bind(userId)
      .first<{ max_grade: string | null }>()

    if (!highest?.max_grade) return { note: '尚無完攀記錄' }

    const currentNumeric = gradeToNumeric(highest.max_grade)
    const diff = targetNumeric - currentNumeric

    if (diff <= 0) {
      return {
        note: `已達成！目前最高 ${highest.max_grade}，目標 ${goal.target}`,
        suggestion: `你已經達到 ${goal.target} 的目標了！考慮設定新的挑戰？`,
      }
    }
    if (diff <= 3) {
      return {
        note: `接近達成！目前最高 ${highest.max_grade}，距離目標 ${goal.target} 差 ${diff} 個子級`,
        suggestion: `你離 ${goal.target} 只差 ${diff} 個子級了，繼續加油！`,
      }
    }
    return {
      note: `目前最高 ${highest.max_grade}，距離目標 ${goal.target} 差 ${diff} 個子級`,
    }
  }

  private async checkRouteProgress(
    userId: string,
    goal: UserGoal
  ): Promise<{ note: string; suggestion?: string } | null> {
    const completed = await this.db
      .prepare(
        `SELECT ra.id FROM user_route_ascents ra
         LEFT JOIN routes r ON ra.route_id = r.id
         WHERE ra.user_id = ? AND r.name LIKE ?
         LIMIT 1`
      )
      .bind(userId, `%${goal.target}%`)
      .first()

    if (completed) {
      return {
        note: `已完攀 ${goal.target}！`,
        suggestion: `恭喜完攀 ${goal.target}！要設定下一個目標路線嗎？`,
      }
    }
    return { note: `尚未完攀 ${goal.target}` }
  }

  async checkAndUpdateAfterAscent(
    userId: string,
    ascent: {
      route_name: string
      grade: string
      route_type: string
      crag_name: string | null
    }
  ): Promise<{ updatedGoals: UserGoal[]; achievedGoals: UserGoal[] }> {
    const goals = await this.getActiveGoals(userId)
    const updatedGoals: UserGoal[] = []
    const achievedGoals: UserGoal[] = []

    for (const goal of goals) {
      if (goal.goal_type === 'grade') {
        const targetNumeric = gradeToNumeric(goal.target)
        const ascentNumeric = gradeToNumeric(ascent.grade)
        if (targetNumeric > 0 && ascentNumeric >= targetNumeric) {
          await this.achieveGoal(userId, goal.id)
          achievedGoals.push({ ...goal, status: 'achieved' })
        } else if (ascentNumeric > 0) {
          const updated = await this.updateProgress(userId, goal.id, ascent.grade)
          if (updated) updatedGoals.push(updated)
        }
      } else if (goal.goal_type === 'route') {
        if (ascent.route_name.includes(goal.target) || goal.target.includes(ascent.route_name)) {
          await this.achieveGoal(userId, goal.id)
          achievedGoals.push({ ...goal, status: 'achieved' })
        }
      } else if (goal.goal_type === 'volume') {
        const targetCount = parseInt(goal.target, 10)
        if (isNaN(targetCount)) continue
        const startOfMonth = new Date()
        startOfMonth.setDate(1)
        startOfMonth.setHours(0, 0, 0, 0)
        const result = await this.db
          .prepare(
            'SELECT COUNT(*) as cnt FROM user_route_ascents WHERE user_id = ? AND ascent_date >= ?'
          )
          .bind(userId, startOfMonth.toISOString())
          .first<{ cnt: number }>()
        const current = result?.cnt ?? 0
        const updated = await this.updateProgress(userId, goal.id, String(current))
        if (updated) {
          if (current >= targetCount) {
            await this.achieveGoal(userId, goal.id)
            achievedGoals.push({ ...updated, status: 'achieved' })
          } else {
            updatedGoals.push(updated)
          }
        }
      }
    }

    return { updatedGoals, achievedGoals }
  }

  private async checkVolumeProgress(
    userId: string,
    goal: UserGoal
  ): Promise<{ note: string; suggestion?: string } | null> {
    const targetCount = parseInt(goal.target, 10)
    if (isNaN(targetCount)) return null

    const startOfMonth = new Date()
    startOfMonth.setDate(1)
    startOfMonth.setHours(0, 0, 0, 0)

    const result = await this.db
      .prepare(
        'SELECT COUNT(*) as cnt FROM user_route_ascents WHERE user_id = ? AND ascent_date >= ?'
      )
      .bind(userId, startOfMonth.toISOString())
      .first<{ cnt: number }>()

    const current = result?.cnt ?? 0
    const remaining = targetCount - current

    if (remaining <= 0) {
      return {
        note: `已達成！本月完攀 ${current} 條（目標 ${targetCount} 條）`,
        suggestion: `本月目標 ${targetCount} 條已達成，太強了！`,
      }
    }
    return {
      note: `本月完攀 ${current}/${targetCount} 條，還差 ${remaining} 條`,
      suggestion: remaining <= 2 ? `再 ${remaining} 條就達成本月目標了！` : undefined,
    }
  }
}
