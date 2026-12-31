import type { AISource } from '../../../types'
import { privateTurn } from '../../../utils/ai-privacy'
import { formatRouteLength, routeTypeLabel } from '../../core/documents'
import { detectRouteClosure, ROUTE_CLOSURE_LABELS } from '../../core/route-closure'
import { VALID_YOUTUBE_ID_SQL } from '../../core/route-video'
import { extractRouteFilters } from '../../tools/parse-query'
import { detectUnknownPlace } from '../../tools/unknown-place-guard'
import type { PipelineContext } from './types'

type Crag = NonNullable<PipelineContext['preloadedCrags']>[number]
type Match = {
  tool: 'search_routes' | 'search_crags'
  answer: string
  sources: AISource[]
  params: Record<string, string>
}
type Row = {
  id: string
  name: string
  crag_id: string
  crag_name: string
  area_name: string | null
  grade: string | null
  route_type: string | null
  height: number | null
  description: string | null
  tips: string | null
  youtube_id: string | null
  total: number
}

function regionList(query: string, crags: Crag[]): Match | undefined {
  const region = query.match(
    /^(?:台灣|臺灣)?(北部|中部|南部|東部|離島)(?:有哪[些幾個]+|有什麼|的)(?:攀岩場|岩場)(?:可以爬|有哪些)?[？?。]*$/
  )?.[1]
  if (!region) return
  const sources = crags
    .filter((c) => c.region === region)
    .map((c) => ({
      type: 'crag' as const,
      id: c.id,
      title: c.name,
      url: '/crag/' + c.id,
      excerpt: region,
      score: 1,
    }))
  if (!sources.length) return
  return {
    tool: 'search_crags',
    params: { region },
    sources,
    answer: `目前收錄的${region}岩場有${sources.map((s) => `[${s.title}](${s.url})`).join('、')}。`,
  }
}

// 只處理明確的地點問題。不把一般技巧、行程或個人偏好當作未收錄的岩場。
function unknownLocation(query: string, names: string[]): Match | undefined {
  const place =
    query.match(/^在([\p{Script=Han}\d]{2,10})(?:可以|能)爬什麼[？?。]*$/u)?.[1] ??
    query.match(
      /^([\p{Script=Han}\d]{2,10}(?:岩|山|谷|嶺))(?:現在|目前)?還(?:可以|能)(?:攀岩|攀登|爬嗎)[嗎？?。]*$/u
    )?.[1]
  if (/推薦|適合|類似|相似|附近/.test(query) || names.some((n) => n && query.includes(n))) return
  const unknown = detectUnknownPlace(place ? place + '岩場' : query, names)
  if (!unknown || !/^[\p{Script=Han}\da-zA-Z]{2,10}$/u.test(unknown)) return
  if (!place && !/(?:攀岩場|岩場|有攀岩路線|有\s*5\.\d)/.test(query)) return
  const grade = query.match(/5\.\d{1,2}[a-d]?/i)?.[0]
  return {
    tool: grade ? 'search_routes' : 'search_crags',
    params: { crag_name: unknown, ...(grade ? { grade } : {}) },
    sources: [],
    answer: `目前沒有找到「${unknown}」的岩場資料，無法確認${grade ? `當地是否有 ${grade} 路線` : '當地的路線或開放狀況'}。可以提供其他名稱或所在縣市嗎？`,
  }
}

// 清單只摘錄原始警示句。避免把不同路線的操作描述與級數合讀成步驟。
// 裝備或岩質提醒不代表整條路線封閉，封閉狀態仍由 detectRouteClosure 判斷。
const ROUTE_CAUTION =
  /⚠|注意|小心|留意|警告|危險|風險|謹慎|審慎|請勿|不要|不建議|禁止|落石|鬆動|鬆脫|崩落|崩岩|斷裂|不穩|易碎|岩質|岩盔|頭盔|老舊|生鏽|無\s*anchor|warning|caution|danger|risk/i

function listExcerpt(row: Row, label: string) {
  const notes = row.description
    ?.split(/(?<=[。！？])|\n/u)
    .filter((sentence) => ROUTE_CAUTION.test(sentence.normalize('NFKC')))
    .join(' ')
    .trim()
  return [label, notes, row.crag_name, row.area_name, row.grade].filter(Boolean).join(' · ')
}

