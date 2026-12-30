/**
 * useBucketList Hook
 *
 * 取得當前用戶的人生清單
 * 對應後端 GET /bucket-list/:biographyId
 *
 * 流程：先取得 /biographies/me 拿到 biography ID，再用它取得人生清單
 */
import type { CompleteBucketListInput, CreateBucketListInput } from '@nobodyclimb/schemas'
import type { BucketListItem as PublicItem } from '@nobodyclimb/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'

export interface BucketListItem {
  id: string
  biography_id: string
  title: string
  category: string
  description: string | null
  target_grade: string | null
  target_location: string | null
  target_date: string | null
  status: 'active' | 'completed' | 'archived'
  completed_at: string | null
  enable_progress?: boolean
  progress_mode?: 'manual' | 'milestone' | null
  progress: number
  milestones?: unknown[] | null
  completion_story?: string | null
  psychological_insights?: string | null
  technical_insights?: string | null
  completion_media?: {
    youtube_videos?: string[]
    instagram_posts?: string[]
    photos?: string[]
  } | null
  is_public: boolean
  likes_count: number
  inspired_count?: number
  comments_count?: number
  sort_order: number
  created_at: string
  updated_at: string
}

export type BucketSubmission = CreateBucketListInput & { visibility_confirmed?: true }

export function bucketViewer(state: ReturnType<typeof useAuthStore.getState>) {
  if (state.isLoading || state.status === 'idle') return undefined
  return state.status === 'signIn' ? state.user?.id : null
}

function assertOwner(owner?: string | null): asserts owner is string {
  if (!owner || bucketViewer(useAuthStore.getState()) !== owner) throw new Error('帳號已變更')
}

export const bucketQueryOptions = {
  gcTime: 0,
  staleTime: 0,
  retry: false,
  placeholderData: () => undefined,
}

export function usePublicBucketList(id?: string) {
  const viewer = useAuthStore(bucketViewer)
  return useQuery({
    ...bucketQueryOptions,
    queryKey: ['bucket-list', 'public', viewer, id],
    enabled: viewer !== undefined && !!id,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get('/bucket-list/' + encodeURIComponent(id!), { signal })
      const rows: PublicItem[] = response.data?.data
      if (viewer !== bucketViewer(useAuthStore.getState()) || !Array.isArray(rows))
        throw new Error('清單已變更')
      return rows.filter((row) => row.biography_id === id && Number(row.is_public) === 1)
    },
  })
}

export function useBucketList() {
  const owner = useAuthStore(bucketViewer)
  const profile = useQuery({
    ...bucketQueryOptions,
    queryKey: ['my-biography', 'bucket-list', owner],
    enabled: !!owner,
    queryFn: async ({ signal }) => {
      assertOwner(owner)
      const response = await apiClient.get('/biographies/me', { signal })
      assertOwner(owner)
      const data = response.data?.data
      if (data && data.user_id !== owner) throw new Error('人物誌帳號不符')
      return (data?.id ?? null) as string | null
    },
  })
  const biographyId = profile.isError ? null : profile.data
  const query = useQuery<BucketListItem[]>({
    ...bucketQueryOptions,
    queryKey: ['bucket-list', 'private', owner, biographyId],
    enabled: !!owner && !!biographyId,
    queryFn: async ({ signal }) => {
      assertOwner(owner)
      const response = await apiClient.get('/bucket-list/' + encodeURIComponent(biographyId!), {
        signal,
        params: { expected_user_id: owner },
      })
      assertOwner(owner)
      const data = response.data?.data
      if (!Array.isArray(data) || data.some((row) => row.biography_id !== biographyId))
        throw new Error('清單帳號不符')
      return data
    },
  })
  return {
    ...query,
    data: query.isError ? undefined : query.data,
    biographyId,
    isError: profile.isError || query.isError,
    isLoading: profile.isLoading || query.isLoading,
    refetch: profile.isError ? profile.refetch : query.refetch,
  }
}

/**
 * 切換完成/未完成狀態
 */
export function useToggleBucketItem() {
  const owner = useAuthStore(bucketViewer)
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ id, completed }: { id: string; completed: boolean }) => {
      assertOwner(owner)
      if (completed) {
        // 標記完成
        const response = await apiClient.put(`/bucket-list/${id}/complete`, {})
        return response.data
      } else {
        // 更新回 active 狀態
        const response = await apiClient.put(`/bucket-list/${id}`, {
          status: 'active',
          expected_user_id: owner,
        })
        return response.data
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bucket-list'] })
    },
  })
}

/**
 * 完成人生清單項目，包含完成故事、心得與媒體
 */
export function useCompleteBucketItem() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: CompleteBucketListInput }) => {
      const response = await apiClient.put(`/bucket-list/${id}/complete`, data)
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bucket-list'] })
    },
  })
}

/**
 * 刪除人生清單項目
 */
export function useDeleteBucketItem() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (id: string) => {
      const response = await apiClient.delete(`/bucket-list/${id}`)
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bucket-list'] })
    },
  })
}

/**
 * 新增人生清單項目
 */
export function useCreateBucketItem() {
  const owner = useAuthStore(bucketViewer)
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (data: BucketSubmission) => {
      assertOwner(owner)
      const response = await apiClient.post('/bucket-list', {
        ...data,
        is_public: data.visibility_confirmed === true && data.is_public,
        expected_user_id: owner,
      })
      assertOwner(owner)
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bucket-list'] })
    },
  })
}

/**
 * 更新人生清單項目
 */
export function useUpdateBucketItem() {
  const owner = useAuthStore(bucketViewer)
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<BucketSubmission> }) => {
      assertOwner(owner)
      const { is_public, visibility_confirmed, ...changes } = data
      const visibility =
        visibility_confirmed && typeof is_public === 'boolean'
          ? { is_public, visibility_confirmed }
          : {}
      const response = await apiClient.put(`/bucket-list/${id}`, {
        ...changes,
        ...visibility,
        expected_user_id: owner,
      })
      assertOwner(owner)
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bucket-list'] })
    },
  })
}

/**
 * 更新人生清單里程碑完成狀態
 */
export function useUpdateBucketMilestone() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      id,
      milestoneId,
      completed,
    }: {
      id: string
      milestoneId: string
      completed: boolean
    }) => {
      const response = await apiClient.put(`/bucket-list/${id}/milestone`, {
        milestone_id: milestoneId,
        completed,
      })
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bucket-list'] })
    },
  })
}
