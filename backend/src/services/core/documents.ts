import type { AIDocument, AIDocumentMetadata, AISource } from '../../types'
import { detectRouteClosure, ROUTE_CLOSURE_LABELS } from './route-closure'

// 從 D1 批次取得文件
export async function getDocuments(
  db: D1Database,
  ids: string[]
): Promise<Map<string, AIDocument>> {
  const result = new Map<string, AIDocument>()
  if (ids.length === 0) return result

  const placeholders = ids.map(() => '?').join(', ')
  const docs = await db
    .prepare(`SELECT * FROM ai_documents WHERE embedding_id IN (${placeholders})`)
    .bind(...ids)
    .all<AIDocument>()

  for (const doc of docs.results) {
    result.set(doc.embedding_id ?? doc.id, doc)
  }
  return result
}

// 從文件中提取標題；無中文名稱時 fallback 到 name_en
export function extractTitle(doc: AIDocument): string {
  const firstLine = doc.text.split('\n')[0]
  const name = firstLine.replace(/^路線名稱：|^岩場名稱：/, '').trim()
  if (name) return name
  if (doc.metadata) {
    try {
      const meta = JSON.parse(doc.metadata) as AIDocumentMetadata
      if (meta.name) return meta.name
      if (meta.name_en) return meta.name_en
    } catch {
      /* ignore */
    }
  }
  return doc.source_id
}

// 路線類型英文 → 中文顯示名稱
export function routeTypeLabel(type: string): string {
  const map: Record<string, string> = {
    sport: '運攀',
    trad: '傳攀',
    boulder: '抱石',
    mixed: '混合',
    toprope: '上方架繩',
  }
  return map[type.toLowerCase()] ?? type
}

// 從文件欄位建立清晰的來源摘要
// 路線：「岩場 · 難度 · 類型」；其他：原始文字截斷
export function buildExcerpt(doc: AIDocument): string {
  if (doc.type === 'route') {
    const fieldMap: Record<string, string> = {}
    for (const line of doc.text.split('\n')) {
      const match = line.match(/^([^：\n]+)：(.+)$/)
      if (match) fieldMap[match[1].trim()] = match[2].trim()
    }
    const parts: string[] = []
    if (fieldMap['所屬岩場']) parts.push(fieldMap['所屬岩場'])
    if (fieldMap['難度等級']) parts.push(fieldMap['難度等級'])
    if (fieldMap['攀登類型']) parts.push(routeTypeLabel(fieldMap['攀登類型']))
    if (fieldMap['岩場區域']) parts.push(fieldMap['岩場區域'])
    if (parts.length > 0) return parts.join(' · ')
  }
  return doc.text.slice(0, 120).replace(/\n/g, ' ')
}

/**
 * 路線長度統一格式化成「22m」。
 *
 * routes.height 是文字欄位，資料本身已帶單位（「10m」，少數「8m/7m」），
 * 舊的索引文字又寫成「路線長度：10m 公尺」；各路徑若再自行補「m」會變成「10mm」，
 * 模型看到會回答「單位有誤」。所有給 LLM 的路線長度都經過這裡，只正規化一次。
 */
export function formatRouteLength(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? `${value}m` : ''
  let text = String(value).trim()
  if (!text) return ''
  text = text
    // 「10m 公尺」「10 公尺」「10米」→「10m」
    .replace(/(\d)\s*(?:m(?:eters?)?)?\s*(?:公尺|米)/gi, '$1m')
    // 「10 m」「10 meters」「10M」→「10m」
    .replace(/(\d)\s*(?:meters?|m)(?![a-z])/gi, '$1m')
  // 只有數字（例如 22）才補單位
  if (/^\d+(?:\.\d+)?$/.test(text)) return `${text}m`
  return text
}

// 路線描述可能本來就有句末標點，影片連結須放在句子之後。
function finishSentence(text: string): string {
  const trimmed = text.trimEnd()
  return /[。！？.!?…]$/.test(trimmed) ? trimmed : `${trimmed}。`
}

