import type { AgentResult, ToolContext } from './types'

export interface RoutingTrace {
  path: 'greeting' | 'system' | 'privacy' | 'general_knowledge' | 'direct' | 'loop'
  skills: string[]
  tools: string[]
  fallback?: 'general_knowledge' | 'direct'
}

interface DraftTrace {
  module: 'goals'
  // 由目標模組產生的隨機識別碼。client_request_id 可由呼叫者指定，不可寫入。
  draft_id: string
  // 只代表路由已接收，後續安全檢查、斷線或網路錯誤仍可能阻止交付。
  delivery: 'queued' | 'failed'
}

export function trackDraftDelivery(send: ToolContext['onDraft']) {
  const drafts: DraftTrace[] = []
  const onDraft: ToolContext['onDraft'] = send
    ? async (card) => {
        const event: DraftTrace = { module: 'goals', draft_id: card.id, delivery: 'failed' }
        drafts.push(event)
        await send(card)
        event.delivery = 'queued'
      }
    : undefined
  return { onDraft, drafts }
}

export function agentTrace(
  result: AgentResult,
  drafts: DraftTrace[],
  followup?: Record<string, unknown>
) {
  // 追問改寫可能重述私密內容，僅保留偵測器資訊與計數。
  const { rewritten_query: _query, ...metrics } = followup ?? {}
  return {
    strategy: 'agent',
    routing: result.routing,
    skill_context: result.skillContext && {
      estimated_tokens: result.skillContext.estimated_tokens,
      entries: result.skillContext.entries.map(({ index, mode, reason, omission }) => ({
        index,
        mode,
        reason,
        omission,
      })),
    },
    followup: followup ? metrics : null,
    turn_count: result.turnCount,
    tool_call_count: result.toolCallCount,
    per_model_stats: result.perModelStats,
    turn_traces: result.turnTraces,
    guard: result.guard ?? null,
    cost_usd: result.costUSD,
    cost_twd: result.costTWD,
    drafts,
  }
}

// 只在資料庫內比對可編輯欄位，查詢結果不包含提案、快照或原值。
// 固定清單同時定義欄位順序與可編輯總數，不接受模型或用戶提供的欄位名稱。
const createFields = ['goal_type', 'title', 'target', 'notes', 'target_date'] as const
const progressFields = ['current_value'] as const

function editFlagsSql(fields: readonly string[]) {
  const checks = fields.flatMap((field) => {
    const optional = field === 'notes' || field === 'target_date'
    return ['payload', 'snapshot'].map((source) => {
      const path = source === 'payload' ? '$.' : '$.after.'
      const type = `json_type(${source}, '${path}${field}')`
      return optional ? `COALESCE(${type},'null') IN ('text','null')` : `${type}='text'`
    })
  })
  const changes = fields.map(
    (field) =>
      `json_extract(payload, '$.${field}') IS NOT json_extract(snapshot, '$.after.${field}')`
  )
  return `CASE WHEN ${checks.join(' AND ')} THEN json_array(${changes.join(',')}) END`
}

interface DraftHistoryRow {
  draft_id: string
  action: 'create' | 'progress' | 'achieve'
  status: string
  created_at: string
  confirmed_at: string | null
  discarded_at: string | null
  undone_at: string | null
  expires_at: string
  edit_flags: string | null
}

// 管理員查詢單筆日誌時才讀取模組的操作狀態。清理後不再保留草稿快照。
export async function goalDraftHistory(db: D1Database, owner: unknown, events: unknown) {
  if (typeof owner !== 'string' || !owner || !Array.isArray(events)) return []
  const ids = [
    ...new Set(
      events.flatMap((event) =>
        event?.module === 'goals' &&
        typeof event.draft_id === 'string' &&
        /^[a-f0-9]{32}$/.test(event.draft_id)
          ? [event.draft_id as string]
          : []
      )
    ),
  ]
  if (!ids.length) return []
  const { results } = await db
    .prepare(
      `SELECT id AS draft_id, action, status, created_at, confirmed_at, discarded_at, undone_at, expires_at,
       CASE WHEN status='confirmed' AND json_valid(payload) AND json_valid(snapshot) THEN
         CASE WHEN json_extract(payload,'$.action')=action AND json_extract(snapshot,'$.action')=action THEN
           CASE action
             WHEN 'create' THEN ${editFlagsSql(createFields)}
             WHEN 'progress' THEN ${editFlagsSql(progressFields)}
           END
         END
       END AS edit_flags
     FROM goal_drafts WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))`
    )
    .bind(owner, JSON.stringify(ids))
    .all<DraftHistoryRow>()
  return results.map(({ edit_flags, ...row }) => {
    const fields = row.action === 'create' ? createFields : progressFields
    const flags: number[] | null = edit_flags ? JSON.parse(edit_flags) : null
    return {
      ...row,
      edit_summary: flags
        ? {
            changed_fields: fields.filter((_, index) => flags[index] === 1),
            editable_count: fields.length,
          }
        : null,
    }
  })
}

export function summarizeGuard(
  decision: { allow: boolean; reason?: string; replacement?: string },
  originalLength: number
) {
  if (decision.allow && decision.replacement === undefined) return undefined
  // hook 例外訊息可能含原文，僅保留已知固定分類。
  const code = decision.reason?.split(': ').pop()
  const reason =
    code && ['too_short', 'tool_call_leak', 'thinking_leak', 'repetition'].includes(code)
      ? code
      : decision.allow
        ? 'replaced'
        : 'denied'
  return { reason, original_answer_length: originalLength }
}
