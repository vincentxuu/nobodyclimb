'use client'

import { parseSafetyNotice, type SafetyNotice } from '@nobodyclimb/types'
import { Phone, ShieldAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { cn } from '@/lib/utils'

export function SafetyCard({ notice }: { notice: SafetyNotice | null }) {
  const t = useTranslations('Chat')
  const card = parseSafetyNotice(notice)
  if (!card) return <p role="alert">{t('safety.unavailable')}</p>
  const urgent = card.level === 'emergency'
  const heading = t(`safety.${card.level}`)
  const action =
    'inline-flex min-h-11 items-center gap-2 rounded-lg border border-current px-3 py-2 text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2'
  return (
    <section
      role={urgent ? 'alert' : 'status'}
      aria-label={heading}
      className={cn(
        'min-w-0 space-y-3 rounded-xl border p-4 text-foreground [overflow-wrap:anywhere]',
        urgent ? 'border-red-500 bg-red-50 dark:bg-red-950' : 'border-border bg-muted'
      )}
    >
      <h3 className="flex items-center gap-2 text-base font-semibold">
        <ShieldAlert aria-hidden className="size-5 shrink-0" />
        {heading}
      </h3>
      <p className="whitespace-pre-wrap text-sm leading-relaxed">{card.message}</p>
      {card.links.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {card.links.map(({ label, href }) =>
            href.startsWith('/') ? (
              <Link key={href} className={action} href={href}>
                {label}
              </Link>
            ) : (
              <a
                key={href}
                className={action}
                href={href}
                rel="noreferrer"
                referrerPolicy="no-referrer"
              >
                {href.startsWith('tel:') && <Phone aria-hidden className="size-4 shrink-0" />}
                {label}
              </a>
            )
          )}
        </div>
      )}
    </section>
  )
}