// 統一路線摘要格式化：供 pipeline / agent / SQL 路徑共用
// 輸入為純物件（Record<string, unknown>），欄位名稱參照 formatRouteForLLm / formatSqlRowForLLm 的慣例
// 格式：⛰ 路線名稱，難度等級：5.10a，類型：運攀，岩場：龍洞，岩場區域：長巷，路線長度：22m。描述。
export function formatRouteSummary(data: Record<string, unknown>, videoUrl?: string): string {
  const name = (data.name ?? data.title ?? data['路線名稱'] ?? '') as string
  const grade = (data.grade ?? data.grade_numeric ?? data['難度等級'] ?? '') as string
  const routeType = (data.route_type ?? data['攀登類型'] ?? '') as string
  const cragName = (data.crag_name ?? data['所屬岩場'] ?? '') as string
  const areaName = (data.area_name ?? data['岩場區域'] ?? '') as string
  const height = formatRouteLength(data.height ?? data.route_length ?? data['路線長度'])
  const description = (data.description ?? data['路線描述'] ?? '') as string

  const parts: string[] = []
  if (name) parts.push(`⛰ ${name}`)
  if (grade) parts.push(`難度等級：${grade}`)
  if (routeType) parts.push(`類型：${routeTypeLabel(routeType)}`)
  if (cragName) parts.push(`岩場：${cragName}`)
  if (areaName) parts.push(`岩場區域：${areaName}`)
  if (height) parts.push(`路線長度：${height}`)
  if (description) parts.push(description)
  // 封閉 / 不建議攀登的路線明確標示，避免模型把它當成可攀登路線推薦（GT-085）
  // SQL 列已經帶 route_status 時交給 formatSqlRowForLLM 的額外欄位輸出，不重複
  if (!data.route_status) {
    const closure = detectRouteClosure(description, (data.tips ?? data['注意事項']) as string)
    if (closure) parts.push(`路線狀態：${ROUTE_CLOSURE_LABELS[closure]}`)
  }

  let result = finishSentence(parts.join('，'))
  if (videoUrl) {
    result += ` [觀看影片](${videoUrl})`
  }
  return result
}

// 將路線文件格式化為與 pipeline 一致的一段式描述，供 agent 與 pipeline 共用
// 格式：⛰ 路線名稱，難度等級：5.10a，類型：運攀，岩場：龍洞，岩場區域：長巷，路線長度：22m。描述。
export function formatRouteForLLM(doc: AIDocument, videoUrl?: string): string {
  if (doc.type !== 'route') return doc.text

  const fieldMap: Record<string, string> = {}
  for (const line of doc.text.split('\n')) {
    const match = line.match(/^([^：\n]+)：(.+)$/)
    if (match) fieldMap[match[1].trim()] = match[2].trim()
  }

  return formatRouteSummary(fieldMap, videoUrl)
}

// 將 SQL 查詢單行結果格式化為與 pipeline/agent 共用的一段式描述
// 輸入為 TextToSqlService 回傳的單筆路線資料（純物件，非 AIDocument）
// 格式：◯ 路線名稱，難度等級：5.10a，類型：運攀，岩場：龍洞，路線長度：22m。描述。
// 非路線欄位（計數、排名、分佈、岩場資訊、首攀、影片、個人完攀）不在路線摘要內，
// 必須另外附上，否則 { count: 616 } 會被格式化成只剩「。」，LLM 只能照 prompt 範例或自己猜數字。
const SQL_ROUTE_SUMMARY_KEYS = new Set([
  'name',
  'title',
  'grade',
  'grade_numeric',
  'route_type',
  'crag_name',
  'area_name',
  'height',
  'route_length',
  'description',
])
// 內部 id 不給 LLM（來源卡片另外處理）
const SQL_HIDDEN_KEYS = new Set([
  'id',
  'crag_id',
  'route_id',
  'user_id',
  'area_id',
  'thumbnail_url',
  'tips',
])
const SQL_FIELD_LABELS: Record<string, string> = {
  count: '數量',
  total: '總數',
  route_count: '路線數量',
  area_count: '區域數量',
  video_count: '影片數量',
  bolt_count: 'bolt 數',
  first_ascent: '首攀',
  region: '地區',
  climbing_types: '攀登類型',
  difficulty_range: '難度範圍',
  rock_type: '岩質',
  best_seasons: '最佳季節',
  access_info: '交通',
  ascent_type: '完攀方式',
  ascent_date: '完攀日期',
  rating: '評分',
  highest_grade: '最高難度',
  route_status: '路線狀態',
}

function formatSqlExtraField(key: string, value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  // GRADE_DISTRIBUTION 的 _summary / _ungraded 本身就是完整句子
  if (key.startsWith('_')) return String(value)
  if (key === 'youtube_id') return `影片連結：https://youtube.com/watch?v=${value}`
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return `${SQL_FIELD_LABELS[key] ?? key}：${text}`
}

