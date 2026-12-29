'use client'

import type { GoalPreview } from '@nobodyclimb/types'
import { useTranslations } from 'next-intl'

interface PreviewDiffCardProps {
  preview: GoalPreview
  proposedValue?: string
}

export function PreviewDiffCard({ preview, proposedValue }: PreviewDiffCardProps) {
  const t = useTranslations('Chat')
  return (
    <div className="space-y-2 rounded-lg bg-muted/60 p-2 text-xs">
      {preview.rows.map((row) => (
        <dl key={row.key} className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <dt className="text-muted-foreground">{t('drafts.preview.from')}</dt>
            <dd className="break-words text-sm">
              {row.key === 'status'
                ? t('drafts.preview.active')
                : (row.from ?? t('drafts.preview.empty'))}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground">{t('drafts.preview.to')}</dt>
            <dd aria-live="polite" className="break-words text-sm font-semibold">
              {row.key === 'status'
                ? t('drafts.preview.achieved')
                : (proposedValue ?? row.to) || t('drafts.preview.empty')}
            </dd>
          </div>
        </dl>
      ))}
      <p className="text-muted-foreground">{t('drafts.preview.constraint')}</p>
    </div>
  )
}
