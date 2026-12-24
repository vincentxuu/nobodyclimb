import { OMIT_MISSING_FIELDS_RULE } from '../../../utils/ai-prompts'
import { buildSqlSources } from '../../core/sql-sources'
import { CLAIM_AWARE_TEMPLATES, CLAIMED_ASCENT_RULES } from '../../domain/claimed-ascents'
import { TextToSqlService } from '../../domain/text-to-sql'
import type { Tool, ToolContext, ToolResult } from '../types'
import { isSmallModel } from '../types'

const HIDDEN_RESULT_KEYS = new Set(['id', 'crag_id', 'route_id', 'user_id', 'area_id'])

export const sqlQueryTool: Tool = {
  name: 'sql_query',
  tags: ['data', 'statistics'],
  alwaysLoad: true,
  concurrencySafe: true,
  maxResultChars: 2000,
  cacheTTL: 300,
  parameters: {
    type: 'object',
    properties: {
      template: {
        type: 'string',
        description: 'SQL 查詢模板名稱',
        enum: [
          'COUNT_ROUTES_AT_CRAG',
          'LIST_ROUTES_BY_CRITERIA',
          'LIST_ROUTES_AT_GRADE',
          'ROUTE_INFO_LOOKUP',
          'CRAG_INFO_LOOKUP',
          'RANK_CRAGS_BY_ROUTES',
          'GRADE_DISTRIBUTION',
          'ROUTE_TYPE_DISTRIBUTION',
          'ROUTE_FIRST_ASCENT',
          'LIST_VIDEOS_FOR_ROUTE',
          'ROUTES_WITH_VIDEOS',
          'MY_ASCENT_COUNT',
          'MY_ASCENT_BY_TYPE',
          'MY_ASCENT_LIST',
          'MY_ASCENT_AT_CRAG',
          'MY_ASCENT_BY_DATE',
          'MY_HIGHEST_GRADE',
          'MY_RATED_ROUTES',
        ],
      },
      params: {
        type: 'object',
        description: '查詢參數（如 crag_name, grade, route_type 等；個人查詢的身分由系統自動帶入）',
        properties: {},
        additionalProperties: true,
      },
    },
    required: ['template'],
  },

  prompt(ctx: ToolContext): string {
    let desc = '查詢攀岩資料庫的結構化資料。支援：路線統計、難度分佈、岩場資訊、個人攀登記錄等。'
    if (ctx.userId) {
      // 不把真實 user id 放進 prompt：MY_* 模板由 execute 自動帶入，模型知道 id 只會被照抄進回答
      desc +=
        ' 用戶已登入，可用 MY_* 模板查詢自己的攀登記錄（身分由系統自動帶入，不需要也不可輸出用戶 ID）。'
    } else {
      desc += ' 注意：用戶未登入，無法使用 MY_* 系列個人查詢模板。'
    }

    // 小模型附加 few-shot
    if (isSmallModel(ctx.models.orchestrator)) {
      desc +=
        '\n\n使用範例：\n- 「龍洞有幾條路線？」→ { "template": "COUNT_ROUTES_AT_CRAG", "params": { "crag_name": "龍洞" } }\n- 「5.10 的路線有哪些？」→ { "template": "LIST_ROUTES_AT_GRADE", "params": { "grade": "5.10a" } }\n- 「我爬過幾條路線？」→ { "template": "MY_ASCENT_COUNT" }'
    }

    return desc
  },

  async execute(input: unknown, ctx: ToolContext): Promise<unknown> {
    const { template, params = {} } = input as {
      template: string
      params?: Record<string, unknown>
    }

    // 個人查詢需要 userId，未登入時直接回錯誤
    if (template.startsWith('MY_') && !ctx.userId) {
      return { rows: [], template, error: '用戶未登入，無法使用個人查詢模板' }
    }

    const service = new TextToSqlService(ctx.env.DB)

    // 個人查詢自動注入 user_id
    const queryParams = { ...params }
    if (template.startsWith('MY_') && ctx.userId) {
      queryParams.user_id = ctx.userId
    }

    const queryStart = Date.now()
    const result = await service.execute(template, queryParams)
    const queryMs = Date.now() - queryStart

    return {
      ...result,
      _trace: {
        text_to_sql: {
          template,
          params: queryParams,
          query_ms: queryMs,
          row_count: result.rows?.length ?? 0,
        },
      },
    }
  },

  formatResult(raw: unknown): ToolResult {
    const data = raw as {
      rows: Record<string, unknown>[]
      template: string
      total?: number
      _trace?: Record<string, unknown>
    }
    // 個人完攀查詢：資料庫只有使用者記錄過的完攀，對話中剛說過的完攀可能還沒記錄
    const claimNote = CLAIM_AWARE_TEMPLATES.has(data.template)
      ? `\n\n注意：以上只是使用者記錄在個人頁的完攀。${CLAIMED_ASCENT_RULES.replaceAll('<data>', '查詢結果')}`
      : ''
    if (!data.rows?.length) {
      return {
        content: `查詢 ${data.template} 沒有結果。${claimNote}`,
        metadata: { resultCount: 0, template: data.template, _trace: data._trace },
      }
    }
    // 將結果轉為表格文字
    // 內部 id 不給模型看（來源卡片另外由 rows 組），避免被照抄進回答
    const keys = Object.keys(data.rows[0]).filter((k) => !HIDDEN_RESULT_KEYS.has(k))
    const header = keys.join(' | ')
    const rows = data.rows.map((row) => keys.map((k) => String(row[k] ?? '')).join(' | '))
    return {
      // 清單模板被 LIMIT 截斷時寫出真實總數，避免把列出筆數當成總數（GT-019）
      content: `${data.template} 查詢結果（${
        data.total !== undefined && data.total > data.rows.length
          ? `符合條件共 ${data.total} 筆，以下只列出前 ${data.rows.length} 筆`
          : `${data.rows.length} 筆`
      }）：\n\n${header}\n${'-'.repeat(header.length)}\n${rows.join('\n')}\n\n格式提醒：${OMIT_MISSING_FIELDS_RULE}。${claimNote}`,
      metadata: {
        resultCount: data.rows.length,
        template: data.template,
        sources: buildSqlSources(data.template, data.rows),
        _trace: data._trace,
      },
    }
  },
}
