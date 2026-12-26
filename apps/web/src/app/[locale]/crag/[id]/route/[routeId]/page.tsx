import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { assembleRouteDetailData } from '@/lib/adapters/crag-adapter'
import { fetchCragAreas, fetchCragById, fetchCragRouteById } from '@/lib/api/server-fetch'
import { OG_IMAGE, SITE_NAME, SITE_URL } from '@/lib/constants'
import type { RouteDetailData } from '@/lib/crag-data'
import {
  loadCragNameOverlays,
  loadCragOverlays,
  localizeCragName,
  localizeNamePair,
  localizeRouteDetail,
} from '@/lib/data-i18n'
import { buildLocalizedAlternates, buildLocalizedUrl } from '@/lib/i18n-metadata'
import RouteDetailClient from './RouteDetailClient'
import RouteDetailFallback from './RouteDetailFallback'

// 強制動態渲染，確保在 runtime 取得正確的 API URL
export const dynamic = 'force-dynamic'

type CragTranslator = Awaited<ReturnType<typeof getTranslations<'CragPage'>>>

/**
 * 從 API 取得路線詳情資料（Server Component 用）
 */
async function getRouteData(
  cragId: string,
  routeId: string,
  locale: string
): Promise<RouteDetailData | null> {
  const [apiCrag, apiRoute, apiAreas, overlays, names] = await Promise.all([
    fetchCragById(cragId),
    fetchCragRouteById(cragId, routeId),
    fetchCragAreas(cragId),
    loadCragOverlays(locale, cragId),
    loadCragNameOverlays(locale),
  ])

  if (!apiCrag || !apiRoute) return null

  const data = assembleRouteDetailData(apiCrag, [apiRoute], apiAreas, routeId)
  if (!data) return null
  // 路線名、岩區名、岩場名依語系決定主副名；說明、保護裝備、攻略依語系取值（日文 → 英文 → 中文）
  const cragName = localizeCragName(names, apiCrag.id, locale, apiCrag.name, data.crag.location)
  const areaNames = data.area ? localizeNamePair(locale, data.area.name, data.area.nameEn) : null
  return {
    ...data,
    route: localizeRouteDetail(data.route, overlays, locale),
    crag: {
      ...data.crag,
      name: cragName.name,
      nameEn: cragName.secondaryName,
      location: cragName.location,
    },
    area:
      data.area && areaNames
        ? { ...data.area, name: areaNames.primary, nameEn: areaNames.secondary }
        : data.area,
  }
}

// 生成 TouristAttraction JSON-LD 結構化數據
function generateRouteJsonLd(data: RouteDetailData, t: CragTranslator) {
  const { route, crag, area } = data

  return {
    '@context': 'https://schema.org',
    '@type': 'TouristAttraction',
    '@id': `${SITE_URL}/crag/${crag.id}/route/${route.id}`,
    name: route.name,
    alternateName: route.englishName !== route.name ? route.englishName : undefined,
    description:
      route.description ||
      t('jsonLdRouteDesc', { name: route.name, crag: crag.name, grade: route.grade }),
    url: `${SITE_URL}/crag/${crag.id}/route/${route.id}`,
    image: route.images?.[0] || `${SITE_URL}${OG_IMAGE}`,
    containedInPlace: {
      '@type': 'Place',
      '@id': `${SITE_URL}/crag/${crag.id}`,
      name: crag.name,
      address: {
        '@type': 'PostalAddress',
        addressLocality: crag.location,
        addressCountry: 'TW',
      },
    },
    additionalProperty: [
      {
        '@type': 'PropertyValue',
        name: t('jsonLdGrade'),
        value: route.grade,
      },
      route.length && {
        '@type': 'PropertyValue',
        name: t('routeLength'),
        value: route.length,
      },
      {
        '@type': 'PropertyValue',
        name: t('jsonLdType'),
        value: route.typeEn,
      },
      route.boltCount > 0 && {
        '@type': 'PropertyValue',
        name: t('routeBoltCount'),
        value: route.boltCount,
      },
      route.firstAscent && {
        '@type': 'PropertyValue',
        name: t('routeFirstAscent'),
        value: route.firstAscent,
      },
      area && {
        '@type': 'PropertyValue',
        name: t('jsonLdArea'),
        value: area.name,
      },
    ].filter(Boolean),
    isAccessibleForFree: true,
    publicAccess: true,
  }
}

