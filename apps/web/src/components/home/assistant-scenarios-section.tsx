'use client'

import { ASSISTANT_INJURY_SHORTCUT, ASSISTANT_SCENARIOS } from '@nobodyclimb/constants'
import {
  ArrowRight,
  Backpack,
  BookOpen,
  ClipboardList,
  Dumbbell,
  HeartPulse,
  Map,
  Mountain,
  Users,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { cn } from '@/lib/utils'

const icons = {
  climbing: ClipboardList,
  crags: Mountain,
  trips: Map,
  training: Dumbbell,
  gear: Backpack,
  learning: BookOpen,
  community: Users,
}

export function AssistantScenariosSection() {
  const t = useTranslations('HomePage')
  return (
    <nav aria-labelledby="assistant-heading" className="bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-4 py-10 md:px-8 md:py-16">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h2 id="assistant-heading" className="text-2xl font-bold md:text-3xl">
            {t('assistant.title')}
          </h2>
          <Link
            href={ASSISTANT_INJURY_SHORTCUT.href}
            prefetch={false}
            className="flex min-h-11 items-center gap-2 rounded-lg px-2 py-1 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <HeartPulse aria-hidden="true" className="size-5 shrink-0" />
            <span>
              <span className="block text-sm font-semibold">{t('assistant.injury.label')}</span>
              <span className="block text-xs text-muted-foreground">
                {t('assistant.injury.description')}
              </span>
            </span>
            <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
          </Link>
        </div>
        <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {ASSISTANT_SCENARIOS.map(({ id, href }) => {
            const Icon = icons[id]
            const personal = id === 'climbing'
            return (
              <li key={id} className={personal ? 'col-span-2' : undefined}>
                <Link
                  href={href}
                  prefetch={false}
                  className={cn(
                    'flex h-full flex-col gap-1 rounded-lg border p-4 transition-colors hover:border-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground md:p-5',
                    personal
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'bg-card text-card-foreground hover:bg-muted'
                  )}
                >
                  <span className="mb-3 flex items-center justify-between">
                    <Icon aria-hidden="true" className="size-6" />
                    <ArrowRight aria-hidden="true" className="size-4" />
                  </span>
                  <span className="font-semibold md:text-lg">{t(`assistant.${id}.label`)}</span>
                  <span className={cn('text-sm', !personal && 'text-muted-foreground')}>
                    {t(`assistant.${id}.description`)}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
    </nav>
  )
}
