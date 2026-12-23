'use client'

import type { Root, RootContent } from 'hast'
import { useTranslations } from 'next-intl'

// 只替換系統產生的影片標籤，保留具名影片、一般連結與不同時間點。
export function routeVideoKey(label: string, href: string): string | null {
  if (!/^(觀看影片|观看影片|Watch video|動画を見る|동영상 보기)$/i.test(label.trim())) return null
  const match = href.match(
    /^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/watch\?v=|youtu\.be\/)([\w-]+)([&#?].*)?$/i
  )
  return match ? match[1] + (match[2] ?? '').replace(/^\?/, '&') : null
}

// 舊訊息可能同時在路線名稱與說明末尾附上同一支影片。按路線分開計算，
// 同一支影片可以屬於多條路線。只處理顯示副本，保留原始 Markdown。
export function dedupeRouteVideos(text: string): string {
  const seen = new Set<string>()
  let fence = ''
  return text
    .split('\n')
    .map((line) => {
      const marker = line.trimStart().match(/^```+|^~~~+/)?.[0]
      if (marker) {
        if (!fence) fence = marker
        else if (marker.startsWith(fence)) fence = ''
        return line
      }
      if (fence) return line
      let route = ''
      const content = line.replace(
        /`[^`]*`| ?\[([^\]]+)\]\(([^)]+)\)/g,
        (raw, label?: string, href?: string) => {
          if (!label || !href) return raw
          if (/^\/crag\/[^/]+\/route\//.test(href)) route = href
          if (!route) return raw
          const video = routeVideoKey(label, href)
          if (!video) return raw
          const key = JSON.stringify([route, video])
          if (seen.has(key)) return ''
          seen.add(key)
          return raw
        }
      )
      // 去除重複影片後再清理舊範例，只移除路線行內獨立的占位句。
      return route && !content.includes('`')
        ? content.replace(/。(?:[ \t]*(?:路線描述或比較說明|描述)。)+/g, '。')
        : content
    })
    .join('\n')
}

export function RouteVideoIcon({ route }: { route?: string }) {
  const t = useTranslations('Chat')
  const label = route ? t('watchRouteVideo', { route }) : t('watchVideo')
  return (
    <span className="inline-flex size-6 items-center justify-center align-middle" title={label}>
      <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
        <rect x="1" y="4" width="22" height="16" rx="4.5" fill="#f00" />
        <path d="M10 8.5v7l6-3.5z" fill="white" />
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  )
}

// 在 Streamdown 完成清理後只換掉連結內文，沿用原本的外部連結確認與鍵盤操作。
export function rehypeRouteVideos() {
  return (tree: Root) => {
    function visit(nodes: RootContent[]) {
      let route = ''
      for (const node of nodes) {
        if (node.type !== 'element') continue
        if (node.tagName !== 'a') {
          visit(node.children)
          continue
        }
        const href = String(node.properties.href ?? '')
        const child = node.children[0]
        if (/^\/crag\/[^/]+\/route\//.test(href)) {
          const name = child?.type === 'element' ? child.children[0] : child
          route = name?.type === 'text' ? name.value : ''
        }
        if (
          node.children.length === 1 &&
          child?.type === 'text' &&
          routeVideoKey(child.value, href)
        ) {
          node.children = [
            { type: 'element', tagName: 'route-video-icon', properties: { route }, children: [] },
          ]
        }
      }
    }
    visit(tree.children)
  }
}
