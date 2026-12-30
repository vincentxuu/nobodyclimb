import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiClient } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'
import { draftOwner } from './usePendingGoalDrafts'

export interface AISource {
  id: string
  type: 'route' | 'crag' | 'video'
  title: string
  excerpt: string
  url: string
  score: number
}

export interface Recommendation {
  id: string
  triggered_by: 'ascent' | 'manual'
  status: 'success' | 'failed'
  recommendation: {
    answer: string
    sources: AISource[]
    context_ascents: { id: string; route_name?: string }[]
  }
  created_at: string
}

function checkOwner(owner: string) {
  if (!owner || draftOwner(useAuthStore.getState()) !== owner) throw new Error('帳號已變更')
}

export function useRecommendations(owner: string, limit = 10) {
  return useInfiniteQuery({
    queryKey: ['recommendations', owner, limit],
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      checkOwner(owner)
      const { data } = await apiClient.get<{
        success: boolean
        data: Recommendation[]
        total: number
      }>('/ai/recommendations', {
        params: { expected_user_id: owner, offset: pageParam, limit },
        signal,
      })
      checkOwner(owner)
      if (
        !data.success ||
        !Array.isArray(data.data) ||
        !Number.isInteger(data.total) ||
        data.total < 0
      )
        throw new Error('推薦清單格式不符')
      return { items: data.data, total: data.total }
    },
    getNextPageParam: (page, _pages, offset) => {
      const next = offset + page.items.length
      return page.items.length && next < page.total ? next : undefined
    },
    select: ({ pages }) => ({
      items: [
        ...new Map(pages.flatMap((page) => page.items).map((item) => [item.id, item])).values(),
      ],
      total: pages.at(-1)?.total ?? 0,
    }),
    enabled: !!owner,
    placeholderData: () => undefined,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

export function useTriggerRecommendation(owner: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      checkOwner(owner)
      const { data } = await apiClient.post<{ success: boolean; data: Recommendation }>(
        '/ai/recommendations',
        undefined,
        { params: { expected_user_id: owner }, timeout: 60000 }
      )
      checkOwner(owner)
      return data.data
    },
    networkMode: 'always',
    gcTime: 0,
    retry: false,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['recommendations', owner] })
    },
  })
}
