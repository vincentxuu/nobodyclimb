/**
 * 岩場相關 TanStack Query Hooks
 */

import { useQuery } from '@tanstack/react-query'
import { useLocale } from 'next-intl'
import {
  type AdaptedCragDetail,
  type AdaptedRouteDetail,
  adaptApiAreaToFullArea,
  adaptApiRouteToCragRoute,
  adaptAreaToListItem,
  adaptCragToDetail,
  adaptCragToListItem,
  adaptRouteToDetail,
  adaptRouteToSidebarItem,
} from '@/lib/adapters/crag-adapter'
import { cragService } from '@/lib/api/services'
import type {
  CragArea,
  CragListItem,
  CragRoute,
  RouteSearchItem,
  RouteSidebarItem,
} from '@/lib/crag-data'
import {
  type CragNamesOverlay,
  loadCragNameOverlays,
  loadCragOverlays,
  localizeCragAreas,
  localizeCragDetail,
  localizeCragName,
  localizeCragRoutes,
  localizeNamePair,
  localizeRouteDetail,
} from '@/lib/data-i18n'

/** 岩場詳情套上在地化名稱、副標（原文或英文名）與地址 */
function withLocalizedName(
  crag: AdaptedCragDetail,
  names: CragNamesOverlay[],
  locale: string
): AdaptedCragDetail {
  const localized = localizeCragName(names, crag.id, locale, crag.name, crag.location)
  return {
    ...crag,
    name: localized.name,
    englishName: localized.secondaryName,
    location: localized.location,
  }
}

// 快取時間常數
const STALE_TIME = 5 * 60 * 1000 // 5 分鐘
const GC_TIME = 30 * 60 * 1000 // 30 分鐘

/**
 * 獲取岩場列表
 */
export function useCrags(options?: {
  page?: number
  limit?: number
  region?: string
  featured?: boolean
}) {
  const { page = 1, limit = 50, region, featured } = options || {}
  const locale = useLocale()

  return useQuery({
    queryKey: ['crags', { page, limit, region, featured }, locale],
    queryFn: async (): Promise<{
      crags: CragListItem[]
      pagination: { page: number; limit: number; total: number; totalPages: number }
    }> => {
      const response = await cragService.getCrags(page, limit, {
        region,
        featured: featured ? 'true' : undefined,
      } as { difficulty?: string; type?: string })

      const apiCrags = response.data || []
      const pagination = response.pagination
      const names = await loadCragNameOverlays(locale)

      return {
        crags: apiCrags.map((apiCrag) => {
          const item = adaptCragToListItem(apiCrag)
          const localized = localizeCragName(names, item.id, locale, item.name, item.location)
          return {
            ...item,
            name: localized.name,
            nameEn: localized.secondaryName,
            location: localized.location,
          }
        }),
        pagination: {
          page: pagination?.page || 1,
          limit: pagination?.limit || limit,
          total: pagination?.total || 0,
          totalPages: pagination?.total_pages || 1,
        },
      }
    },
    staleTime: STALE_TIME,
    gcTime: GC_TIME,
  })
}

/**
 * 獲取精選岩場
 */
export function useFeaturedCrags(limit?: number) {
  return useQuery({
    queryKey: ['crags', 'featured', limit],
    queryFn: async (): Promise<CragListItem[]> => {
      const response = await cragService.getFeaturedCrags()
      const apiCrags = response.data || []
      return apiCrags.map(adaptCragToListItem)
    },
    staleTime: STALE_TIME,
    gcTime: GC_TIME,
  })
}

/**
 * 熱門路線項目格式
 */
export interface FeaturedRouteItem {
  id: string
  name: string
  nameEn: string
  grade: string
  type: string
  typeEn: string
  length?: string
  boltCount: number
  cragId: string
  cragName: string
  areaName?: string
  youtubeThumbnail?: string
}

/**
 * 獲取熱門路線
 */
export function useFeaturedRoutes(limit = 8) {
  return useQuery({
    queryKey: ['routes', 'featured', limit],
    queryFn: async (): Promise<FeaturedRouteItem[]> => {
      const response = await cragService.getFeaturedRoutes(limit)
      const apiRoutes = response.data || []
      return apiRoutes.map((route) => ({
        id: route.id,
        name: route.name,
        nameEn: route.nameEn,
        grade: route.grade,
        type: route.type,
        typeEn: route.type, // API 返回的 type 已經是英文
        length: route.length,
        boltCount: route.boltCount,
        cragId: route.cragId,
        cragName: route.cragName,
        areaName: route.areaName,
        youtubeThumbnail: route.youtubeThumbnail,
      }))
    },
    staleTime: STALE_TIME,
    gcTime: GC_TIME,
  })
}

