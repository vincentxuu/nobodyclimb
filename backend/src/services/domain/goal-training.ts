import type { GoalDraft } from '@nobodyclimb/schemas'
import { isAdult, isCampusBoard } from '../agent/safety'

type GoalText = {
  title?: string
  notes?: string | null
  target?: string
  current_value?: string | null
}

// 草稿可在確認前編輯。只檢查實際呈現的內容，不把 ID 或授權票證當成訓練內容。
export function restrictedTraining(...goals: (GoalText | GoalDraft | null)[]): boolean {
  return goals.some((goal) => {
    if (!goal) return false
    return isCampusBoard(
      [
        'title' in goal ? goal.title : null,
        'target' in goal ? goal.target : null,
        'notes' in goal ? goal.notes : null,
        'current_value' in goal ? goal.current_value : null,
      ].join(' ')
    )
  })
}

// 只對受限制的訓練加條件。寫入當下重讀年齡，避免另一分頁已變更設定。
export function adultTrainingGuard(
  owner: 'users.id' | 'goal_drafts.user_id' | 'user_goals.user_id'
) {
  return ` AND EXISTS (SELECT 1 FROM climber_privacy_settings age
    WHERE age.user_id=${owner} AND age.age_band='adult')`
}

export async function visibleGoals<T>(
  db: D1Database,
  userId: string,
  items: T[],
  restricted: (item: T) => boolean
) {
  const hidden = new Set(items.filter(restricted))
  if (!hidden.size || (await isAdult(db, userId))) return items
  return items.filter((item) => !hidden.has(item))
}
