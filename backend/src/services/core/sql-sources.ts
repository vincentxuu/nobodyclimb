import type { AISource } from '../../types'

// 未命名路線以 ID 區分，確保正文、來源卡片與逾時清單能對應同一條路線。
export function candidateTitle(row: Record<string, unknown>): string {
  const name = typeof row.name === 'string' ? row.name.trim() : ''
  if (name && name !== '未命名') return name
  return typeof row.id === 'string' && row.id ? `未命名（${row.id}）` : ''
}

/**
 * Hybrid 路徑的 SQL 候選轉成路線 sources。
 * 以前 hybrid 回答完全沒有 sources：前端沒有來源卡片與路線連結，ai_query_logs 也存成 []，
 * 下一輪「這些路線中哪一條最短？」找不到上一輪來源（followup.matched_log=false）。
 */
export function buildHybridCandidateSources(
  candidates: Array<Record<string, unknown>> | undefined
): AISource[] {
  const sources: AISource[] = []
  const seen = new Set<string>()
  for (const r of candidates ?? []) {
    const id = typeof r.id === 'string' ? r.id.trim() : ''
    const title = candidateTitle(r)
    if (!id || !title || seen.has(id)) continue
    seen.add(id)
    const cragId = typeof r.crag_id === 'string' ? r.crag_id : ''
    const excerpt = [r.grade, r.crag_name].filter((v) => typeof v === 'string' && v).join('，')
    sources.push({
      id,
      type: 'route',
      title,
      url: cragId ? `/crag/${cragId}/route/${id}` : undefined,
      excerpt: typeof r.description === 'string' && r.description ? r.description : excerpt,
      score: 0,
      ...(typeof r.latestVideoUrl === 'string' && r.latestVideoUrl
        ? { latestVideoUrl: r.latestVideoUrl }
        : {}),
    })
  }
  return sources
}

// Agent、SQL 直查與 graph 走相同的來源轉換。統計列沒有實體 ID，不能當成路線卡片。
// 最新影片由 QueryService 在各路徑回傳前統一補齊，這裡不再查一次 D1。
export function buildSqlSources(template: string, rows: Record<string, unknown>[]): AISource[] {
  const video = template === 'LIST_VIDEOS_FOR_ROUTE'
  if (video || template === 'CRAG_INFO_LOOKUP' || template === 'RANK_CRAGS_BY_ROUTES') {
    const sources: AISource[] = []
    for (const row of rows) {
      const title = video ? row.title : row.name
      if (
        typeof row.id !== 'string' ||
        !row.id.trim() ||
        typeof title !== 'string' ||
        !title.trim()
      )
        continue
      if (video && (typeof row.youtube_id !== 'string' || !/^[\w-]+$/.test(row.youtube_id)))
        continue
      sources.push({
        id: row.id,
        type: video ? 'video' : 'crag',
        title,
        url: video ? `https://youtube.com/watch?v=${row.youtube_id}` : `/crag/${row.id}`,
        excerpt: typeof row.region === 'string' ? row.region : '',
        score: 0,
      })
    }
    return sources
  }
  return buildHybridCandidateSources(
    rows.filter((row) => typeof row.crag_id === 'string' && row.crag_id.trim())
  )
}
