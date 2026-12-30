'use client'

import type { RankId } from '@nobodyclimb/types'
import { ArrowLeft, Bot, ChevronLeft, History, SquarePen } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChatComposer } from '@/components/ai/ChatComposer'
import { ChatMessage } from '@/components/ai/ChatMessage'
import { Suggestion, Suggestions } from '@/components/ai-elements/suggestion'
import { RankBadge } from '@/components/rank/RankBadge'
import { useChatAutoScroll } from '@/hooks/useChatAutoScroll'
import { useChatSession } from '@/hooks/useChatSession'
import { Link, useRouter } from '@/i18n/navigation'
import type { AiLocale } from '@/lib/api/ai'
import { restoreExpandedCards, takeExpandedDraft } from '@/lib/chat/expand'
import type { ChatMessageData } from '@/lib/chat/messages'
import { useChatOwner } from '@/lib/chat/owner'
import { pickRandomSuggestions } from '@/lib/chat/suggestions'
import { cn } from '@/lib/utils'

// widget「展開」時帶過來的 session，全頁接續同一段對話
const SESSION_PARAM = 'session'

// =============================================
// Chat Page
// =============================================

export function ChatClient() {
  const searchParams = useSearchParams()
  const userId = useChatOwner() ?? null
  // 展開可能回到已掛載的同一串；每次交接都重新載入一次，清掉暫時參數時不重掛。
  const incoming = searchParams.get('expand')
  const [expansion, setExpansion] = useState(incoming)
  if (incoming && incoming !== expansion) setExpansion(incoming)
  return <Conversation key={JSON.stringify([userId, expansion])} userId={userId} />
}

