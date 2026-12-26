import { Hono } from 'hono'
import { validator } from 'hono-openapi'
import { z } from 'zod'
import { authMiddleware } from '../middleware/auth'
import type { Env } from '../types'

// 獨立於公開 API。缺少設定、非 Preview 或非指定的一般帳號均拒絕。
export const previewGolden = new Hono<{ Bindings: Env }>()
const path = '/api/v1/ai/eval-trace'

previewGolden.notFound((c) => c.json({ success: false, error: 'NotFound' }, 404))
previewGolden.onError((_, c) => c.json({ success: false, error: 'TraceUnavailable' }, 500))
previewGolden.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  const url = new URL(c.req.url)
  if (
    c.req.method !== 'GET' ||
    url.origin !== 'https://api-preview.nobodyclimb.cc' ||
    url.search ||
    c.env.PREVIEW_GOLDEN_ENABLED !== 'true' ||
    !c.env.PREVIEW_EVAL_USER_ID
  )
    return c.notFound()
  await next()
})

previewGolden.use('*', authMiddleware, async (c, next) => {
  const user = c.get('user')
  if (user.sub !== c.env.PREVIEW_EVAL_USER_ID || user.role !== 'user')
    return c.json({ success: false, error: 'Forbidden' }, 403)
  // 確認登入後帳號未被停用或改為管理員。
  const active = await c.env.DB.prepare(
    "SELECT 1 FROM users WHERE id = ? AND role = 'user' AND is_active = 1"
  )
    .bind(user.sub)
    .first()
  if (!active) return c.json({ success: false, error: 'Forbidden' }, 403)
  await next()
})

previewGolden.get(path, (c) => c.json({ success: true, data: { ready: true } }))

interface TraceRow {
  token_count: number | null
  groundedness_score: number | null
  auto_score: number | null
  query_type: string | null
  tool: string | null
  applied: string | null
  params: string | null
  candidates: number | null
  paths: number | null
  degraded: number | null
  crag_fallback: number | null
  reranker_used: number | null
  cache_type: string | null
}

// 只保留 Golden 使用的篩選條件。未來新增欄位不得自動外流。
const filterValue = z.union([z.string(), z.number()]).optional().catch(undefined)
const equality = z
  .union([
    z.string(),
    z.object({ $eq: z.string().optional(), $in: z.array(z.string()).optional() }),
  ])
  .optional()
  .catch(undefined)
const appliedFilters = z.object({
  grade_gte: filterValue,
  grade_lte: filterValue,
  grade_min: filterValue,
  grade_max: filterValue,
  grade: filterValue,
  grade_numeric: z
    .union([
      z.number(),
      z.object({
        $gte: z.number().optional(),
        $lte: z.number().optional(),
        $eq: z.number().optional(),
      }),
    ])
    .optional()
    .catch(undefined),
  location: filterValue,
  crag_name: filterValue,
  crag_id: equality,
  area_id: equality,
  route_type: equality,
  type: equality,
})

previewGolden.get(
  path + '/:id',
  validator('param', z.object({ id: z.string().uuid() }), (result, c) => {
    if (!result.success) return c.json({ success: false, error: 'InvalidQueryId' }, 400)
  }),
  async (c) => {
    const { id } = c.req.valid('param')
    // 不查詢原始問題、回答、完整 pipeline_trace、文件內容及其他人的紀錄。
    const row = await c.env.DB.prepare(`
      SELECT token_count, groundedness_score, auto_score, query_type,
        json_extract(pipeline_trace, '$.query_parsing.tool') AS tool,
        json_extract(pipeline_trace, '$.filter.applied') AS applied,
        json_extract(pipeline_trace, '$.query_parsing.params') AS params,
        json_extract(pipeline_trace, '$.retrieval.candidates_after_filter') AS candidates,
        COALESCE(json_extract(pipeline_trace, '$.retrieval.paths_count'),
                 json_array_length(pipeline_trace, '$.retrieval.paths')) AS paths,
        json_extract(pipeline_trace, '$.retrieval.degraded') AS degraded,
        json_extract(pipeline_trace, '$.retrieval.crag_fallback') AS crag_fallback,
        json_extract(pipeline_trace, '$.retrieval.reranker_used') AS reranker_used,
        json_extract(pipeline_trace, '$.cache.type') AS cache_type
      FROM ai_query_logs WHERE id = ? AND user_id = ?
    `)
      .bind(id, c.get('userId'))
      .first<TraceRow>()
    if (!row) return c.notFound()
    // SQL 直查不一定產生向量篩選。只有 applied 缺席才使用解析條件，保留兩者的區別。
    const applied = row.applied == null ? undefined : appliedFilters.parse(JSON.parse(row.applied))
    const params =
      !applied && row.params != null ? appliedFilters.parse(JSON.parse(row.params)) : undefined
    return c.json({
      success: true,
      data: {
        token_count: row.token_count,
        quality: {
          groundedness_score: row.groundedness_score,
          auto_score: row.auto_score,
          // 依實際執行路徑判斷。解析器選過 SQL 不代表最後沒有退回檢索。
          judge_expected:
            row.query_type == null
              ? null
              : !['sql', 'general-knowledge', 'clarification-needed'].includes(row.query_type),
        },
        pipeline_trace: {
          query_parsing: { tool: row.tool, params },
          filter: { applied },
          retrieval: {
            candidates_after_filter: row.candidates,
            paths_count: row.paths,
            degraded: Boolean(row.degraded),
            crag_fallback: Boolean(row.crag_fallback),
            reranker_used: Boolean(row.reranker_used),
          },
          cache: { type: row.cache_type },
        },
      },
    })
  }
)
