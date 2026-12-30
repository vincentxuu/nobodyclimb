import type { ClimberPrivacy, ClimberPrivacyChange } from '@nobodyclimb/schemas'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient } from '@/lib/api'

export function useClimberPrivacy(userId: string) {
  const client = useQueryClient()
  const queryKey = ['climber-privacy', userId] as const
  const params = { expected_user_id: userId }
  const privacy = useQuery<ClimberPrivacy>({
    queryKey,
    enabled: !!userId,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get('/climber-privacy', { params, signal })
      if (!data?.success || !data.data) throw new Error('privacy_load_failed')
      return data.data
    },
  })
  const save = useMutation({
    mutationKey: queryKey,
    retry: false,
    gcTime: 0,
    mutationFn: async (input: ClimberPrivacyChange): Promise<ClimberPrivacy> => {
      const { data } = await apiClient.put('/climber-privacy', input, { params })
      if (!data?.success || !data.data) throw new Error('privacy_update_failed')
      return data.data
    },
    onSuccess: (data) => client.setQueryData(queryKey, data),
    onError: () => client.invalidateQueries({ queryKey, exact: true }),
  })
  return { privacy, save }
}