export function formatSqlRowForLLM(row: Record<string, unknown>): string {
  const summary = formatRouteSummary(row)
  const extras = Object.entries(row)
    .filter(([key]) => !SQL_ROUTE_SUMMARY_KEYS.has(key) && !SQL_HIDDEN_KEYS.has(key))
    .map(([key, value]) => formatSqlExtraField(key, value))
    .filter((part): part is string => part !== null)
  if (extras.length === 0) return summary
  const head = summary.endsWith('。') ? summary.slice(0, -1) : summary
  const separator = /[！？.!?…]$/.test(head) ? '' : '，'
  return finishSentence([head, extras.join('，')].filter(Boolean).join(separator))
}

// 依文件類型建立 URL
export function buildUrl(doc: AIDocument): string | undefined {
  if (doc.type === 'route') {
    const meta = doc.metadata ? (JSON.parse(doc.metadata) as AIDocumentMetadata) : {}
    if (meta.crag_id) {
      return `/crag/${meta.crag_id}/route/${doc.source_id}`
    }
    return undefined
  }
  if (doc.type === 'crag') {
    return `/crag/${doc.source_id}`
  }
  if (doc.type === 'video') {
    const meta = doc.metadata ? (JSON.parse(doc.metadata) as AIDocumentMetadata) : {}
    if (meta.youtube_id) {
      return `https://youtube.com/watch?v=${meta.youtube_id}`
    }
  }
  return undefined
}

// 僅合併 YouTube 主機別名，保留時間戳與其他查詢參數。
function videoKey(url: string): string {
  return url.replace(/^https:\/\/www\.youtube\.com\//i, 'https://youtube.com/')
}

function linkRouteNames(body: string, routeSources: AISource[]) {
  // 同名路線可能位於不同岩區，僅靠文字無法決定要連到哪一條。
  const byTitle = new Map<string, AISource | null>()
  for (const source of routeSources) {
    const key = source.title.toLowerCase()
    const previous = byTitle.get(key)
    byTitle.set(key, previous === undefined || previous?.url === source.url ? source : null)
  }

  // 一次比對長短名稱，保護已有的連結與行內程式碼，避免在連結中再補連結。
  const names = Array.from(byTitle.keys(), (name) =>
    name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  ).join('|')
  const pattern = new RegExp(
    '`[^`\\n]*`|\\[[^\\]\\n]+\\]\\([^)\\n]+\\)|https?://\\S+|(?:\\*\\*(' +
      names +
      ')\\*\\*|(' +
      names +
      '))',
    'gi'
  )
  return body.replace(pattern, (match, bold, plain) => {
    const name = bold || plain
    const source = name && byTitle.get(name.toLowerCase())
    if (!source) return match
    const label = bold ? `**${source.title}**` : source.title
    return `[${label}](${source.url})`
  })
}

// LLM 回答後處理：將已知路線名稱替換為 markdown 連結，並於第一次出現時附上影片連結
// 依名稱長度由長到短排序，避免短名稱提前匹配到長名稱的一部分
export function injectRouteLinks(
  text: string,
  sources: AISource[],
  options?: { existingLinksOnly?: boolean }
): string {
  const routeSources = sources
    .filter((s) => s.type === 'route' && s.url && s.title)
    .sort((a, b) => b.title.length - a.title.length)

  if (!routeSources.length) return text

  // Agent 路徑可能還沒拆出追問，不能把觀看影片按鈕加進下一輪問題。
  const separator = text.search(/---\s*SUGGESTIONS---/)
  const body = separator < 0 ? text : text.slice(0, separator)
  const suggestions = text.slice(body.length)

  const latestByUrl = new Map<string, string>()
  for (const source of routeSources) {
    if (source.latestVideoUrl) latestByUrl.set(source.url!, source.latestVideoUrl)
  }
  let result = options?.existingLinksOnly ? body : linkRouteNames(body, routeSources)
  if (!latestByUrl.size) return result + suggestions

  // 同一支影片可能涵蓋多條路線。依前一個對應的站內連結分配按鈕，
  // 保留模型已經放在說明末尾的影片，再替缺少影片的路線補上。
  const seen = new Set<string>()
  const lastRoute = new Map<string, string>()
  result = result.replace(/ ?\[([^\]\n]+)\]\(([^)\n]+)\)/g, (match, label: string, url: string) => {
    const video = latestByUrl.get(url)
    if (video) lastRoute.set(videoKey(video), url)
    if (!/^(觀看影片|观看影片|Watch video|動画を見る|동영상 보기)$/i.test(label.trim()))
      return match
    const route = lastRoute.get(videoKey(url))
    if (!route) return match
    if (seen.has(route)) return ''
    seen.add(route)
    return match
  })
  // 按實際 href 配對，不讓同名路線或外部同名連結帶到錯誤影片。
  result = result.replace(/\[[^\]\n]+\]\(([^)\n]+)\)/g, (match, href: string) => {
    const videoUrl = latestByUrl.get(href)
    if (!videoUrl || seen.has(href)) return match
    seen.add(href)
    return `${match} [觀看影片](${videoUrl})`
  })
  return result + suggestions
}

