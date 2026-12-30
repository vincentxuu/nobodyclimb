import { getTranslations } from 'next-intl/server'
import ConsentCenterClient from './ConsentCenterClient'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'ProfilePage' })
  return { title: t('consent.title'), robots: { index: false, follow: false } }
}

export default function ConsentCenterPage() {
  return <ConsentCenterClient />
}
