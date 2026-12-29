// 個人記憶的來源與版本由伺服器決定。
export interface UserMemory {
  id: string
  user_id: string
  memory_key: string
  memory_type: 'preference' | 'behavior' | 'fact'
  content: string
  updated_at: string
  revision: number
  source: 'automatic' | 'manual'
  source_message_id: string | null
  editable: boolean
}

export interface UserMemorySource {
  user_id: string
  message_id: string
  content: string
}
