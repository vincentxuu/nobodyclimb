'use client'

import type { ReactNode } from 'react'
import { usePathname } from '@/i18n/navigation'

const FULL_PAGE_PATH = /^\/(?:admin|chat)(?:\/|$)/

interface SiteChromeProps {
  children: ReactNode
  navbar: ReactNode
  footer: ReactNode
  /** 只在前台顯示的附加元素（分享邀請、AI 聊天 widget 等） */
  extras?: ReactNode
}

/**
 * 後台與全頁聊天有自己的導覽，避免額外的聊天浮鈕擋住送出按鈕。
 * root layout 是 Server Component 拿不到 pathname，所以用這個 client wrapper 判斷。
 * Navbar / Footer 以 slot 傳入，維持原本的 server / client 邊界。
 */
export function SiteChrome({ children, navbar, footer, extras }: SiteChromeProps) {
  const pathname = usePathname()

  if (FULL_PAGE_PATH.test(pathname)) {
    return <main className="min-h-screen">{children}</main>
  }

  return (
    <>
      {navbar}
      <main className="min-h-[calc(100vh-14rem)] pt-14 md:pt-[70px]">{children}</main>
      {footer}
      {extras}
    </>
  )
}
