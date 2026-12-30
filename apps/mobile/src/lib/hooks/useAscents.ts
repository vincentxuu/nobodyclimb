import { isAscentSaveUncertain } from '@nobodyclimb/api-client'
import { CREATE_ASCENT_PATH } from '@nobodyclimb/constants'
import { generateOperationId } from '@nobodyclimb/utils'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { apiClient } from '@/lib/api'
import type { AscentType } from '@/lib/constants/ascent'
import { useAuthStore } from '@/store/authStore'

export type { AscentType }

export interface AscentFilters {
  ascent_type?: AscentType
  crag_id?: string
  page?: number
  limit?: number
}

export interface CreateAscentPayload {
  route_id: string
  ascent_type: AscentType
  date?: string
  ascent_date?: string
  attempts?: number
  attempts_count?: number
  rating?: number | null
  perceived_grade?: string | null
  notes?: string | null
  photos?: string[]
  youtube_url?: string | null
  instagram_url?: string | null
  is_public?: boolean
}

export interface UpdateAscentPayload {
  ascent_type?: AscentType
  date?: string
  ascent_date?: string
  attempts?: number
  attempts_count?: number
  rating?: number | null
  perceived_grade?: string | null
  notes?: string | null
  photos?: string[]
  youtube_url?: string | null
  instagram_url?: string | null
  is_public?: boolean
}

export function ascentOwner(state: ReturnType<typeof useAuthStore.getState>) {
  return state.status === 'signIn' && !state.isLoading ? state.user?.id : undefined
}

function checkOwner(owner?: string) {
  if (!owner || ascentOwner(useAuthStore.getState()) !== owner) throw new Error('帳號已變更')
}

function ownerConfig(owner?: string) {
  checkOwner(owner)
  return { params: { expected_user_id: owner } }
}

const privateKey = (owner?: string) => ['ascents', 'private', owner] as const

function checkRecords(owner: string | undefined, records: { user_id: string }[]) {
  checkOwner(owner)
  if (records.some((record) => record.user_id !== owner)) throw new Error('攀登紀錄帳號不符')
}

export function useMyAscents(filters: AscentFilters = {}) {
  const owner = useAuthStore(ascentOwner)
  return useQuery({
    queryKey: [...privateKey(owner), 'list', filters],
    enabled: !!owner,
    gcTime: 0,
    placeholderData: undefined,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams()
      if (filters.ascent_type) params.set('ascent_type', filters.ascent_type)
      if (filters.crag_id) params.set('crag_id', filters.crag_id)
      params.set('page', String(filters.page ?? 1))
      params.set('limit', String(filters.limit ?? 10))
      const { data } = await apiClient.get(`/ascents?${params}`, { ...ownerConfig(owner), signal })
      const page = Array.isArray(data.data) ? { ascents: data.data, ...data.pagination } : data.data
      checkRecords(owner, page.ascents)
      return page
    },
  })
}

export function useMyAscentStats() {
  const owner = useAuthStore(ascentOwner)
  return useQuery({
    queryKey: [...privateKey(owner), 'stats'],
    enabled: !!owner,
    gcTime: 0,
    placeholderData: undefined,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get('/ascents/stats', { ...ownerConfig(owner), signal })
      checkRecords(owner, data.data.recent_ascents ?? [])
      return data.data
    },
  })
}

// mutationKey 綁定原帳號，離線暫停中的異動不能在換帳號後套用新的送出函式。
function useAscentWrite(owner: string | undefined, operation: string) {
  const qc = useQueryClient()
  return {
    mutationKey: [...privateKey(owner), operation],
    gcTime: 0,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: privateKey(owner) })
      void qc.invalidateQueries({ queryKey: ['ascents', 'route'] })
      void qc.invalidateQueries({ queryKey: ['route-photos'] })
    },
  }
}

export function getCreateAscentErrorMessage(error: unknown) {
  if (isAxiosError(error) && error.response?.status === 401) {
    return '登入已失效，請重新登入後再試一次。'
  }
  return isAscentSaveUncertain(error)
    ? '無法確認是否已儲存，請先查看個人攀登紀錄，避免重複新增。'
    : '新增失敗，請確認欄位後再試一次。'
}

export function useCreateAscent() {
  const owner = useAuthStore(ascentOwner)
  return useMutation({
    ...useAscentWrite(owner, 'create'),
    retry: false,
    onError: (error, _body, _result, { client }) => {
      if (owner && ascentOwner(useAuthStore.getState()) === owner && isAscentSaveUncertain(error)) {
        void client.invalidateQueries({ queryKey: privateKey(owner) })
      }
    },
    mutationFn: async (body: CreateAscentPayload) => {
      const payload = { ...body, operation_id: generateOperationId() }
      const { data } = await apiClient.post(CREATE_ASCENT_PATH, payload, ownerConfig(owner))
      checkOwner(owner)
      return data.data
    },
  })
}

export function useUpdateAscent() {
  const owner = useAuthStore(ascentOwner)
  return useMutation({
    ...useAscentWrite(owner, 'update'),
    mutationFn: async ({ id, body }: { id: string; body: UpdateAscentPayload }) => {
      const { data } = await apiClient.put(`/ascents/${id}`, body, ownerConfig(owner))
      checkOwner(owner)
      return data.data
    },
  })
}

export function useDeleteAscent() {
  const owner = useAuthStore(ascentOwner)
  return useMutation({
    ...useAscentWrite(owner, 'delete'),
    mutationFn: async (id: string) => {
      await apiClient.delete(`/ascents/${id}`, ownerConfig(owner))
      checkOwner(owner)
    },
  })
}
