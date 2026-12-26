import type { ReactNode } from 'react'
import { RouteMessages } from '@/i18n/route-messages'
import { ChatViewportShell } from './ChatViewportShell'

export default function ChatLayout({ children }: { children: ReactNode }) {
  return (
    <ChatViewportShell>
      <RouteMessages route="chat">{children}</RouteMessages>
    </ChatViewportShell>
  )
}
