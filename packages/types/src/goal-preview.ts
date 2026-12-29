// 目標模組一次只變更一個欄位。版本由後端從原始目標快照產生。
export interface GoalPreview {
  kind: 'progress' | 'achieve'
  target_id: string
  base_version: string
  rows: [
    {
      key: 'current_value' | 'status'
      from: string | null
      to: string
      reason: 'progress' | 'achieve'
      default: 'keep'
    },
  ]
  constraints_note: 'active_unchanged'
}
