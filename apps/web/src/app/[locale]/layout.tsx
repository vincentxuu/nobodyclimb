import { notFound } from 'next/navigation'
import { NextIntlClientProvider } from 'next-intl'
import { getTranslations } from 'next-intl/server'
import React from 'react'
import { ChatWidget } from '@/components/ai'
import { Footer } from '@/components/layout/footer'
import { Navbar } from '@/components/layout/navbar'
import { Providers } from '@/components/layout/providers'
import { SiteChrome } from '@/components/layout/site-chrome'
import { Analytics } from '@/components/shared/analytics'
import { AuthInitializer } from '@/components/shared/auth-initializer'
import { ClaimContentProvider } from '@/components/shared/claim-content-modal'
import { ErrorBoundary } from '@/components/shared/error-boundary'
import { ProgressBar } from '@/components/shared/progress-bar'
import { ShareInvitation } from '@/components/shared/share-invitation'
import { StoryPromptWrapper } from '@/components/shared/story-prompt-wrapper'
import { coreMessages } from '@/i18n/route-messages'
import { routing } from '@/i18n/routing'
import { SITE_LOGO, SITE_NAME, SITE_URL } from '@/lib/constants'

// JSON-LD 結構化數據 - 幫助搜尋引擎理解網站內容（文字欄位依語系輸出）
const buildJsonLd = (site: { alternateName: string[]; description: string; keywords: string }) => ({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: SITE_NAME,
  alternateName: site.alternateName,
  description: site.description,
  url: SITE_URL,
  inLanguage: ['zh-TW', 'zh-CN', 'en', 'ja', 'ko'],
  keywords: site.keywords,
  potentialAction: {
    '@type': 'SearchAction',
    target: {
      '@type': 'EntryPoint',
      urlTemplate: `${SITE_URL}/search?q={search_term_string}`,
    },
    'query-input': 'required name=search_term_string',
  },
  publisher: {
    '@type': 'Organization',
    name: SITE_NAME,
    url: SITE_URL,
    logo: {
      '@type': 'ImageObject',
      url: `${SITE_URL}${SITE_LOGO}`,
    },
    sameAs: [],
  },
})

// locale → html lang 屬性對應
const localeLangMap: Record<string, string> = {
  zh: 'zh-TW',
  'zh-CN': 'zh-CN',
  en: 'en',
  ja: 'ja',
  ko: 'ko',
}

// 各語系額外載入的 Google Fonts（Noto Sans TC 為共用基底，一律載入）
const localeFontMap: Record<string, string> = {
  'zh-CN': '&family=Noto+Sans+SC:wght@300;400;500;700',
  ja: '&family=Noto+Sans+JP:wght@300;400;500;700',
  ko: '&family=Noto+Sans+KR:wght@300;400;500;700',
}

type Props = {
  children: React.ReactNode
  params: Promise<{ locale: string }>
}

export default async function LocaleLayout({ children, params }: Props) {
  const { locale } = await params

  // 驗證 locale 是否有效
  if (!routing.locales.includes(locale as (typeof routing.locales)[number])) {
    notFound()
  }

  const messages = await coreMessages()
  const tSite = await getTranslations({ locale, namespace: 'Metadata.site' })
  const jsonLd = buildJsonLd({
    alternateName: tSite.raw('alternateNames') as string[],
    description: tSite('description'),
    keywords: tSite('keywords'),
  })
  const htmlLang = localeLangMap[locale] ?? 'zh-TW'

  return (
    <html suppressHydrationWarning lang={htmlLang}>
      <head>
        {/* esbuild __name polyfill - 修復 Cloudflare Workers 部署問題 */}
        <script
          dangerouslySetInnerHTML={{
            __html: `typeof __name === "undefined" && (window.__name = function(fn) { return fn; });`,
          }}
        />
        {/* Google Fonts - 透過 CDN 載入 */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href={`https://fonts.googleapis.com/css2?family=Allerta+Stencil&family=Noto+Sans+TC:wght@300;400;500;700${localeFontMap[locale] ?? ''}&display=swap`}
          rel="stylesheet"
        />
        {/* Quill Editor CSS - 透過 CDN 載入避免 SSR 問題 */}
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/npm/quill@2.0.2/dist/quill.snow.css"
        />
        {/* JSON-LD 結構化數據 */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </head>
      <body suppressHydrationWarning className="font-sans">
        <Analytics />
        <NextIntlClientProvider messages={messages}>
          <Providers>
            <ErrorBoundary>
              <ClaimContentProvider>
                <AuthInitializer />
                <StoryPromptWrapper />
                <ProgressBar />
                <SiteChrome
                  navbar={<Navbar />}
                  footer={<Footer />}
                  extras={
                    <>
                      <ShareInvitation />
                      {process.env.NEXT_PUBLIC_ENABLE_AI_CHAT === 'true' && <ChatWidget />}
                    </>
                  }
                >
                  {children}
                </SiteChrome>
              </ClaimContentProvider>
            </ErrorBoundary>
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
