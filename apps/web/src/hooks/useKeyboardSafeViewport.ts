'use client'

import type { CSSProperties } from 'react'
import { useEffect, useState } from 'react'

// 與 Tailwind md 斷點對齊：以下視為手機
export const MOBILE_QUERY = '(max-width: 767px)'

// matchMedia 不存在（jsdom 測試環境、極舊瀏覽器）時視為非手機，維持桌機行為
export function isMobileViewport(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(MOBILE_QUERY).matches
}

/**
 * 手機上的全螢幕 fixed 容器用：啟用時鎖住 body 捲動，並回傳貼齊 visualViewport
 * （扣掉軟鍵盤後的可見區域）的 top / height。
 *
 * iOS 彈出鍵盤時不會縮小 layout viewport，只會捲動頁面，`fixed inset-0`
 * 的容器會被推出畫面；跟著 visualViewport 定位才能讓標題列與輸入框都留在可見範圍。
 * 桌機或未啟用時回傳 undefined，不影響原本樣式。
 */
export function useKeyboardSafeViewport(active: boolean): CSSProperties | undefined {
  const [rect, setRect] = useState<{ top: number; height: number } | null>(null)

  useEffect(() => {
    if (!active || !isMobileViewport()) return

    const { body } = document
    const prevOverflow = body.style.overflow
    body.style.overflow = 'hidden'

    const vv = window.visualViewport
    const update = () => {
      if (vv) setRect({ top: vv.offsetTop, height: vv.height })
    }
    update()
    vv?.addEventListener('resize', update)
    vv?.addEventListener('scroll', update)

    return () => {
      body.style.overflow = prevOverflow
      vv?.removeEventListener('resize', update)
      vv?.removeEventListener('scroll', update)
      setRect(null)
    }
  }, [active])

  return rect ? { top: rect.top, height: rect.height, bottom: 'auto' } : undefined
}
