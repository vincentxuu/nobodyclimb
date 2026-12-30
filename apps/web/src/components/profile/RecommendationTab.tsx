'use client'

import { useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, RefreshCw, Sparkles } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { MarkdownContent } from '@/components/ai/ChatMessage'
import { SourceCard } from '@/components/ai/SourceCard'
import ProfilePageTitle from '@/components/profile/ProfilePageTitle'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/use-toast'
import { goalAccessDenied } from '@/hooks/api/usePendingGoals'
import { type Recommendation, useRecommendations, useTriggerRecommendation } from '@/lib/api/ai'
import { ownsChat, useChatOwner } from '@/lib/chat/owner'
import { toIntlLocale } from '@/lib/date-locale'

const ITEMS_PER_PAGE = 10

function RecommendationCard({
  recommendation,
  defaultExpanded = false,
}: {
  recommendation: Recommendation
  defaultExpanded?: boolean
}) {
  const t = useTranslations('ProfilePage')
  const locale = useLocale()
  const [expanded, setExpanded] = useState(defaultExpanded)
  const { answer, sources, context_ascents } = recommendation.recommendation
  const triggeredLabel =
    recommendation.triggered_by === 'ascent' ? t('triggeredByAscent') : t('triggeredManual')
  const date = new Date(recommendation.created_at).toLocaleDateString(toIntlLocale(locale))

  return (
    <div className="rounded-lg border border-border bg-card overflow-hidden">
      {/* 標頭列（點擊折疊/展開）*/}
      <button
        type="button"
        className="w-full flex items-center justify-between px-4 py-3 text-xs text-muted-foreground hover:bg-muted/40 transition-colors"
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="flex items-center gap-1.5">
          <Sparkles className="h-3 w-3" />
          {triggeredLabel}
          {context_ascents.length > 0 && (
            <span className="text-muted-foreground/60">
              · {t('basedOnAscents', { count: context_ascents.length })}
            </span>
          )}
        </span>
        <span className="flex items-center gap-2">
          <span>{date}</span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </span>
      </button>

      {/* 展開內容 */}
      {expanded && (
        <div className="px-4 pb-4 space-y-3 border-t border-border">
          {answer && (
            <div className="pt-3 text-sm text-foreground leading-relaxed">
              <MarkdownContent text={answer} sources={sources} />
            </div>
          )}

          {sources.length > 0 && (
            <div className="space-y-2">
              {sources.map((source) => (
                <SourceCard key={source.id} source={source} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function RecommendationSkeleton() {
  return (
    <div className="rounded-lg border border-border bg-card p-4 space-y-3 animate-pulse">
      <div className="h-4 w-32 rounded bg-muted" />
      <div className="h-16 w-full rounded bg-muted" />
      <div className="h-12 w-full rounded bg-muted" />
      <div className="h-12 w-full rounded bg-muted" />
    </div>
  )
}

export default function RecommendationTab() {
  const owner = useChatOwner()
  return owner ? <AccountRecommendations key={owner} owner={owner} /> : null
}

function LoadFailure({ retry }: { retry: () => void }) {
  const t = useTranslations('ProfilePage')
  return (
    <div role="alert">
      {t('toastLoadFailed')}{' '}
      <Button variant="outline" onClick={retry}>
        {t('retry')}
      </Button>
    </div>
  )
}

function AccountRecommendations({ owner }: { owner: string }) {
  const [denied, setDenied] = useState(false)
  const client = useQueryClient()
  useEffect(() => {
    if (denied) client.removeQueries({ queryKey: ['ai-recommendations', owner] })
  }, [client, denied, owner])
  if (denied) return <LoadFailure retry={() => setDenied(false)} />
  return <RecommendationList owner={owner} deny={setDenied} />
}

function RecommendationList({ owner, deny }: { owner: string; deny: (denied: boolean) => void }) {
  const t = useTranslations('ProfilePage')
  const { toast } = useToast()
  const {
    data: rows = [],
    isLoading,
    isFetching,
    hasNextPage,
    fetchNextPage,
    error,
    refetch,
  } = useRecommendations(owner, ITEMS_PER_PAGE)
  const triggerMutation = useTriggerRecommendation(owner)
  // 清單重讀逾時時仍保留本次生成的結果，收到同一筆後只顯示一次。
  const generated = triggerMutation.data
  const allItems =
    generated && !rows.some((item) => item.id === generated.id) ? [generated, ...rows] : rows
  const [polls, setPolls] = useState(0)
  const isPolling = !isLoading && !error && !allItems.length && polls < 3

  useEffect(() => {
    if (goalAccessDenied(error)) deny(true)
  }, [deny, error])

  // 每次讀取完成才排下一次，離開或切換帳號時移除計時器。
  useEffect(() => {
    if (!isPolling || isFetching || triggerMutation.isPending) return
    const timer = setTimeout(() => {
      if (!ownsChat(owner)) return
      setPolls((count) => count + 1)
      void refetch()
    }, 2000)
    return () => clearTimeout(timer)
  }, [isPolling, isFetching, owner, refetch, triggerMutation.isPending, polls])

  const handleLoadMore = () => {
    if (ownsChat(owner) && hasNextPage && !isFetching) void fetchNextPage({ cancelRefetch: false })
  }
  const handleRetrigger = () => {
    if (!ownsChat(owner) || triggerMutation.isPending) return
    triggerMutation.mutate(undefined, {
      onError: (error: unknown) => {
        if (!ownsChat(owner)) return
        if (goalAccessDenied(error)) return deny(true)
        const msg =
          (error as { response?: { data?: { error?: string } } })?.response?.data?.error ===
          'quota_exceeded'
            ? t('toastQuotaExceeded')
            : t('toastRecommendationFailed')
        toast({ title: msg, variant: 'destructive' })
      },
    })
  }

  if (goalAccessDenied(error)) return null
  if (error && !allItems.length)
    return (
      <LoadFailure
        retry={() => {
          if (ownsChat(owner)) void refetch()
        }}
      />
    )

  return (
    <div className="space-y-4">
      <ProfilePageTitle
        title={t('routeRecommendations')}
        isAI
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={handleRetrigger}
            disabled={triggerMutation.isPending}
            className="gap-1.5"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${triggerMutation.isPending ? 'animate-spin' : ''}`}
            />
            {t('reRecommend')}
          </Button>
        }
      />

      {/* 骨架屏（loading 或 polling 中）*/}
      {(isLoading || isPolling) && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t('recommendationGenerating')}</p>
          <RecommendationSkeleton />
        </div>
      )}

      {/* 空狀態（polling 結束仍無資料）*/}
      {!isLoading && !isPolling && allItems.length === 0 && (
        <div className="rounded-lg border border-dashed border-border py-12 text-center space-y-2">
          <Sparkles className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="text-sm text-muted-foreground">{t('recommendationEmpty')}</p>
          <Button variant="outline" size="sm" onClick={handleRetrigger} className="mt-2">
            {t('recommendNow')}
          </Button>
        </div>
      )}

      {/* 推薦列表 */}
      {allItems.length > 0 && (
        <div className="space-y-3">
          {allItems.map((rec, idx) => (
            <RecommendationCard key={rec.id} recommendation={rec} defaultExpanded={idx === 0} />
          ))}

          {hasNextPage && (
            <Button
              variant="ghost"
              className="w-full gap-1 text-muted-foreground"
              onClick={handleLoadMore}
              disabled={isFetching}
            >
              <ChevronDown className="h-4 w-4" />
              {t('loadMore')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
