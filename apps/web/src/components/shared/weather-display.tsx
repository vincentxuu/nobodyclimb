'use client'

import { AlertCircle, Cloud, Droplets, Loader2, ThermometerSun } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useMemo, useState } from 'react'
import { weatherService } from '@/lib/api/services'
import { toIntlLocale } from '@/lib/date-locale'
import { Weather } from '@/lib/types'
import {
  getComfortKeys,
  getWeatherCondition,
  WEATHER_CONDITION_COLORS,
  WEATHER_CONDITION_KEYS,
} from '@/lib/weather-i18n'

interface WeatherDisplayProps {
  /** 查詢天氣用的中文地址（CWA 只認中文地名） */
  location: string
  /** 非繁中頁顯示的地點名稱（例如在地化後的岩場地址）；沒給就不顯示地點 */
  locationLabel?: string
  latitude?: number
  longitude?: number
  compact?: boolean
  showForecast?: boolean
  className?: string
}

// 預報時段數常數（7天 × 2時段）
const FORECAST_PERIODS = 14

// 格式化數值顯示，null 時顯示 "--"
function formatTemp(value: number | null): string {
  return value !== null ? `${value}` : '--'
}

function formatPercent(value: number | null): string {
  return value !== null ? `${value}%` : '--%'
}

// 格式化日期顯示（含早晚時段）
function formatForecastDate(
  dateString: string,
  todayStr: string,
  tomorrowStr: string,
  t: ReturnType<typeof useTranslations>,
  locale: string
): string {
  const date = new Date(dateString)
  // 根據實際時間判斷早晚：06:00 為早，18:00 為晚
  const hour = date.getHours()
  const period = hour < 12 ? t('morning') : t('evening')

  let dayLabel: string
  if (date.toDateString() === todayStr) {
    dayLabel = t('today')
  } else if (date.toDateString() === tomorrowStr) {
    dayLabel = t('tomorrow')
  } else {
    // 星期縮寫依語系產生（zh：週日、en：Sun、ja：日）
    dayLabel = new Intl.DateTimeFormat(toIntlLocale(locale), { weekday: 'short' }).format(date)
  }

  return t('forecastLabel', { day: dayLabel, period })
}