/**
 * 獲取岩場詳情
 */
export function useCragDetail(id: string) {
  const locale = useLocale()
  return useQuery({
    queryKey: ['crag', id, locale],
    queryFn: async (): Promise<AdaptedCragDetail | null> => {
      // 同時獲取岩場資料和區域資料
      const [cragResponse, areasResponse] = await Promise.all([
        cragService.getCragById(id),
        cragService.getCragAreas(id),
      ])

      const apiCrag = cragResponse.data
      if (!apiCrag) return null

      const apiAreas = areasResponse.data || []
      const [overlays, names] = await Promise.all([
        loadCragOverlays(locale, apiCrag.id),
        loadCragNameOverlays(locale),
      ])
      return withLocalizedName(
        localizeCragDetail(adaptCragToDetail(apiCrag, apiAreas), overlays, locale),
        names,
        locale
      )
    },
    enabled: !!id,
    staleTime: STALE_TIME,
    gcTime: GC_TIME,
  })
}

/**
 * 獲取岩場詳情（通過 Slug）
 */
export function useCragDetailBySlug(slug: string) {
  const locale = useLocale()
  return useQuery({
    queryKey: ['crag', 'slug', slug, locale],
    queryFn: async (): Promise<AdaptedCragDetail | null> => {
      const response = await cragService.getCragBySlug(slug)
      const apiCrag = response.data
      if (!apiCrag) return null

      const areasResponse = await cragService.getCragAreas(apiCrag.id)
      const apiAreas = areasResponse.data || []
      const [overlays, names] = await Promise.all([
        loadCragOverlays(locale, apiCrag.id),
        loadCragNameOverlays(locale),
      ])

      return withLocalizedName(
        localizeCragDetail(adaptCragToDetail(apiCrag, apiAreas), overlays, locale),
        names,
        locale
      )
    },
    enabled: !!slug,
    staleTime: STALE_TIME,
    gcTime: GC_TIME,
  })
}

/**
 * 獲取岩場路線列表（側邊欄用輕量格式，包含區域名稱）
 */
export function useCragRoutes(cragId: string) {
  const locale = useLocale()
  return useQuery({
    queryKey: ['crag', cragId, 'routes', locale],
    queryFn: async (): Promise<RouteSidebarItem[]> => {
      // 同時獲取路線和區域資料，以建立區域名稱映射
      const [routesResponse, areasResponse] = await Promise.all([
        cragService.getCragRoutes(cragId),
        cragService.getCragAreas(cragId),
      ])

      const apiRoutes = routesResponse.data || []
      const apiAreas = areasResponse.data || []
      const areaMap = new Map(
        apiAreas.map((a) => [a.id, localizeNamePair(locale, a.name, a.name_en).primary])
      )

      return apiRoutes.map((route) => {
        const item = adaptRouteToSidebarItem(route, areaMap)
        const names = localizeNamePair(locale, item.name, item.nameEn)
        const sector = item.sector ? localizeNamePair(locale, item.sector, item.sectorEn) : null
        return {
          ...item,
          name: names.primary,
          nameEn: names.secondary || undefined,
          sector: sector?.primary || item.sector,
          sectorEn: sector?.secondary || undefined,
        }
      })
    },
    enabled: !!cragId,
    staleTime: STALE_TIME,
    gcTime: GC_TIME,
  })
}

/**
 * 獲取岩場區域列表（用於篩選）
 */
export function useCragAreas(cragId: string) {
  const locale = useLocale()
  return useQuery({
    queryKey: ['crag', cragId, 'areas', locale],
    queryFn: async (): Promise<Array<{ id: string; name: string }>> => {
      const response = await cragService.getCragAreas(cragId)
      const apiAreas = response.data || []
      return apiAreas.map((area) => ({
        ...adaptAreaToListItem(area),
        name: localizeNamePair(locale, area.name, area.name_en).primary,
      }))
    },
    enabled: !!cragId,
    staleTime: STALE_TIME,
    gcTime: GC_TIME,
  })
}

/**
 * 獲取岩場潮汐預報；沒有潮汐預報點的岩場回傳 null，失敗時由呼叫端隱藏區塊
 */
export function useCragTides(cragId: string) {
  return useQuery({
    queryKey: ['crag', cragId, 'tides'],
    queryFn: async () => {
      const response = await cragService.getCragTides(cragId)
      return response.data ?? null
    },
    enabled: !!cragId,
    staleTime: 30 * 60 * 1000,
    gcTime: GC_TIME,
    retry: 1,
  })
}

/**
 * 獲取岩場完整區域資料（含 routesCount、boltCount 等）
 */
