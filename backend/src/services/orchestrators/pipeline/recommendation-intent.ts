import { gradeToNumeric } from '../../core/climbing-schema'
import { recommendationLimit } from '../../core/recommendation-count'
import { detectRouteClosure, ROUTE_CLOSURE_LABELS } from '../../core/route-closure'
import { extractRouteFilters } from '../../tools/parse-query'
import type { PipelineContext } from './types'

export interface RecommendationIntent {
  preferred: string[]
  notice: string
}

interface Mention {
  id: string
  name: string
  grade: string | null
  route_type: string
  description: string | null
  tips: string | null
}

const REQUEST = /推薦|幫我挑|幫我選|下一條/
const VIDEO =
  /(?:有|附|帶|提供)(?:上|有)?(?:對應|攀爬|攀登|路線|教學|實攀|的|\s)*(?:影片|視頻|video)/i
const ASCENT = /完攀|爬過|爬完|爬了|攀了/
const INCOMPLETE = /(?:未|尚未|還沒|沒(?:有)?|不曾)(?:成功)?(?:完攀|爬過|爬完|爬了)|只試過/
const STATUS = /能爬|可以爬|封閉|禁攀|能攀登|可以攀登/

// 「想嘗試突破」不是「直接嘗試」的路線名。明確的推薦條件先於單一路線模糊比對。
export function structuredRequest(query: string) {
  return (
    REQUEST.test(query) &&
    !/類似|相似|差不多/.test(query) &&
    (ASCENT.test(query) || STATUS.test(query) || /中級/.test(query) || VIDEO.test(query))
  )
}

// 跨大級數也只上調一到兩個子級，例如 5.10d → 5.11a 至 5.11b。
function progression(grade: string) {
  const yds = ['5.0', '5.1', '5.2', '5.3', '5.4', '5.5', '5.6', '5.7', '5.8', '5.9']
  for (let n = 10; n <= 15; n++) for (const suffix of 'abcd') yds.push(`5.${n}${suffix}`)
  const index = yds.indexOf(grade)
  if (index < 0 || !yds[index + 1]) return null
  return { grade_min: yds[index + 1], grade_max: yds[index + 2] ?? yds[index + 1] }
}

async function mentionedRoutes(db: D1Database, query: string, crag?: string) {
  // 只取原句中出現的完整路線名稱，不讓字尾匹配把一般動詞當成完攀紀錄。
  const result = await db
    .prepare(`SELECT r.id, r.name, r.grade, r.route_type, r.description, r.tips
    FROM routes r JOIN crags c ON c.id=r.crag_id
    WHERE r.status='published' AND length(r.name)>=2 AND instr(?,r.name)>0
      AND (? IS NULL OR c.name=?) ORDER BY length(r.name) DESC LIMIT 40`)
    .bind(query, crag ?? null, crag ?? null)
    .all<Mention>()
  return result.results.filter(
    (row) => !result.results.some((other) => other.id !== row.id && other.name.includes(row.name))
  )
}

export async function applyRecommendationIntent(
  ctx: PipelineContext,
  query: string,
  cragNames: string[],
  areaNames: string[],
  regionNames: string[]
): Promise<boolean> {
  if (!structuredRequest(query)) return false
  const crags = cragNames.filter((name) => name && query.includes(name))
  if (crags.length > 1) return false
  const crag = crags[0]
  const area = areaNames
    .filter((name) => name && query.includes(name))
    .sort((a, b) => b.length - a.length)[0]
  const region = regionNames.find((name) => name && query.includes(name))
  const params = extractRouteFilters(query)
  if (crag) params.crag_name = crag
  if (area) params.area_name = area
  if (region && !crag) params.region = region
  const video = VIDEO.test(query) && !/(?:不要|不需|沒有|不必)(?:有|附)?影片/.test(query)
  if (video && !crag) return false
  if (VIDEO.test(query) && !video) return false
  if (!video && params.route_type === 'boulder') return false

  // 「我沒有完攀紀錄」只交代背景，不能用「完攀」兩字推斷曾爬過哪條路線或難度。
  const statements = query.split(/[，,。；;！？!?]/)
  const ascents = statements.filter((s) => ASCENT.test(s) && !INCOMPLETE.test(s))
  const highest = ascents
    .map((s) =>
      s.match(/(?:最高(?:完攀)?|完攀|爬過|爬完)\s*(5\.\d{1,2}[a-d]?)/i)?.[1]?.toLowerCase()
    )
    .find(Boolean)
  const preferred: string[] = []
  const notices: string[] = []
  const completed: Mention[] = []
  if (
    STATUS.test(query) ||
    /算進|包括|包含/.test(query) ||
    ascents.some((s) => !/^(?:我)?(?:最高)?(?:完攀|爬過|爬完)\s*5\.\d{1,2}[a-d]?\s*$/i.test(s))
  ) {
    const mentions = await mentionedRoutes(ctx.env.DB, query, crag)
    for (const route of mentions) {
      const parts = statements.filter((s) => s.includes(route.name))
      const closure = detectRouteClosure(route.description, route.tips)
      if (closure) {
        notices.push(`${route.name}${ROUTE_CLOSURE_LABELS[closure]}。`)
      } else if (
        parts.some((s) => /算進|包括|包含|列入/.test(s) && !/不算進|不包括|不包含|不列入/.test(s))
      ) {
        preferred.push(route.id)
      } else if (ascents.some((s) => s.includes(route.name))) {
        completed.push(route)
      }
    }
  }
  const base =
    highest ?? completed.sort((a, b) => gradeToNumeric(b.grade) - gradeToNumeric(a.grade))[0]?.grade
  if (!params.grade && !params.grade_min && !params.grade_max) {
    const next = base && /突破|進階|更難|下一條/.test(query) ? progression(base) : null
    if (next) {
      Object.assign(params, next)
      notices.push(`以你完攀的 ${base} 為基準，先挑戰 ${next.grade_min} 到 ${next.grade_max}。`)
    } else if (/中級/.test(query) && !/初級|初學|新手/.test(query)) {
      params.grade = '5.10'
      notices.push('先以 5.10 作為中級參考範圍。')
    } else if (!video && !completed.length && !preferred.length && !notices.length) return false
  }
  if (
    !params.route_type &&
    completed.length &&
    completed.every((r) => r.route_type === completed[0].route_type)
  )
    params.route_type = completed[0].route_type
  if (/經典/.test(query)) notices.push('現有資料沒有經典排名，以下依難度和路線特色挑選。')
  if (video) params.limit = recommendationLimit(query)
  const tool = video ? 'search_sql' : 'hybrid'
  const template = video ? 'ROUTES_WITH_VIDEOS' : undefined
  ctx.queryType = video ? 'sql' : 'hybrid'
  ctx.sqlTemplate = template
  ctx.sqlParams = params
  ctx.parsedQuery = { tool, params, confidence: 1, query_type: ctx.queryType, template }
  ctx.effectiveLlmModel = video
    ? ctx.pipelineConfig.lightweight_model
    : ctx.pipelineConfig.llm_model
  ctx.trace.query_parsing = { tool, query_type: ctx.queryType, params, template, confidence: 1 }
  if (completed.length)
    ctx.climbed_route_ids = [
      ...new Set([...(ctx.climbed_route_ids ?? []), ...completed.map((r) => r.id)]),
    ]
  ctx.recommendationIntent = { preferred, notice: notices.join('') }
  return true
}