export function WeatherDisplay({
  location,
  locationLabel,
  latitude,
  longitude,
  compact = false,
  showForecast = true,
  className = '',
}: WeatherDisplayProps) {
  const t = useTranslations('Weather')
  const locale = useLocale()
  const [weather, setWeather] = useState<Weather | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // 繁中頁直接顯示 CWA 原文，其他語系依天氣代碼翻譯
  const showOriginal = locale === 'zh'

  const conditionLabel = (text: string | null, code?: number | null) => {
    if (showOriginal && text) return text
    const condition = getWeatherCondition(code, text)
    return condition ? t(WEATHER_CONDITION_KEYS[condition]) : t('unknown')
  }

  const conditionColor = (text: string | null, code?: number | null) => {
    const condition = getWeatherCondition(code, text)
    return condition ? WEATHER_CONDITION_COLORS[condition] : 'text-gray-600'
  }

  const comfortLabel = (text: string | null | undefined) => {
    if (showOriginal) return text || null
    const keys = getComfortKeys(text)
    if (!keys) return null
    return keys.length === 2 ? t('comfortRange', { from: t(keys[0]), to: t(keys[1]) }) : t(keys[0])
  }

  // 預先計算今天和明天的日期字串，避免在每次迭代中重複計算
  const { todayStr, tomorrowStr } = useMemo(() => {
    const today = new Date()
    const tomorrow = new Date(today)
    tomorrow.setDate(tomorrow.getDate() + 1)
    return {
      todayStr: today.toDateString(),
      tomorrowStr: tomorrow.toDateString(),
    }
  }, [])

  useEffect(() => {
    const fetchWeather = async () => {
      try {
        setLoading(true)
        setError(null)

        let response
        // 優先使用地址字串（若包含區域資訊如「區」、「鄉」、「鎮」）
        // 因為地址字串通常包含更精確的縣市區域資訊
        const hasDistrictInfo = location && /[區鄉鎮]/.test(location)
        if (hasDistrictInfo) {
          response = await weatherService.getWeatherByLocation(location)
        } else if (latitude && longitude) {
          response = await weatherService.getWeatherByCoordinates(latitude, longitude)
        } else {
          response = await weatherService.getWeatherByLocation(location)
        }

        if (response.success && response.data) {
          setWeather(response.data)
        } else {
          setError(response.message || t('fetchFailed'))
        }
      } catch (err) {
        console.error('Failed to fetch weather:', err)
        setError(t('serviceUnavailable'))
      } finally {
        setLoading(false)
      }
    }

    fetchWeather()
  }, [location, latitude, longitude, t])

  if (loading) {
    return (
      <div className={`flex items-center justify-center p-4 ${className}`}>
        <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
        <span className="ml-2 text-sm text-gray-500">{t('loading')}</span>
      </div>
    )
  }

  if (error || !weather) {
    return (
      <div className={`flex items-center p-4 text-gray-500 ${className}`}>
        <AlertCircle className="h-5 w-5 text-gray-400" />
        <span className="ml-2 text-sm">{error || t('fetchFailed')}</span>
      </div>
    )
  }

  // 精簡模式
  if (compact) {
    return (
      <div
        className={`inline-flex items-center gap-2 rounded-lg bg-gray-100 px-4 py-2 ${className}`}
      >
        <Cloud className={`h-5 w-5 ${conditionColor(weather.condition, weather.conditionCode)}`} />
        <span className="text-lg font-medium">{formatTemp(weather.temperature)}°C</span>
        <div className="border-l border-gray-300 pl-2">
          <span className="text-sm text-gray-600">
            {conditionLabel(weather.condition, weather.conditionCode)}
          </span>
          <div className="flex items-center text-xs text-gray-500">
            <Droplets className="mr-1 h-3 w-3" />
            {formatPercent(weather.precipitation)}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={`rounded-lg bg-gray-100 p-6 ${className}`}>
      {/* 目前天氣 */}
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div
            className={`rounded-full bg-white p-2 ${conditionColor(weather.condition, weather.conditionCode)}`}
          >
            <Cloud className="h-6 w-6" />
          </div>
          <div>
            <p className="text-2xl font-semibold">{formatTemp(weather.temperature)}°C</p>
            {(showOriginal ? weather.location : locationLabel) && (
              <p className="text-sm text-gray-600">
                {showOriginal ? weather.location : locationLabel}
              </p>
            )}
          </div>
        </div>
        <div className="text-right">
          <p className="font-medium text-gray-700">
            {conditionLabel(weather.condition, weather.conditionCode)}
          </p>
          <div className="flex items-center justify-end gap-3 text-sm text-gray-500">
            <span className="flex items-center">
              <ThermometerSun className="mr-1 h-4 w-4" />
              {formatTemp(weather.minTemp)}° / {formatTemp(weather.maxTemp)}°
            </span>
            <span className="flex items-center">
              <Droplets className="mr-1 h-4 w-4" />
              {formatPercent(weather.precipitation)}
            </span>
          </div>
          {comfortLabel(weather.comfort) && (
            <p className="mt-1 text-xs text-gray-500">{comfortLabel(weather.comfort)}</p>
          )}
        </div>
      </div>

      {/* 天氣預報 */}
      {showForecast && weather.forecast.length > 0 && (
        <div className="border-t border-gray-200 pt-4">
          <h4 className="mb-3 text-sm font-medium text-gray-700">{t('forecastTitle')}</h4>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
            {weather.forecast.slice(0, FORECAST_PERIODS).map((day, index) => (
              <div key={`${day.date}-${index}`} className="rounded-lg bg-white p-2 text-center">
                <p className="text-xs font-medium text-gray-600">
                  {formatForecastDate(day.date, todayStr, tomorrowStr, t, locale)}
                </p>
                <p
                  className={`my-1 line-clamp-2 text-xs ${conditionColor(day.condition, day.conditionCode)}`}
                  title={conditionLabel(day.condition, day.conditionCode)}
                >
                  {conditionLabel(day.condition, day.conditionCode)}
                </p>
                <p className="text-sm font-medium">
                  {formatTemp(day.minTemp)}° / {formatTemp(day.maxTemp)}°
                </p>
                <p className="flex items-center justify-center text-xs text-blue-500">
                  <Droplets className="mr-0.5 h-3 w-3" />
                  {formatPercent(day.precipitation)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
