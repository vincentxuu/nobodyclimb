import type { ConsentRecord, PtResource } from '@nobodyclimb/schemas'
import { onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { consentService } from '@/lib/api/services'
import { useAuthStore } from '@/store/authStore'

type Action = { record: ConsentRecord; resources?: PtResource[] } | { shareId: string }

export function useConsentCenter(userId: string) {
  const client = useQueryClient()
  const queryKey = ['consents', userId] as const
  const center = useQuery({
    queryKey,
    enabled: !!userId,
    queryFn: async ({ signal }) => {
      const result = await consentService.get(userId, signal)
      if (!result.success || !result.data) throw new Error('consent_load_failed')
      // 同一毫秒可能完成多次重讀，使用這個帳號的查詢更新次數區分。
      return { ...result.data, readId: (client.getQueryState(queryKey)?.dataUpdateCount ?? 0) + 1 }
    },
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })
  const update = useMutation({
    mutationKey: queryKey,
    // 離線時回報錯誤，禁止重新連線後自動送出先前的同意。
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
      const result =
        'record' in action
          ? await consentService.change(userId, action.record.scope, {
              granted: action.resources ? action.resources.length > 0 : !action.record.granted,
              ...(action.resources?.length ? { pt_resources: action.resources } : {}),
              revision: action.record.revision,
            })
          : await consentService.revoke(userId, action.shareId)
      if (!result.success) throw new Error('consent_update_failed')
    },
    // 撤回同意會同時影響分享；版本衝突或連線中斷也需重新讀取，避免重送舊操作。
    onSettled: () => {
      const auth = useAuthStore.getState()
      if (auth.status === 'signIn' && !auth.isLoading && auth.user?.id === userId)
        return client.invalidateQueries({ queryKey, exact: true })
    },
    retry: false,
    gcTime: 0,
  })
  return { center, update }
}
