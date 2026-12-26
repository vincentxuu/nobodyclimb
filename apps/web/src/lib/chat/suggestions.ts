import { routeVideoKey } from './route-video'

// 建議問題題庫放在 messages 的 Chat.suggestionPool（依語言切換），每次隨機取 count 題
// Fisher–Yates 洗牌：sort(() => Math.random() - 0.5) 的分布不均勻，且結果依引擎的排序實作而異
export function pickRandomSuggestions(
  pool: readonly string[],
  count = 3,
  random: () => number = Math.random
): string[] {
  const shuffled = [...pool]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  return shuffled.slice(0, Math.max(0, count))
}

// 建議按鈕顯示與送出的內容相同，避免路線網址被當成下個問題的一部分。
export function normalizeSuggestions(questions: string[]): string[] {
  const plain = questions
    .filter((q) => typeof q === 'string')
    .map((q) => {
      // 舊追問可能在路線名稱後附了一個系統影片按鈕。一般具名影片仍保留標題。
      let previousRouteEnd = -1
      return q
        .replace(
          /([ \t]*)\[([^\]\n]+)\]\(((?:\/|https?:\/\/)[^()\n]*(?:\([^()\n]*\)[^()\n]*)*)\)/g,
          (raw, space: string, label: string, href: string, index: number) => {
            if (index === previousRouteEnd && routeVideoKey(label, href)) {
              previousRouteEnd = index + raw.length
              return ''
            }
            previousRouteEnd = /^\/crag\/[^/]+\/route\//.test(href) ? index + raw.length : -1
            return space + label.replace(/^\*\*(.+)\*\*$/, '$1')
          }
        )
        .trim()
    })
  return [...new Set(plain.filter(Boolean))]
}
