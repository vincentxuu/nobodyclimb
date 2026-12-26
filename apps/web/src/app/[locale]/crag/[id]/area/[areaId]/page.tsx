import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { fetchCragAreas, fetchCragById } from '@/lib/api/server-fetch'
import { OG_IMAGE, SITE_NAME, SITE_URL } from '@/lib/constants'
import {
  loadCragNameOverlays,
  loadCragOverlays,
  localizeAreaDescription,
  localizeCragName,
  localizeNamePair,
} from '@/lib/data-i18n'
import { buildLocalizedAlternates, buildLocalizedUrl } from '@/lib/i18n-metadata'
import AreaDetailClient from './AreaDetailClient'

// 強制動態渲染，確保在 runtime 取得正確的 API URL
export const dynamic = 'force-dynamic'

// 動態生成 metadata
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; areaId: string; locale: string }>
}): Promise<Metadata> {
  const { id, areaId, locale } = await params
  const t = await getTranslations({ locale, namespace: 'CragPage' })

  const [apiCrag, apiAreas] = await Promise.all([fetchCragById(id), fetchCragAreas(id)])

  if (!apiCrag) {
    return {
      title: t('metadataNotFound'),
      description: t('metadataNotFoundDesc'),
    }
  }

  const apiArea = apiAreas.find((a) => a.id === areaId)
  if (!apiArea) {
    return {
      title: t('metadataAreaNotFound'),
      description: t('metadataAreaNotFoundDesc'),
    }
  }

  // 岩區名、岩場名依語系決定主名（英文、韓文頁以英文名為主）
  const area = { ...apiArea, name: localizeNamePair(locale, apiArea.name, apiArea.name_en).primary }
  const cragName = localizeCragName(
    await loadCragNameOverlays(locale),
    apiCrag.id,
    locale,
    apiCrag.name,
    apiCrag.location || ''
  ).name
  const title = `${area.name} - ${cragName}`
  // 區域說明依語系取值（日文 → 英文 → 中文）
  const areaDescription = localizeAreaDescription(
    await loadCragOverlays(locale, id),
    area.id,
    area.description,
    area.description_en,
    locale
  )
  const description = areaDescription
    ? areaDescription.substring(0, 160)
    : t('metadataAreaFallbackDesc', {
        area: area.name,
        crag: cragName,
        count: area.route_count,
      })

  return {
    title: area.name,
    description,
    keywords: Array.from(
      new Set([
        area.name,
        apiArea.name,
        area.name_en,
        cragName,
        apiCrag.name,
        t('metaKeywordArea'),
        t('metaKeyword2'),
      ])
    ).filter(Boolean) as string[],
    openGraph: {
      title: `${title} | ${SITE_NAME}`,
      description,
      type: 'website',
      url: buildLocalizedUrl(locale, `/crag/${id}/area/${areaId}`),
      images: [
        {
          url: `${SITE_URL}${OG_IMAGE}`,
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
      images: [`${SITE_URL}${OG_IMAGE}`],
    },
    alternates: buildLocalizedAlternates(locale, `/crag/${id}/area/${areaId}`),
  }
}

export default async function AreaDetailPage({
  params,
}: {
  params: Promise<{ id: string; areaId: string }>
}) {
  const { id, areaId } = await params

  return <AreaDetailClient cragId={id} areaId={areaId} />
}
