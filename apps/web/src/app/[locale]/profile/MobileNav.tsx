'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useRef } from 'react'
import { Link, usePathname } from '@/i18n/navigation'
import { cn } from '@/lib/utils'

export default function MobileNav() {
  const t = useTranslations('ProfilePage')
  const tGoals = useTranslations('ProfileGoals')
  const tTraining = useTranslations('ProfileTraining')
  const pathname = usePathname()
  const current = useRef<HTMLAnchorElement>(null)

  // 所有導航項目（水平滾動）
  const menuItems = [
    { name: t('navBiography'), href: '/profile' },
    { name: t('navRecommendations'), href: '/profile/recommendations' },
    { name: t('navAiMemory'), href: '/profile/ai-memory' },
    { name: tGoals('navLabel'), href: '/profile/goals' },
    { name: tTraining('navLabel'), href: '/profile/training' },
    { name: t('navBucketList'), href: '/profile/bucket-list' },
    { name: t('navAscents'), href: '/profile/ascents' },
    { name: t('navStats'), href: '/profile/stats' },
    { name: t('navArticles'), href: '/profile/articles' },
    { name: t('navPhotos'), href: '/profile/photos' },
    { name: t('navBookmarks'), href: '/profile/bookmarks' },
    { name: t('navSettings'), href: '/profile/settings' },
  ]

  useEffect(() => {
    const link = current.current
    const rail = link?.parentElement
    if (!link || !rail) return

    // 只移動底部導覽，保留表單的垂直位置與使用者已捲到的可見頁籤。
    const reveal = (target: Element) => {
      const box = rail.getBoundingClientRect()
      const tab = target.getBoundingClientRect()
      if (!box.width || (tab.left >= box.left && tab.right <= box.right)) return
      rail.scrollLeft += tab.left - box.left - (box.width - tab.width) / 2
    }
    reveal(link)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => reveal(rail.querySelector('a:focus-visible') ?? link))
    observer.observe(rail)
    observer.observe(link)
    return () => observer.disconnect()
  }, [pathname])

  return (
    <nav
      className={cn(
        'h-16 w-full border-t border-gray-200 bg-white shadow-[0_-2px_10px_rgba(0,0,0,0.05)]',
        // 只在聊天開啟時，為 ChatWidget 保留右側的點擊範圍。
        process.env.NEXT_PUBLIC_ENABLE_AI_CHAT === 'true' && 'pr-16'
      )}
    >
      {/* 水平滾動容器 */}
      <div className="scrollbar-hide flex h-full w-full flex-nowrap items-center gap-6 overflow-x-auto px-4">
        {menuItems.map((item) => {
          const isActive = pathname === item.href
          return (
            <Link
              key={item.href}
              ref={isActive ? current : undefined}
              href={item.href}
              prefetch={false}
              scroll={false}
              onNavigate={isActive ? (event) => event.preventDefault() : undefined}
              aria-current={isActive ? 'page' : undefined}
              className={`shrink-0 whitespace-nowrap px-2 py-3 text-base ${
                isActive ? 'font-semibold text-text-main' : 'font-medium text-text-subtle'
              }`}
            >
              {item.name}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
