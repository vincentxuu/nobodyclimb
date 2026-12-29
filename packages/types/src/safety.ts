// 只接受平台核對過的固定資源，不允許模型或串流指定任意連結。
export const SAFETY_LINKS = {
  emergency: 'tel:119',
  support: 'tel:1925',
  nutrition: 'https://www.hpa.gov.tw/Pages/Detail.aspx?nodeid=825&pid=14217',
  youth: 'https://www.thebmc.co.uk/en/should-u18s-use-campus-boards-finger-injuries',
  mentalHealth: 'https://dep.mohw.gov.tw/DOMHAOH/cp-4906-54077-107.html',
} as const
export interface SafetyNotice {
  level: 'emergency' | 'see_doctor' | 'info'
  message: string
  links: { label: string; href: string }[]
}
const allowed = new Set<string>(Object.values(SAFETY_LINKS))
export function parseSafetyNotice(raw: unknown): SafetyNotice | undefined {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('level' in raw) ||
    !('message' in raw) ||
    !('links' in raw)
  )
    return
  const { level, message, links } = raw
  if (level !== 'emergency' && level !== 'see_doctor' && level !== 'info') return
  if (
    typeof message !== 'string' ||
    !message.trim() ||
    message.length > 1000 ||
    !Array.isArray(links) ||
    links.length > 4
  )
    return
  const safeLinks: SafetyNotice['links'] = []
  for (const link of links) {
    if (
      !link ||
      typeof link.label !== 'string' ||
      !link.label.trim() ||
      link.label.length > 100 ||
      !allowed.has(link.href)
    )
      return
    safeLinks.push({ label: link.label, href: link.href })
  }
  return { level, message, links: safeLinks }
}
