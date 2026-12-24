/**
 * 目標變更草稿 API：確認、放棄、復原
 *
 * 票證（approval_token / undo_token）只在這次操作期間於記憶體中傳遞：
 * 不記錄 log、不存入聊天歷史（ChatWidget 的 toChatHistory 只送 role / content）。
 */
import {
  type GoalDraft,
  type GoalDraftCard,
  type GoalDraftConfirmation,
  goalDraftCardSchema,
  goalDraftSchema,
} from '@nobodyclimb/schemas'
import type { ApiResponse } from '@nobodyclimb/types'
import { apiClient } from '@/lib/api'
import { AIChatError, createErrorFromResponse } from './errors'

/** 同一則回答的草稿依 id 彙整：同 id 視為同一張，保留首次出現順序 */
export function upsertGoalDraft(list: GoalDraftCard[], draft: GoalDraftCard): GoalDraftCard[] {
  const index = list.findIndex((current) => current.id === draft.id)
  if (index < 0) return [...list, draft]
  const next = [...list]
  next[index] = draft
  return next
}

/** 一次性請求若有帶 drafts，逐張以共用契約驗證、不符的略過 */
export function parseGoalDrafts(value: unknown): GoalDraftCard[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    const parsed = goalDraftCardSchema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
}

export function isGoalDraftExpired(draft: GoalDraftCard, now: number = Date.now()): boolean {
  const expiresAt = Date.parse(draft.expires_at)
  return Number.isNaN(expiresAt) || expiresAt <= now
}

function toGoalDraftError(error: unknown): AIChatError {
  if (error instanceof AIChatError) return error
  const axiosError = error as { response?: { status?: number; data?: unknown } }
  if (axiosError.response?.status) {
    return createErrorFromResponse(axiosError.response.status, axiosError.response.data)
  }
  return new AIChatError('network_error')
}

async function postDraftAction<T>(path: string, body: Record<string, unknown>): Promise<T> {
  try {
    const response = await apiClient.post<ApiResponse<T>>(path, body)
    if (!response.data.success) {
      throw createErrorFromResponse(response.status, response.data)
    }
    return response.data.data as T
  } catch (error) {
    throw toGoalDraftError(error)
  }
}

/** 確認草稿：送出使用者編輯後的 payload，成功回傳 goal_id 與復原票證 */
export async function confirmGoalDraft(
  draftId: string,
  approvalToken: string,
  payload: GoalDraft
): Promise<GoalDraftConfirmation> {
  const parsed = goalDraftSchema.safeParse(payload)
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '草稿內容不完整'
    throw new AIChatError('invalid_input', { serverMessage: message })
  }
  const confirmation = await postDraftAction<GoalDraftConfirmation>(
    `/goals/drafts/${encodeURIComponent(draftId)}/confirm`,
    {
      approval_token: approvalToken,
      payload: parsed.data,
    }
  )
  if (!confirmation?.goal_id || !confirmation?.undo_token) {
    throw new AIChatError('internal')
  }
  return confirmation
}

/** 放棄草稿 */
export async function discardGoalDraft(
  draftId: string,
  approvalToken: string
): Promise<Record<string, never>> {
  return postDraftAction<Record<string, never>>(
    `/goals/drafts/${encodeURIComponent(draftId)}/discard`,
    { approval_token: approvalToken }
  )
}

/** 復原已確認的變更 */
export async function undoGoalDraft(
  draftId: string,
  undoToken: string
): Promise<Record<string, never>> {
  return postDraftAction<Record<string, never>>(
    `/goals/drafts/${encodeURIComponent(draftId)}/undo`,
    {
      undo_token: undoToken,
    }
  )
}

const DEFAULT_GOAL_DRAFT_ERROR_MESSAGE = '操作失敗，請稍後再試。'

/** 草稿操作失敗是否為「已過期」：HTTP 410 或錯誤碼含 expir，或後端 message 明說過期 */
export function isGoalDraftExpiredError(error: unknown): boolean {
  if (!(error instanceof AIChatError)) return false
  if (error.status === 401 || error.status === 403) return false
  if (error.status === 410) return true
  if (/expir/i.test(error.code)) return true
  return /過期|到期|expired/i.test(error.serverMessage ?? '')
}

export function getGoalDraftErrorMessage(error: unknown): string {
  if (!(error instanceof AIChatError)) return DEFAULT_GOAL_DRAFT_ERROR_MESSAGE
  if (isGoalDraftExpiredError(error)) return '這張草稿已過期，請讓 AI 重新產生。'
  // 後端 message 已說明原因時優先顯示（例如目標已被刪除）
  if (error.serverMessage) return error.serverMessage
  switch (error.code) {
    case 'invalid_input':
    case 'InvalidInput':
      return '草稿內容不完整，請檢查欄位後再試。'
    case 'network_error':
    case 'interrupted':
      return '網路連線失敗，請稍後再試。'
    case 'unauthorized':
      return '登入已過期，請重新登入後再試。'
    default:
      return DEFAULT_GOAL_DRAFT_ERROR_MESSAGE
  }
}
