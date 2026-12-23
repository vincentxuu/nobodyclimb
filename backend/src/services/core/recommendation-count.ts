import type { AISource } from '../../types'
import { detectRouteClosure, isRecommendationQuery } from './route-closure'

// 與 ROUTE_RECOMMENDATION_RULES 一致。明確指定條數時仍受 Hybrid 既有上限保護。
export const DEFAULT_RECOMMENDATIONS = 4
export const HYBRID_MAX_RECOMMENDATIONS = 6

/** 只認條數，不把使用者能力、已爬條數或 5.12 等難度當成需求。 */
export function requestedRecommendationCount(query: string): number | undefined {
  const text = query.normalize('NFKC')
  const intent = text.match(/推薦|推荐|建議|建议|幫我挑|幫我選|suggest|recommend/i)
  const request = intent ? text.slice(intent.index) : text
  const count = request.match(
    /(?<![.\d第十])([1-9]\d?|十[一二三四五六七八九]?|[一二兩两三四五六七八九])\s*[條条]/
  )
  if (count && !/(?:爬了|完攀|爬過|爬过)\s*$/.test(request.slice(0, count.index))) {
    const token = count[1].replace(/[兩两]/, '二')
    const digits = '一二三四五六七八九'
    if (token.startsWith('十')) return 10 + (token[1] ? digits.indexOf(token[1]) + 1 : 0)
    return Number(token) || digits.indexOf(token) + 1
  }
  if (/下一[條条]|下個挑戰|next route/i.test(request)) return 1
  const english = request.match(/(?:recommend|suggest|top)\s+(?:me\s+)?([1-9]\d?)\b(?!\.)/i)
  return english ? Number(english[1]) : undefined
}

export function recommendationLimit(query: string): number {
  return Math.min(
    requestedRecommendationCount(query) ?? DEFAULT_RECOMMENDATIONS,
    HYBRID_MAX_RECOMMENDATIONS
  )
}

// 自由文字只剔除能核對來源的獨立推薦列，不截斷段落、風險提醒、程式碼或追問。
export function limitRouteRecommendations(
  answer: string,
  query: string,
  sources: readonly AISource[]
): string {
  if (!isRecommendationQuery(query) && !/推荐|下一条|幫我挑|幫我選|suggest|next route/i.test(query))
    return answer
  if (/全部|所有|完整清單|完整列表|列出所有|all routes/i.test(query)) return answer
  const routes = new Set(sources.filter((s) => s.type === 'route' && s.url).map((s) => s.url))
  const limit = requestedRecommendationCount(query) ?? DEFAULT_RECOMMENDATIONS
  if (routes.size <= limit) return answer
  const selected = new Set<string>()
  let inCode = false
  const separator = answer.search(/---\s*SUGGESTIONS---/)
  const body = separator < 0 ? answer : answer.slice(0, separator)
  const filtered = body
    .split('\n')
    .filter((line) => {
      if (/^\s*(?:```|~~~)/.test(line)) inCode = !inCode
      if (inCode) return true
      if (
        detectRouteClosure(line) ||
        /⚠|風險|风险|危險|危险|落石|注意|警告|小心|請勿|不建議|禁止|安全|warning|caution|danger|risk/i.test(
          line
        )
      )
        return true
      const row = line.trimStart().replace(/^(?:[-*+]\s+|\d+[.)、]\s*)/, '')
      if (
        !/^(?:(?:\*\*)?(?:首選|首选|挑戰|挑战|備選|备选|推薦|推荐)(?:\*\*)?[：: ]*)?(?:[⛰🏔]\uFE0F?\s*)?(?:\*\*)?\[/u.test(
          row
        )
      )
        return true
      const links = Array.from(row.matchAll(/\[[^\]]+\]\((\/crag\/[^/]+\/route\/[^)]+)\)/g))
      if (links.length !== 1 || !routes.has(links[0][1])) return true
      const href = links[0][1]
      if (selected.has(href)) return true
      if (selected.size >= limit) return false
      selected.add(href)
      return true
    })
    .join('\n')
  return filtered + answer.slice(body.length)
}
