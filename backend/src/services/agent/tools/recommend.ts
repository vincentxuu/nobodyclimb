import { gradeToNumeric } from '../../core/climbing-schema'
import { loadPipelineConfig } from '../../core/config'
import { buildExcerpt, buildUrl, extractTitle, formatRouteForLLM } from '../../core/documents'
import { EmbeddingService } from '../../core/embedding'
import { detectRouteClosure } from '../../core/route-closure'
import { routeGrade, routeMetadata } from '../../core/route-filter'
import { hybridSearch } from '../../tools/hybrid-search'
import type { Tool, ToolContext, ToolResult } from '../types'
import { type AgentRouteSource, fetchLatestVideoMap } from './route-sources'
import { routeConstraints } from './search-routes'

// 复用 formatRouteForLLM 的參數型別，避免跨目錄模組解析問題
type RouteDoc = Parameters<typeof formatRouteForLLM>[0]

export const recommendTool: Tool = {
  name: 'recommend',
  tags: ['recommendation', 'personal'],
  alwaysLoad: false,
  concurrencySafe: false,
  maxResultChars: 3000,
  cacheTTL: 300,
  parameters: {
    type: 'object',
    properties: {
      crag: {
        type: 'string',
        description: '（可選）限定推薦的岩場名稱',
      },
      grade: {
        type: 'string',
        description: '（可選）限定推薦的難度，例如 5.10、5.11a',
      },
    },
    required: [],
  },

  prompt(ctx: ToolContext): string {
    if (!ctx.userId) {
      return '為用戶推薦個人化攀岩路線。（目前用戶未登入，無法使用此工具）'
    }
    return '根據用戶的攀登歷史，推薦個人化的進階攀岩路線，會排除已完攀的路線。僅適合「推薦我下一條」「適合我的」等以用戶歷史為基礎的推薦場景。若用戶明確指定難度（如 5.11）或想查特定條件路線清單，請改用 search_routes 工具。'
  },

  async execute(input: unknown, ctx: ToolContext): Promise<unknown> {
    if (!ctx.userId) {
      return { error: '用戶未登入，無法產生個人化推薦' }
    }

    const {
      crag,
      grade,
      query: request,
    } = input as {
      crag?: string
      grade?: string
      query?: string
    }
    const db = ctx.env.DB

    // recommend_agent 常只帶 query（如「推薦墾丁5.10的路線」）而沒填 crag / grade；
    // 此時要從問題本身解析岩場與難度，否則會跨岩場、跨難度推薦。明確參數優先（排在前面）。
    const constraintText = [grade, request].filter(Boolean).join(' ')
    const constraints = await routeConstraints(db, crag, constraintText)
    if (!constraints || (grade && !constraints.vectorFilter.grade_numeric)) {
      return { recommendations: [], count: 0 }
    }
    const { vectorFilter, matches } = constraints
    const hasGradeFilter = Boolean(vectorFilter.grade_numeric)

    // 取得用戶近期攀登記錄
    const ascents = await db
      .prepare(
        `SELECT r.name AS route_name, r.grade, ra.ascent_type AS style, c.name AS crag_name
         FROM user_route_ascents ra
         LEFT JOIN routes r ON ra.route_id = r.id
         LEFT JOIN crags c ON r.crag_id = c.id
         WHERE ra.user_id = ?
         ORDER BY ra.ascent_date DESC
         LIMIT 10`
      )
      .bind(ctx.userId)
      .all<{ route_name: string; grade: string; style: string; crag_name: string | null }>()

    // 取得已攀登路線 ID
    const climbedRoutes = await db
      .prepare('SELECT DISTINCT route_id FROM user_route_ascents WHERE user_id = ?')
      .bind(ctx.userId)
      .all<{ route_id: string }>()
    const climbedRouteIds = new Set((climbedRoutes.results ?? []).map((r) => r.route_id))

    // 建構查詢與篩選（沒有明確參數時沿用使用者原問題，保留岩場字樣供檢索）
    const query = crag
      ? `推薦適合我的 ${crag}${grade ? ` ${grade}` : ''} 攀岩路線`
      : request?.trim() || `推薦適合我的${grade ? ` ${grade}` : ''} 攀岩路線`

    // Embed + hybrid search
    const embeddingService = new EmbeddingService(ctx.env)
    const queryVector = await embeddingService.embed(query)
    const cfg = await loadPipelineConfig(db)

    const searchResult = await hybridSearch(ctx.env, {
      query,
      queryVector,
      vectorFilter,
      retrievalMethod: 'hybrid',
      config: {
        bm25_top_k: cfg.bm25_top_k,
        merge_top_k: Math.max(cfg.merge_top_k, 20), // 多撈一些，post-filter 後取 10
        min_rrf_score: cfg.min_rrf_score,
        min_rrf_score_filtered: cfg.min_rrf_score_filtered,
      },
    })

    // 從近期攀登紀錄推算用戶程度（最高 grade）
    const gradeNumerics = (ascents.results ?? [])
      .map((a) => gradeToNumeric(a.grade))
      .filter((n) => n > 0)
    const userMaxGrade = gradeNumerics.length > 0 ? Math.max(...gradeNumerics) : null

    // 轉換並排除已攀登路線（保留 url，供後續注入站內連結）
    let filtered = searchResult.candidateMatches
      .map((match) => {
        const doc = searchResult.documents.get(match.id)
        if (!doc || !matches(doc)) return null
        if (climbedRouteIds.has(doc.source_id)) return null
        // 封閉 / 資料註明不建議攀登的路線不推薦（GT-085）
        if (detectRouteClosure(doc.text)) return null
        return {
          id: doc.source_id,
          title: extractTitle(doc),
          excerpt: buildExcerpt(doc),
          score: match.score,
          text: doc.text.slice(0, 300),
          url: buildUrl(doc),
          _doc: doc as RouteDoc,
        }
      })
      .filter(Boolean) as Array<{
      id: string
      title: string
      excerpt: string
      score: number
      text: string
      url?: string
      _doc: RouteDoc
    }>

    // 明確難度（參數或問題中）已由 matches 強制驗證，個人能力僅在未指定時當作偏好。
    if (!hasGradeFilter && userMaxGrade !== null) {
      const minGrade = userMaxGrade
      const maxGrade = userMaxGrade + 10
      const gradeFiltered = filtered.filter((r) => {
        const gradeNum = routeGrade(routeMetadata(r._doc))
        if (gradeNum === 0) return true
        return gradeNum >= minGrade && gradeNum <= maxGrade
      })
      if (gradeFiltered.length >= 1) filtered = gradeFiltered
    }

    filtered = filtered.slice(0, 10)

    // 補上最新影片連結（與 pipeline 的 popularity-rerank 共用同一資料來源）
    const latestVideoMap = await fetchLatestVideoMap(
      db,
      filtered.map((r) => r.id)
    )
    const recommendations = filtered.map((r) => {
      const { _doc, ...rest } = r
      return {
        ...rest,
        latestVideoUrl: latestVideoMap.get(r.id),
        formattedText: formatRouteForLLM(_doc, latestVideoMap.get(r.id)),
      }
    })

    return {
      recentAscents: ascents.results ?? [],
      recommendations,
      count: recommendations.length,
    }
  },

  formatResult(raw: unknown): ToolResult {
    const data = raw as {
      error?: string
      recentAscents?: Array<{ route_name: string; grade: string }>
      recommendations?: Array<{
        id: string
        title: string
        excerpt?: string
        text?: string
        url?: string
        score?: number
        latestVideoUrl?: string
        formattedText?: string
      }>
      count?: number
    }

    if (data.error) {
      return { content: data.error }
    }

    const lines: string[] = []
    if (data.recommendations?.length) {
      lines.push(`推薦路線（${data.count} 條）：`)
      for (const r of data.recommendations) {
        lines.push(r.formattedText ?? r.title)
      }
    } else {
      lines.push('目前沒有推薦路線。')
    }

    // 結構化來源保留給 post_loop 注入站內連結與影片連結用
    const sources: AgentRouteSource[] = (data.recommendations ?? [])
      .filter((r) => r.url)
      .map((r) => ({
        id: r.id,
        type: 'route' as const,
        title: r.title,
        url: r.url,
        excerpt: r.excerpt,
        score: r.score,
        latestVideoUrl: r.latestVideoUrl,
      }))

    return {
      content: lines.join('\n'),
      metadata: { resultCount: data.count ?? 0, sources },
    }
  },
}