function renderRoute(row: Row, query: string, detail: boolean) {
  const location = row.crag_name + (row.area_name ?? '')
  const closure = detectRouteClosure(row.description, row.tips)
  const label = closure ? ROUTE_CLOSURE_LABELS[closure] : ''
  const source: AISource = {
    type: 'route',
    id: row.id,
    title: row.name,
    url: `/crag/${row.crag_id}/route/${row.id}`,
    score: 1,
    excerpt: detail && row.description ? row.description : listExcerpt(row, label),
    latestVideoUrl:
      row.youtube_id && /^[\w-]+$/.test(row.youtube_id)
        ? 'https://youtube.com/watch?v=' + row.youtube_id
        : undefined,
  }
  const fields = [
    row.grade,
    row.route_type && routeTypeLabel(row.route_type),
    formatRouteLength(row.height),
  ].filter(Boolean)
  const video = source.latestVideoUrl
    ? ` [觀看影片](${source.latestVideoUrl})`
    : /影片|視頻|video/i.test(query)
      ? '，目前查無影片'
      : ''
  const warning = label ? `，${label}` : ''
  const info =
    detail && /難關|難點|crux/i.test(query)
      ? ([row.description, row.tips].find((s) => s && /難關|難點|crux/i.test(s)) ??
        '目前資料未記載難關位置。')
      : ''
  const line = `- ${location} [${row.name}](${source.url})${fields.length ? '（' + fields.join('，') + '）' : ''}${video}${warning}。${info}`
  return { source, line }
}

// 先按完整名稱與場地交集查詢。避免同名路線互相覆蓋，亦避免向量召回其他岩區。
async function routeList(
  ctx: PipelineContext,
  query: string,
  crags: Crag[]
): Promise<Match | undefined> {
  const quoted = Array.from(query.matchAll(/「([^「」]{1,80})」/g))
  const name = quoted.length === 1 ? quoted[0][1].trim() : undefined
  const location = name ? query.replace(quoted[0][0], '') : query
  const selected = crags.filter((c) => location.includes(c.name))
  const area = ctx.preloadedAreas
    ?.filter((a) => location.includes(a.name))
    .sort((a, b) => b.name.length - a.name.length)[0]
  if (name) {
    // 地點必須能完整解析，避免把未知岩區的同名路線配到另一個岩場。
    let prefix = query.slice(0, quoted[0].index)
    for (const c of selected) prefix = prefix.replace(c.name, '')
    if (area) prefix = prefix.replace(area.name, '')
    if (!/^[和與、及的\s]*$/.test(prefix) || (!selected.length && !area && !/路線/.test(location)))
      return
    if (
      !/多難|難度|幾級|在哪|哪一區|哪個岩區|難關|影片/.test(location) ||
      /推薦|類似|首攀|交通|怎麼|如何|可以爬|能爬/.test(location)
    )
      return
  } else {
    if (quoted.length || selected.length !== 1 || !area) return
    const prefix = selected[0].name + area.name
    if (
      !query.startsWith(prefix) ||
      !/^(?:區|岩區)?(?:有什麼|有哪些|的)路線(?:有哪些)?[?？。]*$/.test(query.slice(prefix.length))
    )
      return
  }
  const conditions = ["r.status='published'"]
  const values: string[] = []
  if (name) {
    conditions.push('r.name = ?')
    values.push(name)
  }
  if (area) {
    conditions.push('a.name = ?')
    values.push(area.name)
  }
  if (selected.length) {
    conditions.push(`r.crag_id IN (${selected.map(() => '?').join(',')})`)
    values.push(...selected.map((c) => c.id))
  }
  const rows = (
    await ctx.env.DB.prepare(`
    SELECT r.id,r.name,r.crag_id,r.grade,r.route_type,r.height,r.description,r.tips,
      c.name AS crag_name,a.name AS area_name,COUNT(*) OVER() AS total,
      (SELECT v.youtube_id FROM route_videos rv JOIN videos v ON v.id = rv.video_id
       WHERE rv.route_id = r.id AND ${VALID_YOUTUBE_ID_SQL}
       ORDER BY COALESCE(v.published_at,rv.created_at) DESC,rv.id LIMIT 1) AS youtube_id
    FROM routes r JOIN crags c ON c.id=r.crag_id LEFT JOIN areas a ON a.id=r.area_id AND a.crag_id=r.crag_id
    WHERE ${conditions.join(' AND ')}
    ORDER BY c.name,r.ascent_count DESC,r.id LIMIT 10
  `)
      .bind(...values)
      .all<Row>()
  ).results
  const params: Record<string, string> = {}
  if (selected.length === 1) params.crag_id = selected[0].id
  if (area) params.area_name = area.name
  if (name) params.route_name = name
  const rendered = rows.map((row) => renderRoute(row, query, !!name))
  const sources = rendered.map((route) => route.source)
  const total = rows[0]?.total ?? 0
  const lines = rendered.map((route) => route.line)
  if (!total)
    lines.push('目前沒有找到符合名稱與地點的路線，無法確認詳細資訊。請確認岩場或路線名稱。')
  else if (!name || total > rows.length)
    lines.unshift(
      `${name ? '同名路線' : selected[0].name + area?.name}共 ${total} 條，以下列出 ${rows.length} 條。`
    )
  if (name && total && total <= rows.length) {
    for (const crag of selected)
      if (!rows.some((r) => r.crag_id === crag.id)) lines.push(`${crag.name}未找到這條同名路線。`)
  }
  return { tool: 'search_routes', answer: lines.join('\n'), sources, params }
}

