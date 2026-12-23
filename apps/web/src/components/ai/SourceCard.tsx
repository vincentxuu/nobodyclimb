'use client'

import { MapPin, MountainSnow, Video } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import type { AISource } from '@/lib/api/ai'
import { cn } from '@/lib/utils'

const TYPE_ICON: Record<AISource['type'], React.ElementType> = {
  route: MountainSnow,
  crag: MapPin,
  video: Video,
}

interface SourceCardProps {
  source: AISource
  className?: string
}

export function SourceCard({ source, className }: SourceCardProps) {
  const t = useTranslations('Chat')
  const Icon = TYPE_ICON[source.type]
  if (!Icon || !source.title?.trim()) return null
  const label = t(`sourceType.${source.type}`)
  const isExternal = /^https?:\/\//i.test(source.url ?? '')
  const hasLink = isExternal || /^\/(?![\/\\])/.test(source.url ?? '')

  const content = (
    <div
      className={cn(
        'flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2',
        hasLink && 'hover:bg-muted/70 transition-colors cursor-pointer',
        className
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium">{source.title}</span>
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {label}
          </span>
        </div>
        {source.excerpt && (
          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{source.excerpt}</p>
        )}
      </div>
    </div>
  )

  if (!hasLink || !source.url) return content

  if (isExternal) {
    return (
      <a href={source.url} target="_blank" rel="noopener noreferrer">
        {content}
      </a>
    )
  }

  return (
    <Link href={source.url} target="_blank" rel="noopener noreferrer">
      {content}
    </Link>
  )
}
