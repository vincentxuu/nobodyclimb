/**
 * API Hooks 匯出
 */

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
// 後台網站流量
export { useSiteAnalytics } from './useSiteAnalytics'
