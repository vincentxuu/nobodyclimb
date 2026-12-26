'use client'

import type { TideDay, TideForecast } from '@nobodyclimb/types'
import { ArrowDown, ArrowUp, Waves } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useMemo } from 'react'
import { useCragTides } from '@/hooks/api/useCrags'
import { toIntlLocale } from '@/lib/date-locale'

interface TideCardProps {
  cragId: string
}

const TIDE_RANGE_KEYS = {
  large: 'tideRangeLarge',
  medium: 'tideRangeMedium',
  small: 'tideRangeSmall',
} as const satisfies Record<NonNullable<TideDay['tideRange']>, string>

/**
 * 岩場潮汐預報。沒有設定潮汐預報點的岩場（內陸岩場）、載入中或載入失敗時都不顯示，
 * 不影響頁面其他內容。
 */
export function TideCard({ cragId }: TideCardProps) {
  const { data } = useCragTides(cragId)
  if (!data || data.days.length === 0) return null
  return <TideCardContent forecast={data} />
}

function TideCardContent({ forecast }: { forecast: TideForecast }) {
  const t = useTranslations('CragPage')
  const locale = useLocale()

  const { formatDate, formatTime } = useMemo(() => {
    const intlLocale = toIntlLocale(locale)
    const dateFormatter = new Intl.DateTimeFormat(intlLocale, {
      timeZone: 'Asia/Taipei',
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
    })
    const timeFormatter = new Intl.DateTimeFormat(intlLocale, {
      timeZone: 'Asia/Taipei',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    return {
      // date 是台灣日期（yyyy-MM-dd），以台灣中午建立 Date，避免跨日
      formatDate: (date: string) => dateFormatter.format(new Date(`${date}T12:00:00+08:00`)),
      formatTime: (iso: string) => timeFormatter.format(new Date(iso)),
    }
  }, [locale])

  const distanceKm =
    forecast.distanceMeters != null ? (forecast.distanceMeters / 1000).toFixed(1) : null

  return (
    <div className="rounded-lg bg-gray-100 p-6">
      <div className="mb-4 flex items-baseline justify-between">
        <h3 className="flex items-center gap-1.5 text-base font-medium text-gray-800">
          <Waves className="h-5 w-5 text-sky-600" aria-hidden="true" />
          {t('tideTitle')}
        </h3>
        <span className="text-xs text-gray-500">{t('taiwanTime')}</span>
      </div>

      <div className="space-y-2">
        {forecast.days.map((day) => (
          <div key={day.date} className="rounded-lg bg-white p-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-sm font-medium text-gray-700">{formatDate(day.date)}</span>
              {day.tideRange && (
                <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs text-sky-700">
                  {t(TIDE_RANGE_KEYS[day.tideRange])}
                </span>
              )}
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {day.events.map((event) => (
                <li key={event.time} className="flex items-center gap-1 text-sm">
                  {event.type === 'high' ? (
                    <ArrowUp className="h-4 w-4 text-sky-600" aria-hidden="true" />
                  ) : (
                    <ArrowDown className="h-4 w-4 text-amber-600" aria-hidden="true" />
                  )}
                  <span className="text-gray-600">
                    {event.type === 'high' ? t('tideHigh') : t('tideLow')}
                  </span>
                  <span className="font-semibold tabular-nums">{formatTime(event.time)}</span>
                  {event.heightCm != null && (
                    <span className="text-xs text-gray-500">
                      {t('tideHeight', { height: event.heightCm })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <p className="mt-3 text-xs text-gray-500">{t('tideDisclaimer')}</p>
      {distanceKm && (
        <p className="mt-1 text-xs text-gray-400">{t('tideSource', { distance: distanceKm })}</p>
      )}
      {/* CWA 預報點名稱只有繁中，其他語系不顯示 */}
      {locale === 'zh' && forecast.locationName && (
        <p className="text-xs text-gray-400">
          {t('tideSourcePoint', { name: forecast.locationName })}
        </p>
      )}
    </div>
  )
}
