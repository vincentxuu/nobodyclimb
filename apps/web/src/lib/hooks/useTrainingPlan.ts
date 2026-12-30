'use client'

import type { PersonalityTypeCode } from '@nobodyclimb/types'
import { useQuery } from '@tanstack/react-query'
import { trainingService } from '@/lib/api/training'

import { useAuthStore } from '@/store/authStore'

export function useTrainingPlan(type: PersonalityTypeCode) {
  const userId = useAuthStore((state) => state.user?.id)
  const loading = useAuthStore((state) => state.isLoading)
  return useQuery({
    enabled: !loading,
    gcTime: 0,
    queryKey: ['training-plan', type, userId ?? null],
    queryFn: () => trainingService.fetchTrainingPlan(type),
    staleTime: 0,
    select: (data) => data.data,
  })
}
