import type { AIAskRequest, AIChatMessage } from '../../types'
import { parseRouteType } from '../core/climbing-schema'
import { routeHistory } from '../core/route-history'
import { buildHybridCandidateSources } from '../core/sql-sources'
import { parseYdsFilter, type YdsFilter } from '../core/yds-filter'
import { TextToSqlService } from '../domain/text-to-sql'
import { detectUnknownPlace } from '../tools/unknown-place-guard'
import { renderGradeSelection } from './recommendation-candidates'

// 「這幾條哪條最短」仍是比較，不應把要比較的路線排除。
function asksForAlternatives(input: string) {
  const text = input.normalize('NFKC').trim().replaceAll('其它', '其他')
  if (
    /其他岩場|其他地區|其他類型|其他難度|其他人|其他攀岩者|其他建議|其他問題|總共|多少條|影片|裝備|攻略|天氣|交通|住宿|訓練|岩館|為什麼/.test(
      text
    )
  )
    return false
  return (
    /換一?[批組]|換[幾一]條|不要再?重複|再推薦|再來.*條/.test(text) ||
    /(?:其他|別的|不一樣的|更多|還有).*(?:路線|5\.\d)|推薦.*(?:其他|別的|不一樣)/.test(text) ||
    /^(?:還有)?(?:其他|別的|不一樣的|還有哪些|更多|還有)(?:的)?[嗎呢]?[?!。]*$/.test(text)
  )
}

// 「墾丁呢」只替換岩場，不把一般問句當成換批。
function placeFollowUp(text: string) {
  return text.trim().match(/^那?([\p{Script=Han}]{2,10})呢[？?]?$/u)?.[1]
}

function routeChain(history: AIChatMessage[]) {
  const ids = new Set<string>()
  const questions: string[] = []
  // 往回找到這一串換批的原始問題。僅採用回答內的路線連結，不採用全部檢索來源。
  for (let i = history.length - 1; i >= 0; i--) {
    const { role, content } = history[i]
    if (role === 'assistant') {
      for (const match of content.matchAll(/\]\(\/crag\/[^/\s]+\/route\/([^/?#)\s]+)/g))
        ids.add(match[1])
    } else {
      // 插問同一批的細節不會開啟新的推薦條件。
      if (
        /^(?:這幾條|這些|其中|第[一二三四五六七八九十\d]+條)/.test(content) &&
        !asksForAlternatives(content)
      )
        continue
      questions.push(content)
      if (!asksForAlternatives(content) && !placeFollowUp(content)) break
    }
  }
  return { ids, questions: questions.reverse() }
}

type Place = { name: string; region: string | null; area: string | null }

function conditions(questions: string[], places: Place[]) {
  let grade: YdsFilter = {}
  let routeType = null
  let crag: string | undefined
  let region: string | undefined
  let area: string | undefined
  const known = places.flatMap((p) => [p.name, p.region, p.area]).filter((s): s is string => !!s)
  for (const text of questions) {
    const place = placeFollowUp(text)
    if (place && !asksForAlternatives(text) && !known.includes(place)) return null
    if (detectUnknownPlace(text.replace(/不一樣的|別的/g, ''), known)) return null
    const filter = parseYdsFilter(text)
    if (filter.grade || filter.grade_min || filter.grade_max) grade = filter
    routeType = parseRouteType(text) ?? routeType
    const nextCrag = places.find((p) => text.includes(p.name))?.name
    const nextRegion = places.find((p) => p.region && text.includes(p.region))?.region
    if (nextCrag && nextCrag !== crag) {
      crag = nextCrag
      area = region = undefined
    }
    if (nextRegion) {
      if (!nextCrag && !places.some((p) => p.name === crag && p.region === nextRegion)) {
        crag = area = undefined
      }
      region = nextRegion
    }
    const nextArea = places.find((p) => p.area && text.includes(p.area))?.area
    if (nextArea) area = nextArea
  }
  if (!Object.keys(grade).length) return null
  return { ...grade, crag_name: crag, area_name: area, region, route_type: routeType }
}

// 先從完整集合扣掉已展示的路線，才分級取樣。三種引擎共用，避免由模型猜測前輪 ID。
export async function routeAlternatives(db: D1Database, request: AIAskRequest, userId?: string) {
  if (!asksForAlternatives(request.query) && !placeFollowUp(request.query)) return null
  const history = await routeHistory(db, request, userId)
  const { ids, questions } = routeChain(history)
  if (!ids.size || !questions.length) return null
  try {
    return await nextBatch(db, request, questions, ids)
  } catch (error) {
    return {
      answer: '這次無法完成路線查詢，請稍後再試。',
      sources: [],
      trace: {
        result: 'query_error',
        error: error instanceof Error ? error.message : String(error),
      },
    }
  }
}

async function nextBatch(
  db: D1Database,
  request: AIAskRequest,
  questions: string[],
  ids: Set<string>
) {
  const { results } = await db
    .prepare(
      `SELECT c.name, c.region, a.name AS area FROM crags c LEFT JOIN areas a ON a.crag_id = c.id
     WHERE c.name <> '' ORDER BY length(c.name) DESC, length(a.name) DESC`
    )
    .all<Place>()
  const turns = [...questions, request.query]
  // 否定條件不能用正向匹配，避免把「不要傳攀」解讀成只找傳攀。
  if (
    turns.some((text) =>
      /(?:不要|不想|排除|不含|別選)/.test(text.replace(/不要再?(?:重複|一樣)/g, ''))
    )
  ) {
    return {
      answer: '想改找哪個岩場、難度或攀登類型？請直接告訴我想保留的條件，例如「龍洞 5.11 運攀」。',
      sources: [],
      trace: { result: 'clarify_filters' },
    }
  }
  const params = conditions(turns, results)
  if (!params) return null
  const excluded = [...new Set([...ids, ...(request.climbed_route_ids ?? [])])]
  const candidates = await new TextToSqlService(db).queryCandidates(params, excluded)
  const selection = renderGradeSelection({ mode: 'alternatives' }, candidates, request.query)
  return {
    answer: candidates.length
      ? selection.answer
      : '依照目前條件，已經沒有其他可推薦的路線了。要換個岩場、難度或攀登類型嗎？',
    sources: buildHybridCandidateSources(selection.rows),
    trace: {
      params,
      shown_count: ids.size,
      candidate_count: candidates.length,
      remaining: candidates[0]?.total_count ?? 0,
    },
  }
}
