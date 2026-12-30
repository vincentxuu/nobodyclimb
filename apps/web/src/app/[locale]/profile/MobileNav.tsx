'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useCallback } from 'react'
import { cn } from '@/lib/utils'

export default function MobileNav() {
  const t = useTranslations('ProfilePage')
  const tGoals = useTranslations('ProfileGoals')
  const tTraining = useTranslations('ProfileTraining')
  const router = useRouter()
  const pathname = usePathname()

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

  // 優化點擊處理函數
  const handleNavigate = useCallback(
    (href: string) => {
      if (pathname !== href) {
        router.push(href, { scroll: false })
      }
    },
    [pathname, router]
  )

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
            <div
              key={item.href}
              onClick={() => handleNavigate(item.href)}
              className={`shrink-0 cursor-pointer whitespace-nowrap px-2 text-base ${
                isActive ? 'font-semibold text-text-main' : 'font-medium text-text-subtle'
              }`}
            >
              {item.name}
            </div>
          )
        })}
      </div>
    </nav>
  )
}
