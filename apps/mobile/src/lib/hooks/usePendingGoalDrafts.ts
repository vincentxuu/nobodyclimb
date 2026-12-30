import {
  goalDraftCardSchema,
  type PendingGoalDraft,
  pendingGoalDraftSchema,
  userGoalListSchema,
} from '@nobodyclimb/schemas'
import type { ApiResponse } from '@nobodyclimb/types'
import { type QueryClient, useQuery } from '@tanstack/react-query'
import { apiClient } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'

export function draftOwner(auth: ReturnType<typeof useAuthStore.getState>) {
  return auth.status === 'signIn' && !auth.isLoading ? auth.user?.id : undefined
}

function assertOwner(owner: string) {
  if (!owner || draftOwner(useAuthStore.getState()) !== owner) throw new Error('帳號已變更')
}

const goalsKey = (owner: string) => ['goals', owner] as const
const draftsKey = (owner: string) => [...goalsKey(owner), 'pending'] as const

export function goalAccessDenied(error: unknown) {
  // 讀取清單保留 HTTP response；草稿操作轉為只有 status 的 AIChatError。
  const failure = error as { response?: { status?: number }; status?: number } | null
  const status = failure?.response?.status ?? failure?.status
  return status === 401 || status === 403
}

// 較早的清單讀取可能尚未完成，先取消再依目前帳號重讀。票證不進入查詢快取。
export async function refreshGoalLists(
  client: QueryClient,
  owner: string,
  scope: 'all' | 'pending'
) {
  if (!owner || draftOwner(useAuthStore.getState()) !== owner) return
  const filter = { queryKey: scope === 'all' ? goalsKey(owner) : draftsKey(owner) }
  await client.cancelQueries(filter)
  if (draftOwner(useAuthStore.getState()) === owner) await client.invalidateQueries(filter)
}

const privateListOptions = {
  retry: false,
  gcTime: 0,
  placeholderData: () => undefined,
  staleTime: 0,
} as const

export function useUserGoals(owner: string) {
  return useQuery({
    ...privateListOptions,
    queryKey: goalsKey(owner),
    enabled: !!owner,
    queryFn: async ({ signal }) => {
      assertOwner(owner)
      const { data } = await apiClient.get<ApiResponse<unknown>>('/goals', {
        params: { expected_user_id: owner, include_achieved: true },
        signal,
      })
      assertOwner(owner)
      const list = userGoalListSchema(owner).safeParse(data.data)
      if (!data.success || !list.success) throw new Error('無法取得攀岩目標')
      return list.data
    },
  })
}

export function usePendingGoalDrafts(owner: string) {
  return useQuery({
    ...privateListOptions,
    queryKey: draftsKey(owner),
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