export async function answerFromCatalog(ctx: PipelineContext, raw: string): Promise<boolean> {
  const query = raw.trim().replace(/^(?:請問一下|請問|想問)\s*/, '')
  const crags = ctx.preloadedCrags ?? []
  if (!crags.length || (ctx.request.locale && !ctx.request.locale.startsWith('zh'))) return false
  const names = [
    ...crags.flatMap((c) => [c.name, c.region ?? '']),
    ...(ctx.preloadedAreas ?? []).map((a) => a.name),
  ]
  // 指名多個岩場的分布比較和單岩場精確級數有無，可直接交給 SQL。
  // 不攔截帶岩區、附加條件或區間的查詢。
  const selected = crags.filter((c) => query.includes(c.name))
  const compare =
    selected.length > 1 &&
    /難度分[布佈]/.test(query) &&
    !/5\.|運攀|傳攀|抱石|推薦|新手|適合/.test(query) &&
    !ctx.preloadedAreas?.some((a) => a.name && query.includes(a.name))
  const exact =
    selected.length === 1 &&
    query.startsWith(selected[0].name) &&
    /^(?:岩場)?有(?:沒有)?\s*5\.(?:1[0-5]|\d)[a-d]?\s*(?:的)?路線(?:嗎)?[？?。]*$/i.test(
      query.slice(selected[0].name.length)
    )
  const countAll = query.match(
    /^(?:各|各個|每個|每座)岩場(?:各)?有(?:幾條|多少條?)\s*(5\.(?:1[0-5][a-d]?|\d))\s*的?路線[？?。]*$/i
  )
  if (compare || exact || countAll) {
    const template = countAll
      ? 'RANK_CRAGS_BY_ROUTES'
      : compare
        ? 'GRADE_DISTRIBUTION'
        : 'COUNT_ROUTES_AT_CRAG'
    const params = countAll
      ? { grade: countAll[1].toLowerCase(), limit: crags.length }
      : compare
        ? {}
        : { crag_name: selected[0].name, ...extractRouteFilters(query) }
    ctx.queryType = 'sql'
    ctx.sqlTemplate = template
    ctx.sqlParams = params
    ctx.parsedQuery = { tool: 'search_sql', template, query_type: 'sql', confidence: 1, params }
    ctx.effectiveLlmModel = ctx.pipelineConfig.lightweight_model
    ctx.trace.query_parsing = {
      tool: 'search_sql',
      params,
      template,
      query_type: 'sql',
      catalog_lookup: true,
    }
    return true
  }
  const match =
    regionList(query, crags) ??
    (await routeList(ctx, query, crags)) ??
    unknownLocation(query, names)
  if (!match) return false
  const { answer, sources, params, tool } = match
  ctx.queryType = 'sql'
  ctx.trace.query_parsing = { tool, params, query_type: 'sql', catalog_lookup: true }
  ctx.trace.retrieval = { candidates_after_filter: sources.length }
  const queryId = await ctx.queryService.logQuery({
    privateContext: privateTurn(ctx.request.query, ctx.request.chat_history),
    userId: ctx.userId ?? null,
    query: ctx.request.query,
    response: answer,
    sources,
    latencyMs: Date.now() - ctx.startTime,
    tokenCount: 0,
    queryType: 'sql',
    modelUsed: 'catalog',
    pipelineTrace: JSON.stringify(ctx.trace),
  })
  ctx.earlyReturn = {
    answer,
    sources,
    query_id: queryId,
    suggested_questions: [],
    query_route: 'sql',
  }
  return true
}