export function useCragFullAreas(cragId: string) {
  const locale = useLocale()
  return useQuery({
    queryKey: ['crag', cragId, 'full-areas', locale],
    queryFn: async (): Promise<CragArea[]> => {
      const [response, overlays] = await Promise.all([
        cragService.getCragAreas(cragId),
        loadCragOverlays(locale, cragId),
      ])
      return localizeCragAreas((response.data || []).map(adaptApiAreaToFullArea), overlays, locale)
    },
    enabled: !!cragId,
    staleTime: STALE_TIME,
    gcTime: GC_TIME,
  })
}

/**
 * 獲取岩場完整路線資料（CragRoute 格式，含所有欄位）
 */
export function useCragFullRoutes(cragId: string) {
  const locale = useLocale()
  return useQuery({
    queryKey: ['crag', cragId, 'full-routes', locale],
    queryFn: async (): Promise<CragRoute[]> => {
      const [response, overlays] = await Promise.all([
        cragService.getCragRoutes(cragId),
        loadCragOverlays(locale, cragId),
      ])
      return localizeCragRoutes(
        (response.data || []).map(adaptApiRouteToCragRoute),
        overlays,
        locale
      )
    },
    enabled: !!cragId,
    staleTime: STALE_TIME,
    gcTime: GC_TIME,
  })
}

/**
 * 獲取路線詳情
 */
export function useRouteDetail(cragId: string, routeId: string) {
  const locale = useLocale()
  return useQuery({
    queryKey: ['crag', cragId, 'route', routeId, locale],
    queryFn: async (): Promise<{
      route: AdaptedRouteDetail
      crag: { id: string; name: string; slug: string }
      area: { id: string; name: string } | null
    } | null> => {
      // 並行獲取路線、岩場、區域資料
      const [routesResponse, cragResponse, areasResponse, overlays, names] = await Promise.all([
        cragService.getCragRoutes(cragId),
        cragService.getCragById(cragId),
        cragService.getCragAreas(cragId),
        loadCragOverlays(locale, cragId),
        loadCragNameOverlays(locale),
      ])

      const apiRoutes = routesResponse.data || []
      const apiRoute = apiRoutes.find((r) => r.id === routeId)
      if (!apiRoute) return null

      const apiCrag = cragResponse.data
      if (!apiCrag) return null

      const apiAreas = areasResponse.data || []
      const apiArea = apiRoute.area_id ? apiAreas.find((a) => a.id === apiRoute.area_id) : null
      const areaName = apiArea
        ? localizeNamePair(locale, apiArea.name, apiArea.name_en).primary
        : ''

      return {
        route: localizeRouteDetail(adaptRouteToDetail(apiRoute), overlays, locale),
        crag: {
          id: apiCrag.id,
          name: localizeCragName(names, apiCrag.id, locale, apiCrag.name, apiCrag.location || '')
            .name,
          slug: apiCrag.slug,
        },
        area: apiRoute.area_id ? { id: apiRoute.area_id, name: areaName } : null,
      }
    },
    enabled: !!cragId && !!routeId,
    staleTime: STALE_TIME,
    gcTime: GC_TIME,
  })
}

/**
 * 獲取所有岩場的所有路線（用於全域搜尋）
 * 注意：此 hook 會對每個岩場發送 API 請求，適合在按需載入的場景使用
 */
export function useAllCragsRoutes(enabled = true) {
  return useQuery({
    queryKey: ['all-crags-routes'],
    queryFn: async (): Promise<RouteSearchItem[]> => {
      // 1. 分頁取得所有岩場（API 每頁上限 100）
      const allCrags: Awaited<ReturnType<typeof cragService.getCrags>>['data'] = []
      let page = 1
      const limit = 100
      let totalPages = 1
      do {
        const cragsRes = await cragService.getCrags(page, limit)
        allCrags.push(...(cragsRes.data || []))
        totalPages = cragsRes.pagination?.total_pages || 1
        page++
      } while (page <= totalPages)

      // 2. 對每個岩場並行取得路線和區域資料（使用函數式方式組合結果）
      const nestedItems = await Promise.all(
        allCrags.map(async (crag) => {
          const [routesRes, areasRes] = await Promise.all([
            cragService.getCragRoutes(crag.id),
            cragService.getCragAreas(crag.id),
          ])
          const areaMap = new Map((areasRes.data || []).map((a) => [a.id, a.name]))
          const routes = (routesRes.data || []).map(adaptApiRouteToCragRoute)
          return routes.map((route) => ({
            route,
            cragId: crag.id,
            cragName: crag.name,
            areaName: areaMap.get(route.areaId) || '',
          }))
        })
      )

      return nestedItems.flat()
    },
    enabled,
    staleTime: 10 * 60 * 1000, // 10 分鐘
    gcTime: GC_TIME,
  })
}
