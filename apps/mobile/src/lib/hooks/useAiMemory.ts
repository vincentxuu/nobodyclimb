import type { UserMemory, UserMemorySource } from '@nobodyclimb/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AxiosError } from 'axios'
import { apiClient } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'

const memoryKey = (owner?: string) => ['ai-memory', owner] as const

export function memoryOwner(state: ReturnType<typeof useAuthStore.getState>) {
  return state.status === 'signIn' && !state.isLoading ? state.user?.id : undefined
}

function checkOwner(owner?: string) {
  if (!owner || memoryOwner(useAuthStore.getState()) !== owner) throw new Error('帳號已變更')
}

export function useAiMemory() {
  const owner = useAuthStore(memoryOwner)
  return useQuery({
    queryKey: memoryKey(owner),
    enabled: !!owner,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    placeholderData: undefined,
    queryFn: async ({ signal }) => {
      checkOwner(owner)
      const { data } = await apiClient.get<{ data: UserMemory[] }>('/ai/memory', {
        signal,
        params: { expected_user_id: owner },
      })
      checkOwner(owner)
      const memories = data?.data ?? []
      if (memories.some((item) => item.user_id !== owner)) throw new Error('記憶帳號不符')
      return memories
    },
  })
}

export function useAiMemorySource(memory: UserMemory) {
  const owner = useAuthStore(memoryOwner)
  const qc = useQueryClient()
  return useQuery<UserMemorySource, AxiosError>({
    queryKey: ['ai-memory-source', owner, memory.id, memory.revision, memory.source_message_id],
    enabled: !!owner && owner === memory.user_id && !!memory.source_message_id,
    retry: false,
    gcTime: 0,
    placeholderData: undefined,
    queryFn: async ({ signal }) => {
      checkOwner(memory.user_id)
      try {
        const { data } = await apiClient.get<{ data: UserMemorySource }>(
          `/ai/memory/${encodeURIComponent(memory.id)}/source`,
          { signal, params: { revision: memory.revision, expected_user_id: memory.user_id } }
        )
        checkOwner(memory.user_id)
        if (
          data?.data?.user_id !== memory.user_id ||
          data.data.message_id !== memory.source_message_id
        ) {
          throw new Error('記憶來源不符')
        }
        return data.data
      } catch (error) {
        const status = (error as AxiosError).response?.status
        if (
          !signal.aborted &&
          memoryOwner(useAuthStore.getState()) === owner &&
          (status === 404 || status === 409)
        ) {
          void qc.invalidateQueries({ queryKey: memoryKey(owner) })
        }
        throw error
      }
    },
  })
}

function useMemoryChange<T extends { memory: UserMemory }>(
  change: (input: T) => Promise<UserMemory | null>
) {
  const qc = useQueryClient()
  return useMutation<UserMemory | null, AxiosError, T>({
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    mutationFn: async (input) => {
      checkOwner(input.memory.user_id)
      const result = await change(input)
      checkOwner(input.memory.user_id)
      if (result && (result.user_id !== input.memory.user_id || result.id !== input.memory.id)) {
        throw new Error('記憶帳號不符')
      }
      return result
    },
    onSettled: async (result, error, { memory }) => {
      if (memoryOwner(useAuthStore.getState()) !== memory.user_id) return
      if (error && ![404, 409].includes(error.response?.status ?? 0)) return
      const queryKey = memoryKey(memory.user_id)
      await qc.cancelQueries({ queryKey })
      if (!error && memoryOwner(useAuthStore.getState()) === memory.user_id) {
        qc.setQueryData<UserMemory[]>(queryKey, (items) =>
          items?.flatMap((item) => {
            if (item.id !== memory.id) return [item]
            if (!result) return []
            return [result.revision >= item.revision ? result : item]
          })
        )
      }
      await qc.invalidateQueries({ queryKey })
    },
  })
}

export function useUpdateAiMemory() {
  return useMemoryChange(async ({ memory, content }: { memory: UserMemory; content: string }) => {
    if (!memory.editable || !content.trim() || content.trim().length > 100) {
      throw new Error('無法修正這筆記憶')
    }
    const { data } = await apiClient.put<{ data: UserMemory }>(
      `/ai/memory/${encodeURIComponent(memory.id)}`,
      {
        content: content.trim(),
        revision: memory.revision,
        expected_user_id: memory.user_id,
      }
    )
    if (!data?.data) throw new Error('未取得修正後的記憶')
    return data.data
  })
}

export function useDeleteAiMemory() {
  return useMemoryChange(async ({ memory }) => {
    await apiClient.delete(`/ai/memory/${encodeURIComponent(memory.id)}`, {
      params: { revision: memory.revision, expected_user_id: memory.user_id },
    })
    return null
  })
}
