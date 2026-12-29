import {
  goalDraftCardSchema,
  type PendingGoalDraft,
  pendingGoalDraftSchema,
} from '@nobodyclimb/schemas'
import type { ApiResponse } from '@nobodyclimb/types'
import { useQuery } from '@tanstack/react-query'
import { apiClient } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'

export function draftOwner(auth: ReturnType<typeof useAuthStore.getState>) {
  return auth.status === 'signIn' && !auth.isLoading ? auth.user?.id : undefined
}

function assertOwner(owner: string) {
  if (!owner || draftOwner(useAuthStore.getState()) !== owner) throw new Error('帳號已變更')
}

export function usePendingGoalDrafts(owner: string) {
  return useQuery({
    queryKey: ['pending-goal-drafts', owner],
    retry: false,
    gcTime: 0,
    placeholderData: () => undefined,
    staleTime: 0,
    enabled: !!owner,
    queryFn: async ({ signal }) => {
      assertOwner(owner)
      const { data } = await apiClient.get<ApiResponse<unknown>>('/goals/drafts', {
        params: { expected_user_id: owner },
        signal,
      })
      assertOwner(owner)
      const list = pendingGoalDraftSchema.array().safeParse(data.data)
      if (!data.success || !list.success) throw new Error('無法取得待確認草稿')
      return list.data
    },
  })
}

// 直接交給畫面，避免票證進入 Query 或 Mutation 快取，或在網路恢復後自動重送。
export async function resumePendingGoalDraft(
  owner: string,
  draft: PendingGoalDraft,
  signal: AbortSignal
) {
  assertOwner(owner)
  const { data } = await apiClient.post<ApiResponse<unknown>>(
    '/goals/drafts/' + encodeURIComponent(draft.id) + '/resume',
    { expected_user_id: owner, recovery_id: draft.recovery_id },
    { signal }
  )
  assertOwner(owner)
  const card = goalDraftCardSchema.safeParse(data.data)
  if (
    !data.success ||
    !card.success ||
    card.data.id !== draft.id ||
    card.data.payload.action !== draft.action ||
    card.data.expires_at !== draft.expires_at ||
    (draft.action !== 'create' && !card.data.preview)
  ) {
    throw new Error('草稿資料不符')
  }
  return card.data
}
