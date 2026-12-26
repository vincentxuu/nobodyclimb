'use client'

import type { ReactNode } from 'react'
import { useKeyboardSafeViewport } from '@/hooks/useKeyboardSafeViewport'

// 全頁 /chat 的外框：手機上跟著鍵盤以上的可見區域縮放，避免輸入框被鍵盤推走
export function ChatViewportShell({ children }: { children: ReactNode }) {
  const style = useKeyboardSafeViewport(true)
  return (
    <div className="fixed inset-0 flex flex-col bg-background" style={style}>
      {children}
    </div>
  )
}
