import type { AISource, AiRouteDetails } from '@nobodyclimb/types'
import { formatRouteLength } from './documents'
import { detectRouteClosure } from './route-closure'
import { VALID_YOUTUBE_ID_SQL } from './route-video'

interface RouteRow {
  id: string
  crag_id: string
  grade: string | null
  route_type: AiRouteDetails['route_type'] | null
  crag_name: string
  area_name: string | null
  height: string | number | null
  description: string | null
  tips: string | null
  youtube_id: string | null
}

// 部分檢索來源的 id 是索引文件 ID。依站內路線網址查詢，再核對岩場，不能依同名配對。
export async function enrichRouteSources(db: D1Database, sources: AISource[]) {
  const ids = new Set<string>()
  for (const source of sources) {
    if (source.type !== 'route' || source.route_details) continue
    const id = source.url?.match(/^\/crag\/[^/]+\/route\/([^/?#]+)$/)?.[1]
    if (id) ids.add(id)
  }
  if (!ids.size) return sources

  const routes = new Map<string, RouteRow>()
  const keys = [...ids]
  // D1 每個陳述式最多接受 100 個參數，避免逐條查詢。
  for (let i = 0; i < keys.length; i += 100) {
    const batch = keys.slice(i, i + 100)
    try {
      const rows = await db
        .prepare(
          `SELECT r.id, r.crag_id, r.grade, r.route_type, r.height, r.description, r.tips,
                c.name AS crag_name, a.name AS area_name,
                (SELECT v.youtube_id FROM route_videos rv JOIN videos v ON v.id = rv.video_id
                 WHERE rv.route_id = r.id AND ${VALID_YOUTUBE_ID_SQL}
                 ORDER BY COALESCE(v.published_at, rv.created_at) DESC, rv.id LIMIT 1) AS youtube_id
         FROM routes r JOIN crags c ON c.id = r.crag_id LEFT JOIN areas a ON a.id = r.area_id
         WHERE r.status = 'published' AND r.id IN (${batch.map(() => '?').join(',')})`
        )
        .bind(...batch)
        .all<RouteRow>()
      for (const row of rows.results) routes.set(`/crag/${row.crag_id}/route/${row.id}`, row)
    } catch {
      // 額外資料不可用時仍保留完整回答與既有來源。
      break
    }
  }
  return sources.map((source) => {
    const row = source.type === 'route' && source.url && routes.get(source.url)
    if (!row || source.route_details) return source
    const details: AiRouteDetails = {
      grade: row.grade || undefined,
      route_type: row.route_type || undefined,
      crag_name: row.crag_name || undefined,
      area_name: row.area_name || undefined,
      length: formatRouteLength(row.height) || undefined,
      closure: detectRouteClosure(row.description, row.tips) ?? undefined,
    }
    const video =
      row.youtube_id && /^[\w-]+$/.test(row.youtube_id)
        ? `https://youtube.com/watch?v=${row.youtube_id}`
        : undefined
    return { ...source, route_details: details, latestVideoUrl: source.latestVideoUrl || video }
  })
}

// 舊對話只補有站內路線連結的來源，不修改儲存內容或新增模型請求。
export async function enrichStoredRoutes(
  db: D1Database,
  messages: { role: string; content: string; sources: unknown }[]
) {
  const pending: AISource[] = []
  for (const message of messages) {
    if (message.role !== 'assistant' || !Array.isArray(message.sources)) continue
    for (const source of message.sources) {
      if (
        source?.type === 'route' &&
        !source.route_details &&
        typeof source.url === 'string' &&
        source.url &&
        message.content.includes(`](${source.url})`)
      )
        pending.push(source)
    }
  }
  if (!pending.length) return
  const enriched = await enrichRouteSources(db, pending)
  enriched.forEach((source, index) => {
    if (source.route_details) pending[index].route_details = source.route_details
  })
}
