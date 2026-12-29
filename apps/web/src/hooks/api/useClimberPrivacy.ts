import type { ClimberPrivacyChange } from '@nobodyclimb/schemas'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { userService } from '@/lib/api/services'

const privacyKey = (userId: string) => ['climber-privacy', userId] as const

export function useClimberPrivacy(userId: string) {
  return useQuery({
    queryKey: privacyKey(userId),
    enabled: !!userId,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const result = await userService.getClimberPrivacy(userId, signal)
      if (!result.success || !result.data) throw new Error('privacy_read_failed')
      return result.data
    },
  })
}
export function useUpdateClimberPrivacy(userId: string) {
  const client = useQueryClient()
  const queryKey = privacyKey(userId)
  return useMutation({
    mutationKey: queryKey,
    retry: false,
    gcTime: 0,
    mutationFn: async (change: ClimberPrivacyChange) => {
      const result = await userService.saveClimberPrivacy(userId, change)
      if (!result.success || !result.data) throw new Error('privacy_write_failed')
      return result.data
    },
    onSettled: () => client.invalidateQueries({ queryKey, exact: true }),
  })
}
