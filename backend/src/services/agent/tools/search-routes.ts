import { parseRouteType } from '../../core/climbing-schema'
import { loadPipelineConfig } from '../../core/config'
import { buildExcerpt, buildUrl, extractTitle, formatRouteForLLM } from '../../core/documents'
import { EmbeddingService } from '../../core/embedding'
import { detectRouteClosure, isRecommendationQuery } from '../../core/route-closure'
import { matchesRouteFilter, routeMetadata } from '../../core/route-filter'
import { parseYdsFilter, ydsNumericRange } from '../../core/yds-filter'
import { hybridSearch } from '../../tools/hybrid-search'
import type { Tool, ToolContext, ToolResult } from '../types'
import { isSmallModel } from '../types'
import { type AgentRouteSource, fetchLatestVideoMap } from './route-sources'

// 复用 formatRouteForLLM 的參數型別，避免跨目錄模組解析問題
type RouteDoc = Parameters<typeof formatRouteForLLM>[0]

// Agent 混合查詢可能從全文搜尋或放寬條件的備援取回候選，輸出前一律重驗必要條件。
export async function routeConstraints(db: D1Database, crag: string | undefined, query: string) {
  const cragName = crag?.trim()
  const row = cragName
    ? await db
        .prepare('SELECT id FROM crags WHERE name = ? OR slug = ? COLLATE NOCASE LIMIT 1')
        .bind(cragName, cragName)
        .first<{ id: string }>()
    : query && !crag
      ? await db
          .prepare(
            "SELECT id FROM crags WHERE name <> '' AND instr(?, name) > 0 ORDER BY length(name) DESC LIMIT 1"
          )
          .bind(query)
          .first<{ id: string }>()
      : null
  if (cragName && !row) return null

  const yds = parseYdsFilter(query)
  const grade = ydsNumericRange(yds)
  const wholeGrade = /^5\.1[0-5]$/.test(yds.grade ?? '') ? yds.grade : undefined
  const routeType = parseRouteType(query)
  const vectorFilter: Record<string, unknown> = { type: { $eq: 'route' } }
  if (row) vectorFilter.crag_id = { $eq: row.id }
  if (grade) vectorFilter.grade_numeric = grade
  if (routeType) vectorFilter.route_type = { $eq: routeType }

  const matches = (doc: RouteDoc) => matchesRouteFilter(doc, vectorFilter)
  return { vectorFilter, matches, wholeGrade }
}

// Agent 的向量結果只代表取回的候選。以可推薦子級覆蓋率選一種類型，不影響一般清單。
function sameTypeCandidates<T extends { _doc: RouteDoc }>(routes: T[], grade: string) {
  const grades = new Set([grade, ...['a', 'b', 'c', 'd'].map((suffix) => grade + suffix)])
  const groups = new Map<string, { items: T[]; grades: Set<string> }>()
  for (const route of routes) {
    const { grade: value, route_type: type = '' } = routeMetadata(route._doc)
    if (typeof value !== 'string' || !grades.has(value.toLowerCase())) continue
    if (/難度未定|難度評級低於/.test(route._doc.text) || detectRouteClosure(route._doc.text))
      continue
    const group = groups.get(type) ?? { items: [] as T[], grades: new Set<string>() }
    group.items.push(route)
    if (value !== grade) group.grades.add(value.toLowerCase())
    groups.set(type, group)
  }
  const first = [...groups].sort(
    ([a, x], [b, y]) =>
      y.grades.size - x.grades.size ||
      Number(b === 'sport') - Number(a === 'sport') ||
      y.items.length - x.items.length
  )[0]
  return first?.[1].items ?? []
}

// 工具結果有筆數與字數上限。先列出各子級最相關的可推薦路線，其他候選維持檢索順序。
function prioritizeSubgrades<T extends { _doc: RouteDoc }>(routes: T[], grade: string) {
  const best = new Map<string, T>()
  for (const route of routes) {
    const value = routeMetadata(route._doc).grade
    const level = typeof value === 'string' ? value.toLowerCase() : undefined
    if (!level || best.has(level) || detectRouteClosure(route._doc.text)) continue
    best.set(level, route)
  }
  const first = new Set<T>()
  for (const suffix of ['a', 'b', 'c', 'd']) {
    const route = best.get(grade + suffix)
    if (route) first.add(route)
  }
  return {
    ranked: [...first, ...routes.filter((route) => !first.has(route))],
    representativeCount: first.size,
  }
}

