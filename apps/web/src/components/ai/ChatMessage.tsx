'use client'

import { Check, Copy, Loader2, RefreshCw, ThumbsDown, ThumbsUp } from 'lucide-react'
import dynamic from 'next/dynamic'
import { useTranslations } from 'next-intl'
import { memo, useState } from 'react'
import { GoalDraftCards } from '@/components/ai/goal-draft-cards'
import { ToolActivity } from '@/components/ai-elements/tool-activity'
import { useSubmitFeedback } from '@/lib/api/ai'
import type { ChatMessageData } from '@/lib/chat/messages'
import { formatChatError } from '@/lib/chat/messages'
import { cn } from '@/lib/utils'
import { dedupeRouteVideos } from './RouteVideo'
import { SafetyCard } from './SafetyCard'
import { SourceCard } from './SourceCard'

// 浮動入口掛在全站，等有回答需要顯示時才載入 Markdown。
export const MarkdownContent = dynamic(() => import('./ChatAnswer'))

// ChatMessageData 型別（定義在 lib/chat/messages，與 useChatSession 共用）
// =============================================
export type { ChatMessageData }

interface ChatMessageProps {
  message: ChatMessageData
  isLast?: boolean
  onRegenerate?: () => void
  onDraftAccessDenied?: () => void
  isPending?: boolean
}

// memo：串流時只有內容變動的那一則（最後一則）重繪；onRegenerate 需為穩定參考
export const ChatMessage = memo(function ChatMessage({
  message,
  isLast = false,
  onRegenerate,
  onDraftAccessDenied,
  isPending = false,
}: ChatMessageProps) {
  const t = useTranslations('Chat')
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false)
  const [copied, setCopied] = useState(false)
  const { mutate: submitFeedback } = useSubmitFeedback()

  const sources = message.sources?.filter(
    (s) => s?.title?.trim() && ['route', 'crag', 'video'].includes(s.type)
  )
  const isUser = message.role === 'user'
  if (!isUser && message.safety !== undefined) return <SafetyCard notice={message.safety} />
  const hasToolProgress = !!message.toolProgress && message.toolProgress.length > 0
  const hasDrafts = !!message.drafts && message.drafts.length > 0
  // 工具執行中由 ToolActivity 的摺疊列負責 loading；其餘等待時間顯示狀態文字：
  // 尚未呼叫工具 → 思考中；工具都完成、答案還沒出來 → 正在整理回答（agent 在此階段一次回傳整段答案，沒有 token）
  const isToolRunning = !!message.toolProgress?.some((p) => p.status === 'executing')
  const showThinking = !isUser && !!message.isStreaming && !message.content && !isToolRunning
  const waitingLabel = hasToolProgress ? t('composing') : t('thinking')

  // 錯誤 / 中斷提示依 status 顯示，不寫進 content（content 會進對話歷史）
  const errorText = message.error ? formatChatError(t, message.error) : null
  const isStopped = message.status === 'stopped'

  // 非串流的空訊息不渲染，避免空白氣泡（串流中改顯示思考中 / 工具過程）
  if (
    !isUser &&
    !message.content &&
    !message.isStreaming &&
    !hasToolProgress &&
    !hasDrafts &&
    !errorText &&
    !isStopped
  )
    return null

  const handleCopy = async () => {
    await navigator.clipboard.writeText(dedupeRouteVideos(message.content))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleFeedback = (score: 1 | 5) => {
    if (!message.queryId || feedbackSubmitted) return
    submitFeedback(
      { query_id: message.queryId, score },
      { onSuccess: () => setFeedbackSubmitted(true) }
    )
  }

  return (
    <div className={cn('flex', isUser ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'min-w-0 space-y-2 [overflow-wrap:anywhere]',
          isUser ? 'max-w-[85%]' : 'w-full'
        )}
      >
        {/* 工具使用過程（僅助理訊息，仿 Claude 摺疊列） */}
        {!isUser && hasToolProgress && (
          <ToolActivity
            events={message.toolProgress ?? []}
            isStreaming={!!message.isStreaming}
            className="pl-1"
          />
        )}

        {/* 串流中尚無內容：思考中提示 */}
        {showThinking && (
          <p className="flex items-center gap-1.5 pl-1 text-sm text-muted-foreground">
            <Loader2 className="size-3.5 shrink-0 animate-spin" />
            <span className="text-shimmer">{waitingLabel}</span>
          </p>
        )}

        {/* 訊息氣泡 */}
        {(isUser || message.content) && (
          <div
            className={cn(
              'text-sm leading-relaxed',
              isUser
                ? 'rounded-2xl px-4 py-2.5 bg-primary text-primary-foreground rounded-br-sm'
                : 'text-foreground'
            )}
          >
            {isUser ? (
              <span className="whitespace-pre-wrap">{message.content}</span>
            ) : (
              <MarkdownContent text={message.content} sources={sources} />
            )}
          </div>
        )}

        {/* 沒有任何內容的錯誤：提示本身就是氣泡 */}
        {errorText && !message.content && (
          <div className="rounded-2xl rounded-bl-sm bg-muted px-4 py-2.5 text-sm leading-relaxed text-foreground">
            <span className="whitespace-pre-wrap">{errorText}</span>
          </div>
        )}

        {/* 已有部分內容的錯誤 / 使用者中斷：在氣泡下方附註 */}
        {errorText && message.content && (
          <p className="pl-1 text-xs text-muted-foreground">{errorText}</p>
        )}
        {isStopped && <p className="pl-1 text-xs text-muted-foreground">{t('stopped')}</p>}

        {/* 目標變更草稿卡（僅助理訊息；票證只在記憶體，不進聊天歷史） */}
        {!isUser && hasDrafts && (
          <GoalDraftCards drafts={message.drafts ?? []} onAccessDenied={onDraftAccessDenied} />
        )}

        {/* 來源卡片（僅助理訊息） */}
        {!isUser && sources && sources.length > 0 && (
          <details className="space-y-1.5 pl-1">
            <summary className="cursor-pointer text-xs text-muted-foreground">
              {t('sources')} ({sources.length})
            </summary>
            {sources.map((source) => (
              <SourceCard key={source.type + source.id} source={source} />
            ))}
          </details>
        )}

        {/* 操作按鈕列（僅助理訊息，串流結束後才顯示） */}
        {!isUser && !message.isStreaming && message.content && (
          <div className="flex items-center gap-1 pl-1">
            {/* 複製按鈕 */}
            <button
              onClick={handleCopy}
              className="rounded p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              aria-label={t('copyAria')}
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-green-600" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>

            {/* 重新生成按鈕（僅最後一則 AI 訊息；錯誤訊息不提供，後端可能沒有寫入這一輪） */}
            {isLast && onRegenerate && message.status !== 'error' && (
              <button
                onClick={onRegenerate}
                disabled={isPending}
                className="rounded p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors disabled:opacity-40"
                aria-label={t('regenerateAria')}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', isPending && 'animate-spin')} />
              </button>
            )}

            {/* 回饋按鈕（需有 queryId） */}
            {message.queryId &&
              (feedbackSubmitted ? (
                <span className="text-xs text-muted-foreground">{t('thanksFeedback')}</span>
              ) : (
                <>
                  <button
                    onClick={() => handleFeedback(5)}
                    className="rounded p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    aria-label={t('goodAria')}
                  >
                    <ThumbsUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => handleFeedback(1)}
                    className="rounded p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    aria-label={t('badAria')}
                  >
                    <ThumbsDown className="h-3.5 w-3.5" />
                  </button>
                </>
              ))}
          </div>
        )}
      </div>
    </div>
  )
})
