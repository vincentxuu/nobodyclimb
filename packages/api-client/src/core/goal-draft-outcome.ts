import type { ApiResponse, GoalDraftOutcome } from '@nobodyclimb/types'
import type { AxiosInstance } from 'axios'

/**
 * 寫入成功但回應遺失時，HTTP 自動重送可能遇到已消耗的票證。
 * 只查詢本人同一張卡，不重做動作；查無相符結果時由呼叫端保留原錯誤。
 */
export async function matchesGoalDraftOutcome(
  client: AxiosInstance,
  owner: string,
  id: string,
  expected: GoalDraftOutcome['status'],
  httpStatus: number | null | undefined
): Promise<boolean> {
  if (!owner || !id) return false
  // 復原衝突、過期、未授權、欄位錯誤都不能改判成功。
  const replayStatus = expected === 'undone' ? 404 : 409
  if (httpStatus != null && httpStatus !== replayStatus && httpStatus < 500) return false
  try {
    const { data } = await client.get<ApiResponse<GoalDraftOutcome>>(
      '/goals/drafts/' + encodeURIComponent(id) + '/outcome',
      { params: { expected_user_id: owner } }
    )
    return data.success === true && data.data?.id === id && data.data.status === expected
  } catch {
    return false
  }
}
