import { Env, TideDay, TideEvent, TideForecast } from '../../types'

// 中央氣象署「潮汐預報－未來 1 個月潮汐預報」
// 文件：https://opendata.cwa.gov.tw/opendatadoc/Forecast/F-A0021-001.pdf
const CWA_TIDE_URL = 'https://opendata.cwa.gov.tw/api/v1/rest/datastore/F-A0021-001'

// CWA 每天更新一次，快取 6 小時
const CACHE_TTL_SECONDS = 6 * 60 * 60
const DEFAULT_DAYS = 3

const TIDE_RANGE: Record<string, TideDay['tideRange']> = { 大: 'large', 中: 'medium', 小: 'small' }
const TIDE_TYPE: Record<string, TideEvent['type']> = { 滿潮: 'high', 乾潮: 'low' }

/** 台灣時間的今天（yyyy-MM-dd），與 Worker 所在時區無關 */
export function taipeiToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(now)
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

// CWA 的 DateTime 沒帶時區時視為台灣時間
function withTaipeiOffset(dateTime: string): string {
  return /([+-]\d{2}:?\d{2}|Z)$/.test(dateTime) ? dateTime : `${dateTime}+08:00`
}

// CWA 回應的欄位（只列用到的；每個欄位都可能缺漏，逐一防呆）
interface CwaTideTime {
  DateTime?: string
  Tide?: string
  TideHeights?: { AboveLocalMSL?: number | string }
}
interface CwaTideDaily {
  Date?: string
  TideRange?: string
  Time?: CwaTideTime[]
}
interface CwaTideLocation {
  LocationId?: string
  LocationName?: string
  Latitude?: number | string
  Longitude?: number | string
  TimePeriods?: { Daily?: CwaTideDaily[] }
}
interface CwaTideResponse {
  records?: { TideForecasts?: Array<{ Location?: CwaTideLocation }> }
}

/**
 * 解析 F-A0021-001 的回應，取 fromDate（含）起 days 天。
 * 結構：records.TideForecasts[0].Location.TimePeriods.Daily[]，
 * 每天有 Date、TideRange、Time[]（DateTime、Tide、TideHeights.AboveLocalMSL）。
 * 一天可能只有 1 次或多次乾滿潮（全日潮、半日潮），都是正常情形。
 * 結構不符時回傳 null。
 */
export function parseTideResponse(
  json: unknown,
  fromDate: string,
  days: number = DEFAULT_DAYS
): Omit<TideForecast, 'distanceMeters'> | null {
  const location = (json as CwaTideResponse | null)?.records?.TideForecasts?.[0]?.Location
  const daily = location?.TimePeriods?.Daily
  if (!location || !Array.isArray(daily)) return null

  const result: TideDay[] = daily
    .filter((day): day is CwaTideDaily & { Date: string } => typeof day?.Date === 'string')
    .filter((day) => day.Date >= fromDate)
    .sort((a, b) => a.Date.localeCompare(b.Date))
    .slice(0, days)
    .map((day) => ({
      date: day.Date,
      tideRange: (day.TideRange && TIDE_RANGE[day.TideRange]) || null,
      events: (Array.isArray(day.Time) ? day.Time : [])
        .filter(
          (t): t is CwaTideTime & { DateTime: string; Tide: string } =>
            typeof t?.DateTime === 'string' && typeof t.Tide === 'string' && t.Tide in TIDE_TYPE
        )
        .map((t) => ({
          time: withTaipeiOffset(t.DateTime),
          type: TIDE_TYPE[t.Tide],
          heightCm: toNumber(t.TideHeights?.AboveLocalMSL),
        }))
        .sort((a, b) => a.time.localeCompare(b.time)),
    }))

  return {
    locationId: String(location.LocationId ?? ''),
    locationName: String(location.LocationName ?? ''),
    latitude: toNumber(location.Latitude),
    longitude: toNumber(location.Longitude),
    days: result,
  }
}

/**
 * 取得預報點的潮汐預報（今天起 3 天）。CWA 失敗時回傳 null，且不快取。
 */
export async function getTideForecast(
  env: Env,
  locationId: string,
  now: Date = new Date()
): Promise<Omit<TideForecast, 'distanceMeters'> | null> {
  const today = taipeiToday(now)
  const cacheKey = `tide:${locationId}:${today}`

  try {
    const cached = await env.CACHE.get(cacheKey)
    if (cached) return JSON.parse(cached)
  } catch (cacheError) {
    console.error('Tide cache read error:', cacheError)
  }

  try {
    const url = new URL(CWA_TIDE_URL)
    url.searchParams.set('Authorization', env.CWA_API_KEY)
    url.searchParams.set('format', 'JSON')
    url.searchParams.set('LocationId', locationId)

    const response = await fetch(url.toString(), { signal: AbortSignal.timeout(10_000) })
    if (!response.ok) {
      console.error(`CWA tide API error: ${response.status} ${response.statusText}`)
      return null
    }

    const forecast = parseTideResponse(await response.json(), today)
    if (!forecast || forecast.days.length === 0) {
      console.error(`CWA tide API returned no data for ${locationId}`)
      return null
    }

    try {
      await env.CACHE.put(cacheKey, JSON.stringify(forecast), { expirationTtl: CACHE_TTL_SECONDS })
    } catch (cacheError) {
      console.error('Tide cache write error:', cacheError)
    }
    return forecast
  } catch (error) {
    console.error('CWA tide API request failed:', error)
    return null
  }
}

/** 兩點的大圓距離（公尺） */
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return Math.round(6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)))
}