// 輸出正規化保底：確保所有 RAG 模式（pipeline / agent / GK / SQL）回覆格式一致
// 在 finalizeResponse 之前執行，作為防漂移的安全網
export function normalizeResponseFormat(answer: string): string {
  let result = answer

  // 1. 列表符號統一：* 開頭改為 - 開頭
  result = result.replace(/^(?:\*\s+)/gm, '- ')

  // 2. 移除 ## 標題語法（保留標題文字，去掉 ## 前綴）
  result = result.replace(/^#{2,6}\s+/gm, '')

  // 3. 移除縮排或子列表（開頭空白後的 - 或 *）
  result = result.replace(/^\s+[-*]\s+/gm, '- ')

  // 4. 壓縮連續空行（超過 2 個換行壓為 2 個）
  result = result.replace(/\n{3,}/g, '\n\n')

  // 舊對話中的格式範例仍可能被模型照抄。只移除路線行內獨立成句的占位字串。
  result = result.replace(/^.*(?:⛰|難度等級：|\/route\/).*$/gm, (line) =>
    line.replace(/。(?:[ \t]*(?:路線描述或比較說明|描述)。)+/g, '。')
  )

  // 模型有時會在已有句末標點的路線描述後再加句號。保留縮寫與難度中的小數點。
  return result.replace(/([。！？!?])。+(?=\s|$)/g, '$1').trim()
}

// SQL 路徑的程式化回答（組答案 LLM 逾時、回空字串或無 LLM provider 時使用）
// 依模板輸出：計數→一句話、排名/分佈→逐項數量、清單→路線列表；其餘逐筆列出欄位
export function formatSqlFallback(
  rows: Record<string, unknown>[],
  template: string,
  meta: SqlResultMeta = {}
): string {
  if (rows.length === 0) return '找不到符合條件的資料。'
  const first = rows[0]

  if (template === 'COUNT_ROUTES_AT_CRAG' || template === 'MY_ASCENT_COUNT') {
    const count = Number(first.count ?? 0)
    if (template === 'MY_ASCENT_COUNT') return `你共完攀了 ${count} 條路線。`
    const cragName = typeof first.crag_name === 'string' ? first.crag_name : ''
    return `${cragName}共有 ${count} 條路線。`
  }

  if (template === 'RANK_CRAGS_BY_ROUTES') {
    const lines = rows.map((r, i) => `${i + 1}. ${r.name}：${Number(r.route_count ?? 0)} 條`)
    return `各岩場路線數量：\n\n${lines.join('\n')}`
  }

  if (template === 'GRADE_DISTRIBUTION') {
    const notes = rows.filter((r) => r._summary || r._ungraded)
    const lines = rows.filter((r) => r.grade).map((r) => `- ${r.grade}：${Number(r.count ?? 0)} 條`)
    const header = notes.map((r) => [r._summary, r._ungraded].filter(Boolean).join('，')).join('，')
    return [header ? `${header}。` : '', lines.join('\n')].filter(Boolean).join('\n\n')
  }

  if (template === 'ROUTE_TYPE_DISTRIBUTION' || template === 'MY_ASCENT_BY_TYPE') {
    const key = template === 'ROUTE_TYPE_DISTRIBUTION' ? 'route_type' : 'ascent_type'
    const lines = rows.map((r) => {
      const label =
        key === 'route_type' ? routeTypeLabel(String(r[key] ?? '')) : String(r[key] ?? '')
      return `- ${label || '未分類'}：${Number(r.count ?? 0)} 條`
    })
    return lines.join('\n')
  }

  // 路線清單：沿用原本的 markdown 列表
  if (rows.every((r) => typeof r.name === 'string' && ('grade' in r || 'route_type' in r))) {
    const lines = rows.map((r) => {
      const parts = [r.name as string]
      if (r.grade) parts.push(`(${r.grade})`)
      if (r.route_type) parts.push(`(${routeTypeLabel(String(r.route_type))})`)
      if (r.route_status) parts.push(`【${r.route_status}】`)
      return `- ${parts.join(' ')}`
    })
    const total = meta.total ?? rows.length
    const head =
      total > rows.length
        ? `共有 ${total} 條路線，以下列出前 ${rows.length} 條${meta.sort === 'desc' ? '（依難度由高到低）' : ''}：`
        : `共有 ${total} 條路線：`
    return `${head}\n\n${lines.join('\n')}`
  }

  return rows.map((r) => `- ${formatSqlRowForLLM(r)}`).join('\n')
}

// SQL 結果的後設資訊：清單模板 LIMIT 之前的真實總數與排序方向
export interface SqlResultMeta {
  total?: number
  sort?: 'asc' | 'desc'
}

const ROUTE_TYPE_SCOPE_LABELS: Record<string, string> = {
  sport: '運攀',
  trad: '傳攀',
  boulder: '抱石',
  mixed: '混合攀登',
}

// 把查詢條件寫成一句話（「難度 5.11 以上、運攀」），給計數 / 排名的摘要用
export function describeSqlScope(params: Record<string, unknown>): string {
  const parts: string[] = []
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const grade = str(params.grade)
  const min = str(params.grade_min)
  const max = str(params.grade_max)
  if (grade) parts.push(`難度 ${grade}`)
  else if (min && max) parts.push(`難度 ${min} 到 ${max}`)
  else if (min) parts.push(`難度 ${min} 以上`)
  else if (max) parts.push(`難度 ${max} 以下`)
  const type = str(params.route_type)
  if (type) parts.push(ROUTE_TYPE_SCOPE_LABELS[type.toLowerCase()] ?? type)
  return parts.join('、')
}

const SQL_COUNT_TEMPLATES = new Set(['COUNT_ROUTES_AT_CRAG', 'RANK_CRAGS_BY_ROUTES'])

// 組答案 prompt 的 <data> 第一行：把「總數 vs 列出筆數」「數量已套用的條件」講死
// 放在資料區而不是 prompt 規則裡，D1 覆寫的 sql_result_assembly_prompt 也一樣拿得到
// - GT-019：LIST 模板 LIMIT 10，模型回答「共 10 條」，實際 58 條
// - GT-036 / GT-072：排名的數量已經是「5.11 以上」的數量，模型當成岩場總數又自己補一組數字
export function buildSqlResultHeader(opts: {
  template: string
  rows: Record<string, unknown>[]
  params?: Record<string, unknown>
  meta?: SqlResultMeta
}): string {
  const { template, rows, params = {}, meta = {} } = opts
  const lines: string[] = []
  if (meta.total !== undefined) {
    const shown = rows.length
    const sortNote =
      meta.sort === 'desc' ? '依難度由高到低排序，第一筆就是最難的路線' : '依難度由低到高排序'
    if (meta.total > shown) {
      lines.push(
        `【查詢摘要】符合條件的路線共 ${meta.total} 條，以下只列出前 ${shown} 條（${sortNote}）。回答必須寫「共 ${meta.total} 條，以下列出前 ${shown} 條」，不可把 ${shown} 當成總數。`
      )
    } else {
      lines.push(`【查詢摘要】符合條件的路線共 ${meta.total} 條，以下全部列出（${sortNote}）。`)
    }
  } else if (SQL_COUNT_TEMPLATES.has(template)) {
    const scope = describeSqlScope(params)
    lines.push(
      scope
        ? `【查詢摘要】以下的數量都已套用條件（${scope}），就是符合條件的路線數，不是岩場的全部路線數。只能使用以下數字，不可另外推算、加總或補充其他數字。`
        : '【查詢摘要】只能使用以下數字，不可另外推算、加總或補充其他數字。'
    )
  }
  if (rows.some((r) => r.route_status)) {
    lines.push('標有「路線狀態」的路線不可推薦或描述為可攀登，提到時必須註明它的狀態。')
  }
  return lines.join('\n')
}
