import type { GoalDraftCard, PendingGoalDraft } from '@nobodyclimb/schemas'
import { onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { getApiErrorStatus } from '@/lib/api/ai'
import { pendingGoalService } from '@/lib/api/services'
import { useAuthStore } from '@/store/authStore'

export function requireGoalOwner(owner: string) {
  const { status, isLoading, user } = useAuthStore.getState()
  if (!owner || status !== 'signIn' || isLoading || owner !== user?.id)
    throw new Error('goal_owner_changed')
}

export function usePendingGoals(owner: string) {
  const client = useQueryClient()
  const queryKey = ['goals', owner, 'pending'] as const
  const [cards, setCards] = useState<GoalDraftCard[]>([])
  const list = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      requireGoalOwner(owner)
      const rows = await pendingGoalService.list(owner, signal)
      requireGoalOwner(owner)
      return rows
    },
    gcTime: 0,
    staleTime: 0,
    placeholderData: () => undefined,
    retry: false,
  })
  const resume = useMutation({
    mutationKey: queryKey,
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    // 只在本頁記憶體保留卡片，不能將票證當作 mutation 結果放進快取。
    mutationFn: async (draft: PendingGoalDraft) => {
      requireGoalOwner(owner)
      if (!onlineManager.isOnline()) throw new Error('offline')
      try {
        const card = await pendingGoalService.resume(owner, draft)
        requireGoalOwner(owner)
        setCards((current) => [...current.filter((c) => c.id !== card.id), card])
      } catch (error) {
        // Axios 錯誤可能附上整份回應，只留下狀態碼。
        throw new Error(String(getApiErrorStatus(error)))
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey, exact: true }),
  })
  // 只移除收到失效回覆的那個物件，避免舊請求關閉同 ID 的新卡。
  const removeInvalidCard = (invalid: GoalDraftCard) => {
    setCards((current) => current.filter((item) => item !== invalid))
  }
  return { list, resume, cards, removeInvalidCard }
}
