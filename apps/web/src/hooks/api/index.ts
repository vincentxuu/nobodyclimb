/**
 * API Hooks 匯出
 */

export { useAiMemory, useAiMemorySource } from './useAiMemory'
export { useClimberPrivacy, useUpdateClimberPrivacy } from './useClimberPrivacy'
export { useConsentCenter } from './useConsentCenter'
// Crag hooks
export {
  useCragAreas,
  useCragDetail,
  useCragDetailBySlug,
  useCragRoutes,
  useCrags,
  useFeaturedCrags,
  useRouteDetail,
} from './useCrags'
// Gym hooks
export {
  useAdjacentGyms,
  useFeaturedGyms,
  useGymDetail,
  useGymDetailBySlug,
  useGyms,
  useRelatedGyms,
  useSearchGyms,
} from './useGyms'
export { usePendingGoals } from './usePendingGoals'
// 後台網站流量
export { useSiteAnalytics } from './useSiteAnalytics'
