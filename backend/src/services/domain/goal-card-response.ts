import type { GoalDraftCard } from '@nobodyclimb/schemas'

// 舊版客戶端使用 strict schema，未宣告支援時不得附加預覽欄位。
export function goalCardResponse(card: GoalDraftCard, supportsPreview = false) {
  if (supportsPreview && card.preview) return card
  const { preview: _preview, ...legacy } = card
  return legacy
}

export function goalCardEvent(card: GoalDraftCard, supportsPreview = false) {
  if (supportsPreview && card.preview) return { type: 'preview', preview: card }
  return { type: 'draft', draft: goalCardResponse(card) }
}
