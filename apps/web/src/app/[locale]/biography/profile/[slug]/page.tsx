import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { fetchPublicBiography } from '@/lib/api/server-fetch'
import { SITE_NAME, SITE_URL } from '@/lib/constants'
import { buildLocalizedAlternates, buildLocalizedUrl, buildOgLocale } from '@/lib/i18n-metadata'
import ProfileClient from './ProfileClient'

// 強制動態渲染，避免快取問題
export const dynamic = 'force-dynamic'

// 動態生成 metadata
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; locale: string }>
}): Promise<Metadata> {
  const { slug, locale } = await params
  const t = await getTranslations({ locale, namespace: 'BiographyPage' })
  const person = await fetchPublicBiography(slug)

  if (!person) {
    return {
      title: t('metaFallbackTitle'),
      description: t('metaFallbackDesc'),
    }
  }

  const title = `${person.name} - ${t('metaTitleSuffix')}`
  const description =
    person.climbing_meaning?.substring(0, 160) ||
    person.bio?.substring(0, 160) ||
    t('metaDefaultDesc', { name: person.name })
  // 使用靜態 OG 圖片（動態生成需要 @vercel/og wasm，會增加 1.4MB bundle）
  const image = `${SITE_URL}/og-image.png`
  const ogLocale = buildOgLocale(locale)

  return {
    title: person.name,
    description,
    keywords: [person.name, t('metaKeyword1'), t('metaKeyword2'), t('metaKeyword3')],
    openGraph: {
      title: `${title} | ${SITE_NAME}`,
      description,
      type: 'profile',
      url: buildLocalizedUrl(locale, `/biography/profile/${slug}`),
      images: [
        {
          url: image,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
      locale: ogLocale.locale,
      alternateLocale: ogLocale.alternateLocale,
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} | ${SITE_NAME}`,
      description,
      images: [image],
    },
    alternates: buildLocalizedAlternates(locale, `/biography/profile/${slug}`),
  }
}

export default async function ProfilePage({ params }: { params: Promise<{ slug: string }> }) {
  return <ProfileClient params={params} />
}
