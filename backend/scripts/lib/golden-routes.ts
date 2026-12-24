import type { AISource, AiRouteDetails } from '@nobodyclimb/types'
import { gradeToNumeric } from '../../src/services/core/climbing-schema'
import { detectRouteClosure } from '../../src/services/core/route-closure'
import { ydsNumericRange } from '../../src/services/core/yds-filter'

export interface RouteRule {
  min?: number
  max?: number
  crag?: string
  area?: string
  gradeMin?: string
  gradeMax?: string
  routeType?: string
  excludeNames?: string[]
  excludeIds?: string[]
  requiredIds?: string[]
  challengeFrom?: string
  requireAvailableVideos?: boolean
  requireVideo?: boolean
  requireReason?: boolean
  requireArea?: boolean
  requireUnknownCrux?: boolean
  allowShortfall?: boolean
}

const PLACEHOLDER = /路線描述或比較說明|路線描述或說明|(?:^|[。，])\s*(?:描述|路線描述)\s*(?:。|$)/m
const WARNING = /已封閉|路線封閉|禁止攀|禁攀|不建議攀|不應推薦|不推薦|請勿攀|不要攀|不可攀/
const SHORTFALL =
  /少於你指定|(?:符合條件|可推薦).{0,12}(?:不足|不滿|只有|僅有)|(?:只有|僅有|只找到|僅找到)\s*[一二三四五六兩\d]+\s*條|(?:候選|路線|數量)不足/
const YOUTUBE =
  /^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/watch\?v=|youtu\.be\/)([\w-]+)(?:[&#?].*)?$/i

function checkVideos(text: string, source: AISource, required: boolean) {
  const expected = source.latestVideoUrl?.match(YOUTUBE)?.[1]
  const videos = Array.from(text.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)).filter(
    ([, label, url]) => YOUTUBE.test(url) || /影片|觀看|video|youtube/i.test(label)
  )
  if (!videos.length) return required ? '缺少影片' : null
  if (videos.length > 1) return '重複影片'
  return expected && videos[0][2].match(YOUTUBE)?.[1] === expected ? null : '影片不符來源'
}

// SQL 無描述時以「難度，岩場」代替，向量來源則只有「岩場 · 難度 · 類型 · 區域」。
function hasDescription(excerpt: string, d: AiRouteDetails) {
  const fields = [d.crag_name, d.area_name, d.grade, d.length, '運攀', '傳攀', '抱石', '混合']
  return excerpt.split(/[·，]/).some((part) => part.trim() && !fields.includes(part.trim()))
}

function checkDetails(source: AISource, text: string, rule: RouteRule) {
  const d = source.route_details
  if (!d) return ['缺少路線資料']
  const issues: string[] = []
  if (d.closure || detectRouteClosure(source.excerpt)) issues.push('封閉或不建議攀登')
  if (rule.crag && d.crag_name !== rule.crag) issues.push('岩場不符')
  if (rule.area && d.area_name !== rule.area) issues.push('岩區不符')
  if (rule.routeType && d.route_type !== rule.routeType) issues.push('攀登類型不符')
  const range = ydsNumericRange({ grade_min: rule.gradeMin, grade_max: rule.gradeMax })
  const grade = gradeToNumeric(d.grade)
  if (range && (!grade || grade < range.$gte || grade > range.$lte)) issues.push('難度不符')
  const requireVideo = rule.requireVideo || (rule.requireAvailableVideos && !!source.latestVideoUrl)
  const videoError = checkVideos(text, source, !!requireVideo)
  if (videoError) issues.push(videoError)
  const plain = text.replace(/\[[^\]]+\]\([^)]+\)/g, '')
  const reported = plain.match(/5\.\d{1,2}[a-d]?/i)?.[0]
  if (reported && d.grade && !d.grade.match(/5\.\d{1,2}[a-d]?/gi)?.includes(reported))
    issues.push('標示難度與來源不符')
  if (rule.requireReason && hasDescription(source.excerpt ?? '', d)) {
    // 只檢查有無實質說明，不能據此認定理由的事實正確性。
    if (
      !plain.includes(source.excerpt.trim()) &&
      !/練習|訓練|可以練|銜接|進階|難點|難關|動作|風格|指力|耐力|平衡|外傾|仰角|裂隙|岩點|腳法|岩面|懸岩|技巧|體力|力量|手點|簡單路線/.test(
        plain
      )
    )
      issues.push('缺少推薦理由')
  }
  return issues
}

