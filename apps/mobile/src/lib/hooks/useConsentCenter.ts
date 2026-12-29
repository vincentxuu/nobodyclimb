import type { ConsentCenter, ConsentRecord, PtResource } from '@nobodyclimb/schemas'
import type { ApiResponse } from '@nobodyclimb/types'
import { onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'

type Action = { record: ConsentRecord; ptResources?: PtResource[] } | { shareId: string }

export function useConsentCenter(userId: string) {
  const client = useQueryClient()
  const queryKey = ['consents', userId] as const
  const params = { expected_user_id: userId }
  const center = useQuery({
    queryKey,
    enabled: !!userId,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<ApiResponse<ConsentCenter>>('/consents', {
        params,
        signal,
      })
      if (!data?.success || !data.data) throw new Error('consent_load_failed')
      // 同一毫秒可能完成多次重讀，使用這個帳號的查詢更新次數區分。
      return { ...data.data, readId: (client.getQueryState(queryKey)?.dataUpdateCount ?? 0) + 1 }
    },
  })
  const update = useMutation({
    mutationKey: queryKey,
    retry: false,
    gcTime: 0,
    // 離線時不將同意變更排進待送佇列。
    networkMode: 'always',
    mutationFn: async (action: Action) => {
      const auth = useAuthStore.getState()
      if (auth.status !== 'signIn' || auth.isLoading || auth.user?.id !== userId)
        throw new Error('account_changed')
      if (
        client.isFetching({ queryKey, exact: true }) ||
        client.getQueryData(queryKey) !== center.data
      )
        throw new Error('consent_reloaded')
      if (!onlineManager.isOnline()) throw new Error('consent_offline')
      const selected =
        'record' in action && action.record.scope === 'pt' ? action.ptResources : undefined
      const { data } =
        'record' in action
          ? await apiClient.put<ApiResponse<ConsentRecord>>(
              '/consents/' + action.record.scope,
              {
                granted: action.record.scope === 'pt' ? !!selected?.length : !action.record.granted,
                ...(selected?.length ? { pt_resources: selected } : {}),
                revision: action.record.revision,
              },
              { params }
            )
          : await apiClient.delete<ApiResponse>(
              '/consents/shares/' + encodeURIComponent(action.shareId),
              { params }
            )
      if (!data?.success) throw new Error('consent_update_failed')
    },
    // 撤回同時影響分享清單，若網路中斷或版本衝突也需重讀。
    onSettled: () => {
      const auth = useAuthStore.getState()
      if (auth.status === 'signIn' && !auth.isLoading && auth.user?.id === userId)
        return client.invalidateQueries({ queryKey, exact: true })
    },
  })
  return { center, update }
}
