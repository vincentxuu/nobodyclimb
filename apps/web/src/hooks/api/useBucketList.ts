import { useQuery } from '@tanstack/react-query'
import { bucketListService } from '@/lib/api/services'
import type { BucketListItemInputSchema } from '@/lib/schemas/bucket-list'
import { useAuthStore } from '@/store/authStore'

// undefined 表示身分尚未確定，null 才是訪客。
export function useBucketViewer() {
  const { status, isLoading, user } = useAuthStore()
  if (isLoading || status === 'idle') return undefined
  return status === 'signIn' ? user?.id : null
}

export function currentBucketOwner(owner: string) {
  const { status, isLoading, user } = useAuthStore.getState()
  return status === 'signIn' && !isLoading && !!owner && user?.id === owner
}

export function bucketListWrite(
  data: BucketListItemInputSchema,
  owner: string,
  previous?: boolean
) {
  const { is_public, ...fields } = data
  const payload = { ...fields, expected_user_id: owner }
  // 編輯其他欄位時不重送可見性，避免蓋掉其他分頁已收回的公開設定。
  if (previous === is_public) return payload
  if (previous === undefined && !is_public) return { ...payload, is_public: false }
  return { ...payload, is_public, visibility_confirmed: true as const }
}

export const bucketQueryOptions = {
  gcTime: 0,
  staleTime: 0,
  placeholderData: () => undefined,
  retry: false,
}

export function usePublicBucketList(biographyId?: string) {
  const viewer = useBucketViewer()
  const query = useQuery({
    ...bucketQueryOptions,
    queryKey: ['bucket-list', 'public', biographyId, viewer],
    queryFn: async ({ signal }) => {
      const response = await bucketListService.getBucketList(biographyId!)
      signal.throwIfAborted()
      return response.success
        ? (response.data?.filter((item) => item.biography_id === biographyId && item.is_public) ??
            [])
        : []
    },
    enabled: !!biographyId && viewer !== undefined,
  })
  return { ...query, items: query.error || viewer === undefined ? [] : (query.data ?? []) }
}
