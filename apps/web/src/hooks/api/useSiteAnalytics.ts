/**
 * 後台網站流量報表 TanStack Query Hook
 */

import type { SiteAnalyticsRangeDays, SiteAnalyticsReport } from '@nobodyclimb/types'
import { useQuery } from '@tanstack/react-query'
import { adminAnalyticsService } from '@/lib/api/services'

// 後端已在 KV 快取 1 小時，前端短暫保留即可
const STALE_TIME = 5 * 60 * 1000
const GC_TIME = 30 * 60 * 1000

export function useSiteAnalytics(days: SiteAnalyticsRangeDays) {
  return useQuery({
    queryKey: ['admin', 'site-analytics', days],
    queryFn: async (): Promise<SiteAnalyticsReport> => {
      const response = await adminAnalyticsService.getSiteAnalytics(days)
      if (!response.success || !response.data) {
        throw new Error(response.message || '載入網站流量報表失敗')
      }
      return response.data
    },
    staleTime: STALE_TIME,
    gcTime: GC_TIME,
  })
}
