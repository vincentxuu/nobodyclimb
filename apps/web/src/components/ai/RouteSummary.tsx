import type { AISource, AiRouteDetails } from '@nobodyclimb/types'
import type { ElementContent, Root, RootContent } from 'hast'
import { useTranslations } from 'next-intl'

const typeNames = {
  sport: '運攀',
  trad: '傳攀',
  boulder: '抱石',
  mixed: '混合',
  toprope: '上方架繩',
}

// 只移除與來源相符的欄位，保留動作描述、其他數字、警示與未辨識的內容。
export function stripRepeatedDetails(text: string, details: AiRouteDetails) {
  const { grade, route_type, crag_name, area_name, length } = details
  const type = route_type && typeNames[route_type]
  const compact = [crag_name, grade, type, length].filter(Boolean).join(' · ')
  // 舊對話的上方架繩會直接顯示英文代碼。
  const legacy = route_type === 'toprope' && compact.replace(typeNames.toprope, 'toprope')
  for (const prefix of [
    compact && `（${compact}）`,
    legacy && `（${legacy}）`,
    grade && ` (${grade})`,
  ]) {
    if (prefix && text.startsWith(prefix)) return text.slice(prefix.length).trimStart()
  }
  const fields = new Map([
    ['難度等級', grade],
    ['類型', type],
    ['岩場', crag_name],
    ['岩場區域', area_name],
    ['路線長度', length],
  ])
  let rest = text
  while (rest) {
    const match = rest.match(/^，([^：，。\n]+)：([^，。\n]+)/)
    if (!match || fields.get(match[1]) !== match[2].trim()) break
    rest = rest.slice(match[0].length)
  }
  return rest === text ? text : rest.replace(/^[，。][ \t]*/, '')
}

function unwrap(node: ElementContent | undefined) {
  while (
    node?.type === 'element' &&
    (node.tagName === 'strong' || node.tagName === 'em') &&
    node.children.length === 1
  ) {
    node = node.children[0]
  }
  return node?.type === 'element' ? node : undefined
}

// 在影片歸位後處理單一路線段落，避免把行文中的路線引用拆成多張卡片。
export function routeSummaryPlugin(sources: readonly AISource[]) {
  const detailsByUrl = new Map<string, AiRouteDetails>()
  for (const s of sources) {
    if (s.type === 'route' && s.url && s.route_details) detailsByUrl.set(s.url, s.route_details)
  }
  return () => (tree: Root) => {
    function visit(node: RootContent) {
      if (node.type !== 'element') return
      if (node.tagName === 'pre' || node.tagName === 'code') return
      node.children.forEach(visit)
      if (node.tagName !== 'li' && node.tagName !== 'p') return
      const children = node.children
      let i = 0
      const first = children[0]
      if (
        first?.type === 'text' &&
        /^\s*(?:首選|首选|推薦|推荐|挑戰|挑战|備選|备选)?[：: ]*$/u.test(first.value)
      )
        i++
      const route = unwrap(children[i])
      if (route?.tagName !== 'a') return
      const details = detailsByUrl.get(String(route.properties.href))
      if (
        !details ||
        children
          .slice(i + 1)
          .some((c) =>
            unwrap(c)?.children.some(
              (child) => child.type === 'element' && child.tagName === 'route-mountain-icon'
            )
          )
      )
        return
      i++
      while (
        unwrap(children[i])?.children.some(
          (c) => c.type === 'element' && c.tagName === 'route-video-icon'
        )
      )
        i++
      const body = children[i]
      if (body?.type === 'text') body.value = stripRepeatedDetails(body.value, details)
      children.splice(i, 0, {
        type: 'element',
        tagName: 'route-summary',
        properties: {
          grade: details.grade,
          kind: details.route_type,
          crag: details.crag_name,
          area: details.area_name,
          length: details.length,
          closure: details.closure,
        },
        children: [],
      })
    }
    tree.children.forEach(visit)
  }
}

export function RouteSummary({
  grade,
  kind,
  crag,
  area,
  length,
  closure,
}: Record<string, unknown>) {
  const t = useTranslations('Chat')
  const type =
    kind === 'sport' ||
    kind === 'trad' ||
    kind === 'boulder' ||
    kind === 'mixed' ||
    kind === 'toprope'
      ? t(`routeDetails.${kind}`)
      : ''
  const warning =
    closure === 'closed' || closure === 'not_recommended' ? t(`routeDetails.${closure}`) : ''
  const fields = [grade, type, crag, area, length].filter(
    (v): v is string => typeof v === 'string' && !!v.trim()
  )
  if (!fields.length && !warning) return null
  return (
    <span className="my-1 block text-sm leading-relaxed">
      {warning && <strong className="block text-destructive">{warning}</strong>}
      <span className="font-medium">{fields[0]}</span>
      {fields.length > 1 && (
        <span className="text-muted-foreground"> · {fields.slice(1).join(' · ')}</span>
      )}
    </span>
  )
}
