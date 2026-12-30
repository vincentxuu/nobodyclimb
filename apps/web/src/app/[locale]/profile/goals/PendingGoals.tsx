'use client'

import { useLocale, useNow, useTranslations } from 'next-intl'
import { useState } from 'react'
import { GoalDraftCards } from '@/components/ai/goal-draft-cards'
import { Button } from '@/components/ui/button'
import type { usePendingGoals } from '@/hooks/api/usePendingGoals'
import { toIntlLocale } from '@/lib/date-locale'

export default function PendingGoals({
  list,
  resume,
  cards,
  removeInvalidCard,
  onAccessDenied,
}: ReturnType<typeof usePendingGoals> & { onAccessDenied: () => void }) {
  const t = useTranslations('ProfileGoals')
  const chat = useTranslations('Chat')
  const locale = useLocale()
  const [stale, setStale] = useState(false)
  const now = useNow(list.data?.length ? { updateInterval: 1000 } : undefined)
  const pending =
    list.data?.filter(
      (d) => Date.parse(d.expires_at) > now.getTime() && !cards.some((c) => c.id === d.id)
    ) ?? []
  if (!pending.length && !cards.length && !list.isError && !resume.isError && !stale) return null
  return (
    <section
      className="mb-6 space-y-3 rounded-xl border border-border bg-card p-4 text-foreground"
      aria-labelledby="pending-goals-title"
    >
      <h2 className="font-semibold" id="pending-goals-title">
        {t('drafts.title')}
      </h2>
      {list.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          {t('drafts.loadError')}
          <Button variant="secondary" onClick={() => list.refetch()} disabled={list.isFetching}>
            {t('drafts.retry')}
          </Button>
        </div>
      ) : (
        pending.length > 0 && (
          <>
            <p className="text-sm leading-6" id="resume-hint">
              {t('drafts.hint')}
            </p>
            <ul className="divide-y divide-border">
              {pending.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                    <p>
                      {chat(`drafts.action.${d.action}`)} · {d.goal_title}
                    </p>
                    <time dateTime={d.expires_at} className="text-xs text-muted-foreground">
                      {t('drafts.expires', {
                        date: new Date(d.expires_at).toLocaleString(toIntlLocale(locale), {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        }),
                      })}
                    </time>
                  </div>
                  <Button
                    aria-describedby="resume-hint"
                    disabled={resume.isPending || list.isFetching}
                    onClick={() => {
                      setStale(false)
                      resume.mutate(d)
                    }}
                  >
                    {t('drafts.resume')}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )
      )}
      {resume.isError && (
        <p role="alert" className="text-sm text-destructive">
          {['404', '409', '410'].includes(resume.error.message)
            ? t('drafts.stale')
            : t('drafts.failed')}
        </p>
      )}
      {stale && !resume.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t('drafts.stale')}
        </p>
      )}
      <GoalDraftCards
        drafts={cards}
        onAccessDenied={onAccessDenied}
        onInvalidCard={(invalid) => {
          removeInvalidCard(invalid)
          setStale(true)
        }}
      />
    </section>
  )
}
