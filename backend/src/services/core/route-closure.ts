// 路線封閉 / 不建議攀登偵測
//
// routes.status 目前只有 published / draft（發布狀態），沒有「封閉」欄位；
// 封閉資訊只寫在 routes.description / routes.tips 的自由文字裡，例如
// 「路線上方於2016/06/04發生大規模落石，固定點已不存在，路線封閉」（龍洞後門 牛仔外角 等 5 條）、
// 「路線右側於2016/06/04發生大規模落石，建議不要攀登」、「請別爬，落石多」。
// 在資料有正式的狀態欄位之前，推薦 / 清單路徑都靠這裡的關鍵字判斷。
//
// 關鍵字刻意用「純子字串」而不是 regex，讓 JS 判斷（RAG 文件、SQL 結果）和 SQL 的 LIKE 排除條件
// 用同一份清單，兩邊不會各說各話。
// 不納入「路線上有老舊Bolt，請勿使用」：那是說舊 bolt 不要用，路線本身多半已重新打 bolt，不等於封閉。

export type RouteClosureStatus = 'closed' | 'not_recommended'

// 明確封閉：不可攀登
export const ROUTE_CLOSED_KEYWORDS = [
  '路線封閉',
  '已封閉',
  '封閉中',
  '禁攀',
  '禁止攀登',
  '禁止攀爬',
  '固定點已不存在',
] as const

// 資料明確建議不要攀登（落石等）：不可推薦，列出時要標示
export const ROUTE_NOT_RECOMMENDED_KEYWORDS = [
  '建議不要攀登',
  '建議勿攀',
  '請勿攀',
  '勿攀登',
  '請別爬',
  '不要攀爬',
] as const

export const ROUTE_CLOSURE_LABELS: Record<RouteClosureStatus, string> = {
  closed: '已封閉，不可攀登',
  not_recommended: '資料註明不建議攀登',
}

// 從一段或多段自由文字判斷封閉狀態；封閉優先於不建議
export function detectRouteClosure(
  ...texts: Array<string | null | undefined>
): RouteClosureStatus | null {
  const text = texts.filter((t): t is string => typeof t === 'string' && t.length > 0).join('\n')
  if (!text) return null
  if (ROUTE_CLOSED_KEYWORDS.some((k) => text.includes(k))) return 'closed'
  if (ROUTE_NOT_RECOMMENDED_KEYWORDS.some((k) => text.includes(k))) return 'not_recommended'
  return null
}

// SQL 版：排除封閉與不建議攀登的路線（推薦候選集用）
// 產生 ` AND NOT (col LIKE ? OR ...)`；NULL 欄位用 COALESCE 避免整列被 NOT(NULL) 濾掉
export function routeClosureExclusionSql(columns: string[]): { sql: string; binds: string[] } {
  const keywords = [...ROUTE_CLOSED_KEYWORDS, ...ROUTE_NOT_RECOMMENDED_KEYWORDS]
  const likes: string[] = []
  const binds: string[] = []
  for (const col of columns) {
    for (const k of keywords) {
      likes.push(`COALESCE(${col}, '') LIKE ?`)
      binds.push(`%${k}%`)
    }
  }
  return { sql: ` AND NOT (${likes.join(' OR ')})`, binds }
}

// 「推薦 / 建議 / 適合我 / 想爬」這類要挑路線給使用者的問題：封閉路線必須整條拿掉，不只是標示
const RECOMMENDATION_PATTERN = /推薦|建議|適合|想爬|可以爬|能爬|去爬|爬哪|挑幾條|下一條|recommend/i

export function isRecommendationQuery(query: string | null | undefined): boolean {
  return typeof query === 'string' && RECOMMENDATION_PATTERN.test(query)
}
