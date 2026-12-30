import type { ChatMessageData } from './messages'

// 同分頁、同帳號與同一串的單次交接。網址只帶隨機識別碼，不含輸入或票證。
interface Expansion {
  id: string
  userId: string | null
  sessionId: string | null
  draft: string
  cards: Map<string, ChatMessageData['drafts']>
}

let pending: Expansion | undefined

function uniqueAnswers(messages: ChatMessageData[]) {
  const answers = new Map<string, ChatMessageData | null>()
  for (const message of messages) {
    const { role, queryId } = message
    if (role !== 'assistant' || !queryId) continue
    answers.set(
      queryId,
      answers.has(queryId) || message.isStreaming || message.status ? null : message
    )
  }
  return answers
}

export function expandChatUrl(
  sessionId: string | null,
  userId: string | null,
  draft: string,
  messages: ChatMessageData[] = []
) {
  const id = crypto.randomUUID()
  const cards: Expansion['cards'] = new Map()
  if (userId && sessionId) {
    for (const [queryId, answer] of uniqueAnswers(messages)) {
      if (answer?.drafts?.length) cards.set(queryId, answer.drafts)
    }
  }
  pending = { id, userId, sessionId, draft, cards }
  const params = new URLSearchParams({ expand: id })
  if (sessionId) params.set('session', sessionId)
  else params.set('new', '1')
  return '/chat?' + params.toString()
}

export function clearExpansionOnAccountChange(userId: string | null) {
  if (pending?.userId !== userId) pending = undefined
}

// 權限失效時，導頁途中尚未接手的草稿和票證也要丟棄。
export function clearExpansionForOwner(userId: string) {
  if (pending?.userId === userId) pending = undefined
}

export function takeExpandedDraft(id: string, userId: string | null, sessionId: string | null) {
  if (pending?.id !== id) return
  const expansion = pending
  pending = undefined
  if (expansion.userId === userId && expansion.sessionId === sessionId) return expansion
}

// 只把原卡片接回伺服器已確認存在且能唯一對應的回答，保留記憶體中的編輯與復原狀態。
export function restoreExpandedCards(messages: ChatMessageData[], cards: Expansion['cards']) {
  const answers = uniqueAnswers(messages)
  return messages.map((message) => {
    const id = message.queryId
    const drafts = id && answers.get(id) === message ? cards.get(id) : undefined
    return drafts ? { ...message, drafts } : message
  })
}