// 生成 BreadcrumbList JSON-LD
function generateBreadcrumbJsonLd(data: RouteDetailData, t: CragTranslator) {
  const { route, crag, area } = data
  const items = [
    {
      '@type': 'ListItem',
      position: 1,
      name: t('breadcrumbHome'),
      item: SITE_URL,
    },
    {
      '@type': 'ListItem',
      position: 2,
      name: t('breadcrumbCrag'),
      item: `${SITE_URL}/crag`,
    },
    {
      '@type': 'ListItem',
      position: 3,
      name: crag.name,
      item: `${SITE_URL}/crag/${crag.id}`,
    },
  ]

  if (area) {
    items.push({
      '@type': 'ListItem',
      position: 4,
      name: area.name,
      item: `${SITE_URL}/crag/${crag.id}/area/${area.id}`,
    })
    items.push({
      '@type': 'ListItem',
      position: 5,
      name: route.name,
      item: `${SITE_URL}/crag/${crag.id}/route/${route.id}`,
    })
  } else {
    items.push({
      '@type': 'ListItem',
      position: 4,
      name: route.name,
      item: `${SITE_URL}/crag/${crag.id}/route/${route.id}`,
    })
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items,
  }
}

// 動態生成 metadata
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; routeId: string; locale: string }>
}): Promise<Metadata> {
  const { id, routeId, locale } = await params
  const [data, t] = await Promise.all([
    getRouteData(id, routeId, locale),
    getTranslations({ locale, namespace: 'CragPage' }),
  ])

  if (!data) {
    return {
      title: t('metadataRouteNotFound'),
      description: t('metadataRouteNotFoundDesc'),
    }
  }

  const { route, crag, area } = data
  const title = `${route.name} (${route.grade}) - ${crag.name}`
  const description =
    route.description?.substring(0, 160) ||
    t('metadataRouteFallbackDesc', {
      name: route.name,
      crag: crag.name,
      hasArea: area ? 'yes' : 'no',
      area: area?.name ?? '',
      type: route.typeEn,
      grade: route.grade,
      hasLength: route.length ? 'yes' : 'no',
      length: route.length ?? '',
    })

  const imageUrl = route.images?.[0] || `${SITE_URL}${OG_IMAGE}`

  return {
    title: `${route.name} (${route.grade})`,
    description,
    keywords: [
      route.name,
      route.englishName,
      route.grade,
      crag.name,
      crag.nameEn,
      area?.name,
      t('metaKeywordRoute'),
      route.typeEn,
      t('metaKeyword1'),
    ].filter(Boolean) as string[],
    openGraph: {
      title: `${title} | ${SITE_NAME}`,
      description,
      type: 'website',
      url: buildLocalizedUrl(locale, `/crag/${id}/route/${routeId}`),
      images: [
        {
          url: imageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} | ${SITE_NAME}`,
      description,
      images: [imageUrl],
    },
    alternates: buildLocalizedAlternates(locale, `/crag/${id}/route/${routeId}`),
  }
}

export default async function RouteDetailPage({
  params,
}: {
  params: Promise<{ id: string; routeId: string; locale: string }>
}) {
  const { id, routeId, locale } = await params
  const data = await getRouteData(id, routeId, locale)

  // 當 server-side fetch 失敗時（Cloudflare Worker 間 HTTP 請求限制），
  // 使用 client-side fallback 在瀏覽器端取得資料
  if (!data) {
    return <RouteDetailFallback cragId={id} routeId={routeId} />
  }

  const t = await getTranslations({ locale, namespace: 'CragPage' })

  return (
    <>
      {/* TouristAttraction JSON-LD 結構化數據 */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(generateRouteJsonLd(data, t)),
        }}
      />
      {/* BreadcrumbList JSON-LD 結構化數據 */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(generateBreadcrumbJsonLd(data, t)),
        }}
      />
      <RouteDetailClient data={data} />
    </>
  )
}
