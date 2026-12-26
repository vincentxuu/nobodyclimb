/**
 * CWA 天氣資料的多語系處理。
 *
 * CWA 只提供中文描述（例如「陰短暫陣雨」「稍有寒意」）。做法比照 Open-Meteo、Home Assistant：
 * 不翻譯原文，而是把天氣代碼歸成少數固定狀態，再翻譯這些狀態。
 * 繁中頁直接顯示 CWA 原文（比歸類後的狀態精確），其他語系顯示翻譯後的狀態。
 *
 * 代碼與描述的對應見 CWA 天氣圖示對照表 https://www.cwa.gov.tw/V8/C/K/Weather_Icon.html
 * （01–42 是圖示分類，一個代碼對應多種描述，例如 11 包含「陰短暫雨」「陰短暫陣雨」等）
 */

export type WeatherCondition =
  | 'clear'
  | 'partlyCloudy'
  | 'cloudy'
  | 'overcast'
  | 'showers'
  | 'rain'
  | 'thunderstorm'
  | 'fog'
  | 'rainOrSnow'
  | 'snow'

const CODE_GROUPS: Array<[WeatherCondition, number[]]> = [
  ['clear', [1]],
  ['partlyCloudy', [2, 3]],
  ['cloudy', [4, 5, 6]],
  ['overcast', [7]],
  // 短暫、局部、午後的陣雨（含伴隨霧）
  ['showers', [8, 9, 10, 11, 19, 20, 29, 30, 31, 32, 38, 39]],
  ['rain', [12, 13, 14]],
  ['thunderstorm', [15, 16, 17, 18, 21, 22, 33, 34, 35, 36, 41]],
  ['fog', [24, 25, 26, 27, 28]],
  ['rainOrSnow', [23, 37]],
  ['snow', [42]],
]

const CONDITION_BY_CODE = new Map<number, WeatherCondition>(
  CODE_GROUPS.flatMap(([condition, codes]) => codes.map((code) => [code, condition] as const))
)

/**
 * 依天氣代碼取得狀態；沒有代碼時（舊版後端、資料缺漏）從中文描述推斷，
 * 順序由最嚴重的天氣開始比對。
 */
export function getWeatherCondition(
  code: number | null | undefined,
  text: string | null | undefined
): WeatherCondition | null {
  if (code != null) {
    const condition = CONDITION_BY_CODE.get(code)
    if (condition) return condition
  }
  if (!text) return null
  if (text.includes('雪')) return text.includes('雨') ? 'rainOrSnow' : 'snow'
  if (text.includes('雷')) return 'thunderstorm'
  if (text.includes('雨')) return /短暫|局部|午後/.test(text) ? 'showers' : 'rain'
  if (text.includes('霧')) return 'fog'
  if (text.startsWith('陰') && !text.includes('時')) return 'overcast'
  if (text.startsWith('晴')) return text === '晴天' || text === '晴' ? 'clear' : 'partlyCloudy'
  if (text.includes('雲') || text.includes('陰')) return 'cloudy'
  return null
}

export const WEATHER_CONDITION_KEYS = {
  clear: 'conditionClear',
  partlyCloudy: 'conditionPartlyCloudy',
  cloudy: 'conditionCloudy',
  overcast: 'conditionOvercast',
  showers: 'conditionShowers',
  rain: 'conditionRain',
  thunderstorm: 'conditionThunderstorm',
  fog: 'conditionFog',
  rainOrSnow: 'conditionRainOrSnow',
  snow: 'conditionSnow',
} as const satisfies Record<WeatherCondition, string>

export const WEATHER_CONDITION_COLORS: Record<WeatherCondition, string> = {
  clear: 'text-yellow-500',
  partlyCloudy: 'text-yellow-500',
  cloudy: 'text-gray-500',
  overcast: 'text-gray-500',
  showers: 'text-blue-500',
  rain: 'text-blue-500',
  thunderstorm: 'text-purple-500',
  fog: 'text-gray-500',
  rainOrSnow: 'text-sky-500',
  snow: 'text-sky-500',
}

// CWA 舒適度指數的 6 個等級
const COMFORT_KEYS = {
  非常寒冷: 'comfortVeryCold',
  寒冷: 'comfortCold',
  稍有寒意: 'comfortCool',
  舒適: 'comfortComfortable',
  悶熱: 'comfortMuggy',
  易中暑: 'comfortHeatRisk',
} as const

export type ComfortKey = (typeof COMFORT_KEYS)[keyof typeof COMFORT_KEYS]

/**
 * 舒適度描述轉成翻譯 key。描述可能是單一等級（「稍有寒意」）或區間（「舒適至悶熱」）。
 * 有無法辨識的等級時回傳 null，由呼叫端決定不顯示。
 */
export function getComfortKeys(text: string | null | undefined): ComfortKey[] | null {
  if (!text) return null
  const keys = text
    .split('至')
    .map((part) => COMFORT_KEYS[part.trim() as keyof typeof COMFORT_KEYS] as ComfortKey | undefined)
  if (keys.length > 2 || keys.some((key) => !key)) return null
  return keys as ComfortKey[]
}