function Conversation({ userId }: { userId: string | null }) {
  const t = useTranslations('Chat')
  const locale = useLocale() as AiLocale
  const router = useRouter()
  const searchParams = useSearchParams()
  // 只取進頁當下的值：之後網址由下方 effect 跟著 session 改寫，不應再觸發初始載入
  const [initialSessionId] = useState(() => searchParams.get(SESSION_PARAM))
  const [startFresh] = useState(() => searchParams.get('new') === '1')
  const handoff = useRef<ReturnType<typeof takeExpandedDraft>>(undefined)
  const restoreInitialMessages = useCallback((messages: ChatMessageData[]) => {
    const expansion = handoff.current
    handoff.current = undefined
    return expansion?.cards.size ? restoreExpandedCards(messages, expansion.cards) : messages
  }, [])
  const [input, setInput] = useState('')
  useEffect(() => {
    const url = new URL(window.location.href)
    const expansion = url.searchParams.get('expand')
    if (!expansion) return
    handoff.current = takeExpandedDraft(expansion, userId, initialSessionId)
    setInput(handoff.current?.draft ?? '')
    url.searchParams.delete('expand')
    window.history.replaceState(null, '', url)
  }, [userId, initialSessionId])

  const [showHistory, setShowHistory] = useState(false)
  // 伺服器和瀏覽器首次渲染都取前三題，掛載後再洗牌，避免 hydration 時題目不同。
  const [suggestionPool] = useState(() => t.raw('suggestionPool') as string[])
  const [emptySuggestions, setEmptySuggestions] = useState(() => suggestionPool.slice(0, 3))
  useEffect(() => {
    setEmptySuggestions(pickRandomSuggestions(suggestionPool, 3))
  }, [suggestionPool])

  const onAccessDenied = useCallback(() => {
    setInput('')
    setShowHistory(false)
    handoff.current = undefined
  }, [])

  // 對話狀態（送出 / 停止 / 重新生成 / session / 配額）與浮動 widget 共用同一個 hook
  const {
    messages,
    suggestedQuestions,
    sessionId,
    canRegenerate,
    sessions,
    hasMoreSessions,
    isLoadingSessions,
    quota,
    isAuthenticated,
    isBusy,
    send,
    stop,
    regenerate,
    revokeChat,
    newChat,
    loadSessions,
    loadMoreSessions,
    switchSession,
  } = useChatSession({
    locale,
    onAccessDenied,
    initialSessionId,
    startFresh,
    restoreInitialMessages,
  })

  const { containerRef, handleScroll } = useChatAutoScroll<HTMLDivElement>(
    messages,
    `${suggestedQuestions.length}:${showHistory}`
  )

  // 把目前 session 寫進網址（重新整理後接續同一段對話）；用 history API 只改 query，不觸發導頁
  const hadSessionRef = useRef(false)
  const writtenSessionRef = useRef<string | null>(null)
  useEffect(() => {
    if (!sessionId && !hadSessionRef.current) return
    hadSessionRef.current = true
    writtenSessionRef.current = sessionId
    const url = new URL(window.location.href)
    if (sessionId) {
      url.searchParams.set(SESSION_PARAM, sessionId)
      url.searchParams.delete('new')
    } else {
      url.searchParams.delete(SESSION_PARAM)
      url.searchParams.set('new', '1')
    }
    window.history.replaceState(null, '', url)
  }, [sessionId])

  // 已在 /chat 時又從 widget「展開」別的 session：網址參數被外部改掉，切到該 session。
  // 只在參數值變動時反應，且排除上面自己寫進網址的值
  const paramSessionId = searchParams.get(SESSION_PARAM)
  const prevParamRef = useRef(paramSessionId)
  useEffect(() => {
    const changed = prevParamRef.current !== paramSessionId
    prevParamRef.current = paramSessionId
    if (!changed || !paramSessionId) return
    if (paramSessionId === sessionId || paramSessionId === writtenSessionRef.current) return
    void switchSession(paramSessionId)
  }, [paramSessionId, sessionId, switchSession])

  const handleSubmit = (text: string) => {
    if (isBusy || !text.trim()) return
    setInput('')
    send(text)
  }

  const handleOpenHistory = useCallback(async () => {
    await loadSessions()
    setShowHistory(true)
  }, [loadSessions])

  const handleSwitchSession = useCallback(
    async (targetId: string) => {
      if (await switchSession(targetId)) setShowHistory(false)
    },
    [switchSession]
  )

  return (
    <div className="mx-auto flex h-dvh w-full min-w-0 max-w-3xl flex-col">
      {/* Header */}
      <header className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => router.back()}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
            aria-label={t('back')}
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h1 className="text-sm font-semibold">NobodyClimb AI</h1>
            <p className="text-xs text-muted-foreground">{t('subtitle')}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {isAuthenticated && quota && (
            <div className="flex items-center gap-1.5">
              {quota.daily_limit === -1 ? (
                <span className="text-xs text-muted-foreground">{t('noQuotaLimit')}</span>
              ) : (
                <>
                  <RankBadge tier={quota.tier as RankId} size="sm" />
                  <span className="text-xs text-muted-foreground">
                    {t('remaining', { remaining: quota.remaining, limit: quota.daily_limit })}
                  </span>
                </>
              )}
            </div>
          )}
          {isAuthenticated && (
            <div className="flex items-center gap-1">
              {showHistory ? (
                <button
                  type="button"
                  onClick={() => setShowHistory(false)}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  aria-label={t('backToChat')}
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={newChat}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    aria-label={t('newChat')}
                  >
                    <SquarePen className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenHistory}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    aria-label={t('history')}
                  >
                    <History className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </header>

      {showHistory ? (
        /* 歷史面板 */
        <div className="flex-1 space-y-1 overflow-y-auto px-4 py-6">
          <p className="px-1 pb-1 text-xs text-muted-foreground">{t('recentChats')}</p>
          {sessions.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('noHistory')}</p>
          ) : (
            sessions.map((session) => (
              <button
                key={session.id}
                type="button"
                onClick={() => handleSwitchSession(session.id)}
                className={cn(
                  'w-full rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-muted',
                  session.id === sessionId && 'bg-muted'
                )}
              >
                <p className="truncate text-sm font-medium">{session.title}</p>
              </button>
            ))
          )}
          {hasMoreSessions && (
            <button
              type="button"
              onClick={loadMoreSessions}
              disabled={isLoadingSessions}
              className="w-full rounded-lg px-3 py-2 text-center text-xs text-muted-foreground transition-colors hover:bg-muted disabled:opacity-50"
            >
              {t('loadMore')}
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Messages */}
          <div
            ref={containerRef}
            onScroll={handleScroll}
            className="flex-1 overflow-y-auto px-4 py-6"
          >
            {messages.length === 0 ? (
              <EmptyState suggestions={emptySuggestions} onSuggestionClick={send} />
            ) : (
              <div className="space-y-6">
                {messages.map((msg, index) => (
                  <ChatMessage
                    key={msg.id}
                    message={msg}
                    isLast={canRegenerate && index === messages.length - 1}
                    onRegenerate={regenerate}
                    onDraftAccessDenied={revokeChat}
                    isPending={isBusy}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Suggestions (when there are messages) */}
          {messages.length > 0 && suggestedQuestions.length > 0 && !isBusy && (
            <div className="border-t px-4 py-2">
              <Suggestions>
                {suggestedQuestions.map((s) => (
                  <Suggestion key={s} suggestion={s} onClick={send} />
                ))}
              </Suggestions>
            </div>
          )}
        </>
      )}

      {/* 歷史面板不顯示輸入框，避免盲送到上一串。 */}
      {!showHistory && (
        <div className="border-t px-4 py-3">
          {!isAuthenticated ? (
            <p className="text-center text-sm text-muted-foreground">
              {t.rich('loginRequired', {
                link: (chunks) => (
                  <Link href="/auth/login" className="text-primary underline">
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          ) : (
            <ChatComposer
              value={input}
              onChange={setInput}
              onSend={handleSubmit}
              onStop={stop}
              busy={isBusy}
            />
          )}
        </div>
      )}
    </div>
  )
}

// =============================================
// Empty State
// =============================================

function EmptyState({
  suggestions,
  onSuggestionClick,
}: {
  suggestions: string[]
  onSuggestionClick: (s: string) => void
}) {
  const t = useTranslations('Chat')
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-wb-10">
        <Bot className="h-8 w-8 text-wb-70" />
      </div>
      <div className="text-center">
        <h2 className="text-xl font-semibold text-wb-100">{t('emptyTitle')}</h2>
        <p className="mt-1 text-sm text-wb-60">{t('emptyDesc')}</p>
      </div>
      <Suggestions>
        {suggestions.map((s) => (
          <Suggestion key={s} suggestion={s} onClick={() => onSuggestionClick(s)} />
        ))}
      </Suggestions>
    </div>
  )
}
