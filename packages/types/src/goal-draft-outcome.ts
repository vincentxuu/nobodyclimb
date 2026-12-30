/** 放棄或復原後，僅提供草稿識別碼和最終狀態。 */
export interface GoalDraftOutcome {
  id: string
  status: 'discarded' | 'undone'
}
