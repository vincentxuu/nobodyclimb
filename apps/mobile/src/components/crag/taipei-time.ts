/**
 * 台灣時間格式化。台灣沒有日光節約時間，固定 UTC+8 換算，
 * 不依賴 Hermes 對 Intl 時區的支援程度，也與手機所在時區無關。
 */

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

/** Date → 台灣時間 HH:mm */
export function formatTaipeiTime(date: Date | null): string {
  if (!date) return '--:--'
  return new Date(date.getTime() + TAIPEI_OFFSET_MS).toISOString().slice(11, 16)
}

/** 台灣日期（yyyy-MM-dd）→「12/10（週四）」 */
export function formatTaipeiDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]
  return `${month}/${day}（週${weekday}）`
}