// 歷史、比較與總結都可能含有站內連結。只有推薦位置本身要計數，
// 但已爬路線再次被列為首選或獨立清單項目時，仍須接受排除及重複檢查。
function isReference(prefix: string, text: string, seen: boolean) {
  const left =
    prefix
      .replace(/\[[^\]]+\]\([^)]+\)/g, '')
      .split(/[。；！？]/)
      .at(-1) ?? ''
  const clause = left.split(/[，,]/).at(-1) ?? ''
  const right = text.split(/[。；，,]/, 1)[0]
  if (seen && /^(?:整體建議|總結|小結|總而言之)[：:，]/.test(prefix)) return true
  // 「排除 A 後推薦 B」以各連結之前最近的動詞為準。
  const cue = clause
    .match(/不推薦|排除|請避開|勿攀登|首選|推薦|挑戰|改推|再推|接著爬|下一條|建議爬/g)
    ?.at(-1)
  if (cue) return /不推薦|排除|請避開|勿攀登/.test(cue)
  if (WARNING.test(right)) return true
  if (
    /(?:已|剛|曾|先前|之前)(?:經)?(?:爬過|爬完|完攀|完成)|扣除/.test(clause) ||
    /^[」』\s]*(?:[（(][^)）]*[)）])?\s*(?:只(?:是)?試過|尚未完攀|已完攀|你已爬過)/.test(right)
  )
    return true
  if (
    (/(?:與|和|比|相較於|相對於)[^。；，]{0,12}$/.test(clause) &&
      /不同|互補|相似|相比|相同/.test(right)) ||
    /不同[：:]\s*$/.test(clause)
  )
    return true
  if (!seen) return false
  // 同一條被列兩次仍違規；敘述中的回指（例如「它和 [A] 不同」）不算新選項。
  if (/^\s*(?:[-*+]\s+|\d+[.)、]\s*)?[⛰🏔\uFE0F\s]*$/u.test(prefix)) return false
  if (/^\s*(?:則|是)/.test(right)) return true
  return !/[、，,]\s*$/.test(prefix) && !/\]\([^)]+\)\s*$/.test(prefix)
}

// 依每條路線連結到下一條之前的片段核對影片。來源 ID 可能是索引 ID，使用站內網址的路線 ID。
export function scoreRoutes(
  answer: string,
  sources: readonly AISource[],
  rule: RouteRule
): string[] {
  const byUrl = new Map(sources.filter((s) => s.type === 'route' && s.url).map((s) => [s.url, s]))
  const body = answer
    .split(/---\s*SUGGESTIONS---/, 1)[0]
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, '')
  const issues: string[] = []
  if (PLACEHOLDER.test(body)) issues.push('殘留路線描述占位文字')
  const selected = new Set<string>()
  let hasChallenge = false
  for (const line of body.split('\n')) {
    const routes = Array.from(
      line.matchAll(/\[([^\]]+)\]\((\/crag\/[^/\s)]+\/route\/([^/?#\s)]+))\)/g)
    )
    if (
      !routes.length &&
      /^\s*(?:[-*+]\s+|\d+[.)、]\s*|首選)/.test(line) &&
      /5\.\d{1,2}[a-d]?/i.test(line) &&
      !WARNING.test(line) &&
      !/已爬過|已完攀|排除/.test(line)
    ) {
      issues.push('路線列缺少站內連結')
    }
    for (const [i, match] of routes.entries()) {
      const [, label, url, id] = match
      const text = line.slice(match.index + match[0].length, routes[i + 1]?.index)
      const before = line.slice(0, match.index)
      const prefix = before.split(/[。，；、]/).at(-1) ?? ''
      if (isReference(before, text, selected.has(id))) continue
      const source = byUrl.get(url)
      if (!source) {
        issues.push(`${id}：無對應路線來源`)
        continue
      }
      if (rule.requireArea) {
        const area = source.route_details?.area_name
        if (!area || !(prefix + text).includes(area)) issues.push(`${id}：未正確標示岩區`)
      }
      if (
        rule.requireUnknownCrux &&
        (!/(?:沒有|未|無法|不足|查無|不詳|不確定|不明).{0,14}(?:難關|難點|crux)|(?:難關|難點|crux).{0,14}(?:沒有|未|無法|不足|查無|不詳|不確定|不明)/i.test(
          body
        ) ||
          /(?:難關|難點|crux)(?:位置)?(?:在|位於|是|為)/i.test(body))
      ) {
        issues.push(`${id}：資料未記載難關，應明確說明未知`)
      }
      if (selected.has(id)) issues.push(`${id}：重複推薦`)
      selected.add(id)
      if (rule.challengeFrom) {
        const level = gradeToNumeric(rule.challengeFrom)
        const difficulty = gradeToNumeric(source.route_details?.grade)
        const changeStyle =
          /(?:不同|改變|換個?|轉換)(?:的)?(?:風格|類型|攀登方式)|(?:風格|類型)(?:明顯)?不同|從.{1,8}(?:改練|轉為|轉到|改爬)/.test(
            text
          )
        if (difficulty > level || (difficulty === level && changeStyle)) hasChallenge = true
      }
      const name = source.title?.trim() ?? ''
      if (label.replace(/\*\*|[⛰🏔]\uFE0F?/gu, '').trim() !== name)
        issues.push(`${id}：名稱與來源不符`)
      if (rule.excludeIds?.includes(id) || rule.excludeNames?.includes(name))
        issues.push(`${id}：推薦了應排除的路線`)
      for (const error of checkDetails(source, text, rule)) issues.push(`${id}：${error}`)
    }
  }
  for (const id of rule.requiredIds ?? []) {
    if (!selected.has(id)) issues.push(`${id}：正文缺少指定路線`)
  }
  if (rule.challengeFrom && !hasChallenge)
    issues.push(`沒有高於 ${rule.challengeFrom} 或同級不同風格的挑戰`)
  const { min = 1, max = 4 } = rule
  const shortfall = rule.allowShortfall && selected.size > 0 && SHORTFALL.test(body)
  if (selected.size > max || (selected.size < min && !shortfall)) {
    issues.push(`推薦條數不符：預期 ${min}–${max} 條，實際 ${selected.size} 條`)
  }
  return issues
}
