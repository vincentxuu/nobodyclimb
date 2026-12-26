'use client'

import type { Element, Root, RootContent } from 'hast'
import { useTranslations } from 'next-intl'

import { routeVideoKey } from '@/lib/chat/route-video'

export { routeVideoKey }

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

// 同時支援 [**路線**](url) 與 **[路線](url)**，不拆開其他混合內容。
function inlineLink(node: RootContent): Element | undefined {
  if (node.type !== 'element') return
  if (node.tagName === 'a') return node
  if (['strong', 'em'].includes(node.tagName) && node.children.length === 1) {
    return inlineLink(node.children[0])
  }
}

function labelText(node: RootContent | undefined) {
  while (
    node?.type === 'element' &&
    ['strong', 'em'].includes(node.tagName) &&
    node.children.length === 1
  ) {
    node = node.children[0]
  }
  return node?.type === 'text' ? node : undefined
}

// 只移動同一段落內緊接路線的系統影片。保留清理過的 a 節點及 Streamdown 的安全確認。
export function rehypeRouteVideos() {
  return (tree: Root) => {
    function visit(nodes: RootContent[]) {
      let route = ''
      let insertAt = 0
      const output: RootContent[] = []
      for (const node of nodes) {
        const link = inlineLink(node)
        if (!link) {
          if (node.type === 'element' && !['code', 'pre'].includes(node.tagName))
            visit(node.children)
          if (
            (node.type === 'text' && node.value.includes('\n')) ||
            (node.type === 'element' && node.tagName === 'br')
          )
            route = ''
          output.push(node)
          continue
        }

        const href = String(link.properties.href ?? '')
        const label = link.children.length === 1 ? labelText(link.children[0]) : undefined
        if (/^\/crag\/[^/]+\/route\/[^/]+/.test(href) && label) {
          const previous = output.at(-1)
          if (previous?.type === 'text')
            previous.value = previous.value.replace(/(?:[⛰🏔]\uFE0F?[ \t]*)+$/u, '')
          label.value = label.value.replace(/^(?:[⛰🏔]\uFE0F?[ \t]*)+/u, '')
          route = label.value
          link.children.unshift({
            type: 'element',
            tagName: 'route-mountain-icon',
            properties: {},
            children: [],
          })
          output.push(node)
          insertAt = output.length
          continue
        }
        if (label && routeVideoKey(label.value, href)) {
          link.children = [
            { type: 'element', tagName: 'route-video-icon', properties: { route }, children: [] },
          ]
          if (route) {
            const previous = output.at(-1)
            if (previous?.type === 'text') {
              previous.value = previous.value.trimEnd()
              if (!previous.value) output.pop()
            }
            output.splice(insertAt++, 0, node)
            continue
          }
        } else {
          route = ''
        }
        output.push(node)
      }
      nodes.splice(0, nodes.length, ...output)
    }
    visit(tree.children)
  }
}
