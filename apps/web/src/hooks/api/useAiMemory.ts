import type { UserMemory } from '@nobodyclimb/types'
import { onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { aiMemoryService } from '@/lib/api/services'
import { useAuthStore } from '@/store/authStore'

export function memoryAccessDenied(error: unknown) {
  const status = (error as { response?: { status?: number } } | null)?.response?.status
  return status === 401 || status === 403
}

function checkOwner(owner: string) {
  const { status, user, isLoading } = useAuthStore.getState()
  if (status !== 'signIn' || isLoading || !owner || owner !== user?.id) {
    throw new Error('memory_owner_changed')
  }
}

export function useAiMemory(owner: string) {
  const client = useQueryClient()
  const queryKey = ['ai-memory', owner] as const
  const list = useQuery({
    queryKey,
    enabled: !!owner,
    queryFn: async ({ signal }) => {
      checkOwner(owner)
      const result = await aiMemoryService.list(owner, signal)
      checkOwner(owner)
      if (!result.success || !result.data || result.data.some((item) => item.user_id !== owner)) {
        throw new Error('memory_load_failed')
      }
      return result.data
    },
    placeholderData: () => undefined,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })
  const update = useMutation({
    mutationKey: queryKey,
    networkMode: 'always',
    mutationFn: async ({ memory, content }: { memory: UserMemory; content?: string }) => {
      checkOwner(owner)
      if (!onlineManager.isOnline() || memory.user_id !== owner)
        throw new Error('memory_unavailable')
      if (content === undefined) {
        await aiMemoryService.remove(memory.id, owner, memory.revision)
      } else {
        if (!memory.editable) throw new Error('memory_read_only')
        const result = await aiMemoryService.correct(memory.id, owner, memory.revision, content)
        if (!result.success || result.data?.user_id !== owner || result.data.id !== memory.id) {
          throw new Error('memory_update_failed')
        }
      }
    },
    onSettled: (_result, error) => {
      if (!memoryAccessDenied(error)) return client.invalidateQueries({ queryKey, exact: true })
    },
    gcTime: 0,
    retry: false,
  })
  return { list, update }
}

export function useAiMemorySource(memory: UserMemory) {
  const client = useQueryClient()
  const { user_id: owner, id, revision, source_message_id: messageId } = memory
  return useQuery({
    queryKey: ['ai-memory', owner, 'source', id, revision, messageId],
    enabled: !!messageId,
    queryFn: async ({ signal }) => {
      checkOwner(owner)
      try {
        const result = await aiMemoryService.source(id, owner, revision, signal)
        checkOwner(owner)
        if (
          !result.success ||
          result.data?.user_id !== owner ||
          result.data.message_id !== messageId
        ) {
          throw new Error('memory_source_mismatch')
        }
        return result.data
      } catch (error) {
        const status = (error as { response?: { status?: number } }).response?.status
        if (!signal.aborted && (status === 409 || status === 404)) {
          void client.invalidateQueries({ queryKey: ['ai-memory', owner], exact: true })
        }
        throw error
      }
    },
    placeholderData: () => undefined,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })
}
