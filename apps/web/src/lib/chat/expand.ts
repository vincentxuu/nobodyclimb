// 全頁與浮動視窗各自掛載。草稿只在目前分頁的記憶體交接一次，網址不含內容。
let pendingDraft: { id: string; userId: string | null; draft: string } | undefined

export function expandChatUrl(sessionId: string | null, userId: string | null, draft: string) {
  const id = crypto.randomUUID()
  pendingDraft = { id, userId, draft }
  const params = new URLSearchParams({ expand: id })
  if (sessionId) params.set('session', sessionId)
  else params.set('new', '1')
  return '/chat?' + params.toString()
}

export function takeExpandedDraft(id: string, userId: string | null) {
  if (pendingDraft?.id !== id) return ''
  const pending = pendingDraft
  pendingDraft = undefined
  return pending.userId === userId ? pending.draft : ''
}
