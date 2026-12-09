'use client'

import { Moon, Sunrise, Sunset } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useMemo } from 'react'
import { toIntlLocale } from '@/lib/date-locale'
import { getSunTimes } from '@/lib/sun-times'

interface SunTimesCardProps {
  latitude: number
  longitude: number
}

const taipeiToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date())

export function SunTimesCard({ latitude, longitude }: SunTimesCardProps) {
  const t = useTranslations('CragPage')
  const locale = useLocale()

  const times = useMemo(
    () => getSunTimes(taipeiToday(), latitude, longitude),
    [latitude, longitude]
  )

  // 一律以台灣時間顯示，與使用者所在時區無關
  const formatTime = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(toIntlLocale(locale), {
      timeZone: 'Asia/Taipei',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    return (date: Date | null) => (date ? formatter.format(date) : '--:--')
  }, [locale])

  const items = [
    {
      key: 'sunrise',
      icon: Sunrise,
      label: t('sunrise'),
      time: times.sunrise,
      color: 'text-orange-400',
    },
    {
      key: 'sunset',
      icon: Sunset,
      label: t('sunset'),
      time: times.sunset,
      color: 'text-orange-500',
    },
    {
      key: 'dusk',
      icon: Moon,
      label: t('civilDusk'),
      time: times.civilDusk,
      color: 'text-indigo-500',
    },
  ]

  return (
    <div className="rounded-lg bg-gray-100 p-6">
      <div className="mb-4 flex items-baseline justify-between">
        <h3 className="text-base font-medium text-gray-800">{t('conditionsSunTitle')}</h3>
        <span className="text-xs text-gray-500">{t('taiwanTime')}</span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {items.map(({ key, icon: Icon, label, time, color }) => (
          <div key={key} className="rounded-lg bg-white p-3 text-center">
            <Icon className={`mx-auto h-5 w-5 ${color}`} aria-hidden="true" />
            <p className="mt-1 text-xs text-gray-600">{label}</p>
            <p className="text-lg font-semibold tabular-nums">{formatTime(time)}</p>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-gray-500">{t('civilDuskHint')}</p>
    </div>
  )
}