export const searchRoutesTool: Tool = {
  name: 'search_routes',
  tags: ['retrieval', 'routes'],
  alwaysLoad: true,
  concurrencySafe: true,
  maxResultChars: 3000,
  cacheTTL: 3600,
  // 公開資料，與登入者無關，可跨使用者共用快取
  cacheScope: 'shared',
  parameters: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: '保留難度與攀登類型的查詢文字（中文或英文），指定的岩場請填入 crag',
      },
      crag: {
        type: 'string',
        description: '（可選）限定搜尋的岩場名稱',
      },
    },
    required: ['query'],
  },

  prompt(ctx: ToolContext): string {
    let desc =
      '搜尋台灣攀岩路線資料庫（混合向量 + 全文檢索）。輸入自然語言描述想找的路線（例如「龍洞 5.10 運動攀」、「適合新手的路線」）。回傳相關路線的名稱、難度、岩場、類型等資訊。'

    if (isSmallModel(ctx.models.orchestrator)) {
      desc +=
        '\n\n使用範例：\n- 「龍洞 5.10 的裂隙路線」→ { "query": "5.10 裂隙", "crag": "龍洞" }\n- 「適合新手的 sport 路線」→ { "query": "新手 sport" }\n- 「大砲岩簡單的路線」→ { "query": "簡單", "crag": "大砲岩" }'
    }

    if (ctx.availableTools.includes('weather')) {
      desc += '\n\n提示：如果用戶問適不適合去某個岩場，建議先用 weather 確認天氣再搜路線。'
    }

    return desc
  },

  async execute(input: unknown, ctx: ToolContext): Promise<unknown> {
    const { query, crag } = input as { query: string; crag?: string }

    const constraints = await routeConstraints(ctx.env.DB, crag, query)
    if (!constraints) return { results: [], count: 0 }
    const { vectorFilter, matches, wholeGrade } = constraints

    // Embed query
    const embeddingService = new EmbeddingService(ctx.env)
    const embedStart = Date.now()
    const queryVector = await embeddingService.embed(query)
    const embeddingMs = Date.now() - embedStart

    // 載入檢索設定
    const cfg = await loadPipelineConfig(ctx.env.DB)

    // 執行混合搜尋
    const retrievalStart = Date.now()
    const result = await hybridSearch(ctx.env, {
      query,
      queryVector,
      vectorFilter,
      retrievalMethod: 'hybrid',
      config: {
        bm25_top_k: cfg.bm25_top_k,
        merge_top_k: wholeGrade ? Math.max(cfg.merge_top_k, 20) : cfg.merge_top_k,
        min_rrf_score: cfg.min_rrf_score,
        min_rrf_score_filtered: cfg.min_rrf_score_filtered,
      },
    })
    const retrievalMs = Date.now() - retrievalStart

    // 轉換為 Agent 格式（保留 url，供後續注入站內連結）
    const candidates = result.candidateMatches
      .map((match) => {
        const doc = result.documents.get(match.id)
        if (!doc || !matches(doc)) return null
        return {
          id: doc.source_id,
          title: extractTitle(doc),
          excerpt: buildExcerpt(doc),
          score: Math.round(match.score * 1000) / 1000,
          text: doc.text.slice(0, 500),
          url: buildUrl(doc),
          // 保留原始文件供 formatRouteForLLM 使用（formatResult 時移除）
          _doc: doc as RouteDoc,
        }
      })
      .filter((route) => route !== null)

    const eligible =
      wholeGrade && isRecommendationQuery(query)
        ? sameTypeCandidates(candidates, wholeGrade)
        : candidates
    const { ranked, representativeCount } = wholeGrade
      ? prioritizeSubgrades(eligible, wholeGrade)
      : { ranked: candidates, representativeCount: 0 }
    const routes = ranked.slice(0, 10)

    // 補上最新影片連結（與 pipeline 的 popularity-rerank 共用同一資料來源）
    const latestVideoMap = await fetchLatestVideoMap(
      ctx.env.DB,
      routes.map((r) => r.id)
    )
    const enriched = routes.map((r) => {
      const { _doc, ...rest } = r
      return {
        ...rest,
        latestVideoUrl: latestVideoMap.get(r.id),
        formattedText: formatRouteForLLM(_doc, latestVideoMap.get(r.id)),
      }
    })

    return {
      results: enriched,
      count: enriched.length,
      representativeCount,
      _trace: {
        embedding: { duration_ms: embeddingMs },
        filter: { applied: vectorFilter },
        retrieval: {
          ...result.trace,
          duration_ms: retrievalMs,
          top_score: result.retrievalScore,
          doc_count: enriched.length,
        },
      },
    }
  },

  formatResult(raw: unknown): ToolResult {
    const data = raw as {
      results: Array<{
        id: string
        title: string
        excerpt?: string
        score?: number
        text?: string
        url?: string
        latestVideoUrl?: string
        formattedText?: string
      }>
      count: number
      representativeCount?: number
      _trace?: Record<string, unknown>
    }
    if (!data.results?.length) {
      return {
        content: '未找到符合條件的路線。',
        metadata: { resultCount: 0, _trace: data._trace },
      }
    }
    const lines = data.results.map((r) => r.formattedText ?? r.title)
    // 工具只提供分組資料，保留其他候選供指定條數、風格或完整清單使用。
    const count = data.representativeCount ?? 0
    const sections = count
      ? [
          `【各子級代表】\n${lines.slice(0, count).join('\n\n')}`,
          count < lines.length ? `【其他候選】\n${lines.slice(count).join('\n\n')}` : '',
        ].filter(Boolean)
      : lines
    // 結構化來源保留給 post_loop 注入站內連結與影片連結用
    const sources: AgentRouteSource[] = data.results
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
      content: `找到 ${data.count} 條路線：\n\n${sections.join('\n\n')}`,
      metadata: { resultCount: data.count, _trace: data._trace, sources },
    }
  },
}
