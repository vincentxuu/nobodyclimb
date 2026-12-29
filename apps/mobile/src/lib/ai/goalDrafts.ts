import { matchesGoalDraftOutcome } from '@nobodyclimb/api-client'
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

/** 到期時間無法解析時視為已過期（與 web 一致，避免送出必定失敗的請求） */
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
    // zod 訊息來自共用契約、非使用者語系，不顯示；由 getGoalDraftErrorOutcome 對應文案
    throw new AIChatError('invalid_input')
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

export function checkGoalDraftOutcome(
  owner: string,
  id: string,
  action: 'undo' | 'discard',
  error: unknown
) {
  return matchesGoalDraftOutcome(
    apiClient,
    owner,
    id,
    action === 'undo' ? 'undone' : 'discarded',
    toGoalDraftError(error).status
  )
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

// 草稿操作失敗文案：依 HTTP 狀態碼對應（mobile 沒有 i18n，直接用繁體中文）。
// 後端 message 不直接顯示給使用者。
export const GOAL_DRAFT_ERROR_MESSAGES = {
  invalid: '草稿內容不完整，請檢查欄位後再試。',
  notFound: '這張卡片已失效。請到設定中的「待確認的目標草稿」查看。',
  alreadyHandled: '這張草稿已在其他地方處理，或目標已有變更。需要的話請讓 AI 重新產生。',
  expired: '這張草稿已過期，請讓 AI 重新產生。',
  conflict: '目標已有後續修改或已處理過，無法復原。',
  undoUnavailable: '這張卡片的復原功能已失效。',
  undoExpired: '復原期限已過，無法復原這次變更。',
  network: '網路連線失敗，請稍後再試。',
  unauthorized: '登入已過期，請重新登入後再試。',
  action: '操作失敗，請稍後再試。',
} as const

export type GoalDraftAction = 'confirm' | 'discard' | 'undo'

/**
 * 草稿操作失敗的結果：
 * - retry：可修正後重試（停在原狀態並顯示訊息）
 * - expired：草稿已過期（410），轉為唯讀
 * - closed：已在別處處理、目標已變更或不存在（409 / 404），轉為唯讀終止狀態
 * 復原（undo）失敗的 expired / closed 代表復原票證已失效，呼叫端要清掉票證
 */
export type GoalDraftErrorOutcome = {
  kind: 'retry' | 'expired' | 'closed'
  message: string
}

/** 草稿操作失敗是否為「已過期」：HTTP 410 */
export function isGoalDraftExpiredError(error: unknown): boolean {
  return error instanceof AIChatError && error.status === 410
}

export function getGoalDraftErrorOutcome(
  error: unknown,
  action: GoalDraftAction
): GoalDraftErrorOutcome {
  if (!(error instanceof AIChatError))
    return { kind: 'retry', message: GOAL_DRAFT_ERROR_MESSAGES.action }
  const isUndo = action === 'undo'
  switch (error.status) {
    case 410:
      return isUndo
        ? { kind: 'closed', message: GOAL_DRAFT_ERROR_MESSAGES.undoExpired }
        : { kind: 'expired', message: GOAL_DRAFT_ERROR_MESSAGES.expired }
    case 409:
      return {
        kind: 'closed',
        message: isUndo
          ? GOAL_DRAFT_ERROR_MESSAGES.conflict
          : GOAL_DRAFT_ERROR_MESSAGES.alreadyHandled,
      }
    case 404:
      return {
        kind: 'closed',
        message: isUndo
          ? GOAL_DRAFT_ERROR_MESSAGES.undoUnavailable
          : GOAL_DRAFT_ERROR_MESSAGES.notFound,
      }
    case 400:
      return { kind: 'retry', message: GOAL_DRAFT_ERROR_MESSAGES.invalid }
    case 401:
      return { kind: 'retry', message: GOAL_DRAFT_ERROR_MESSAGES.unauthorized }
  }
  switch (error.code) {
    case 'invalid_input':
      return { kind: 'retry', message: GOAL_DRAFT_ERROR_MESSAGES.invalid }
    case 'network_error':
    case 'interrupted':
      return { kind: 'retry', message: GOAL_DRAFT_ERROR_MESSAGES.network }
    case 'unauthorized':
      return { kind: 'retry', message: GOAL_DRAFT_ERROR_MESSAGES.unauthorized }
    default:
      return { kind: 'retry', message: GOAL_DRAFT_ERROR_MESSAGES.action }
  }
}
