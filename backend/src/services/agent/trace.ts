import { z } from 'zod'
import type { AgentResult, ToolContext } from './types'

export interface RoutingTrace {
  path: 'greeting' | 'system' | 'privacy' | 'general_knowledge' | 'direct' | 'loop'
  answerSource?: 'equipment-guide'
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

async function liveGoalDraftHistory(
  db: D1Database,
  owner: string,
  ids: string[],
  queryId?: string
) {
  // 寫入結果時只查一張草稿，直接按主鍵查找，避免讀取該使用者的全部草稿。
  const single = ids.length === 1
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
     FROM goal_drafts WHERE user_id = ? AND ${single ? 'id = ?' : 'id IN (SELECT value FROM json_each(?))'}
       ${queryId ? 'AND (query_log_id IS NULL OR query_log_id = ?)' : ''}`
    )
    .bind(owner, single ? ids[0] : JSON.stringify(ids), ...(queryId ? [queryId] : []))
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

const draftIdPattern = /^[a-f0-9]{32}$/
const timestamp = z.string().datetime({ precision: 3 })
// 寫入、讀回都只投影固定欄位。復原已清掉快照，不能沿用確認時的修改摘要。
const outcome = z
  .object({
    action: z.enum(['create', 'progress', 'achieve']),
    status: z.enum(['confirmed', 'discarded', 'undone']),
    created_at: timestamp,
    expires_at: timestamp,
    confirmed_at: timestamp.nullable(),
    discarded_at: timestamp.nullable(),
    undone_at: timestamp.nullable(),
    edit_summary: z
      .object({
        changed_fields: z.array(z.enum([...createFields, ...progressFields])),
        editable_count: z.number().int(),
      })
      .nullable(),
  })
  .refine((row) => {
    if (
      (row.confirmed_at !== null) !== (row.status !== 'discarded') ||
      (row.discarded_at !== null) !== (row.status === 'discarded') ||
      (row.undone_at !== null) !== (row.status === 'undone')
    )
      return false
    if (!row.edit_summary) return true
    if (row.status !== 'confirmed' || row.action === 'achieve') return false
    const fields: readonly string[] = row.action === 'create' ? createFields : progressFields
    const { changed_fields, editable_count } = row.edit_summary
    return (
      editable_count === fields.length &&
      new Set(changed_fields).size === changed_fields.length &&
      changed_fields.every((field) => fields.includes(field))
    )
  })

// 每張卡僅更新原日誌中自己的欄位。寫入時重驗綁定與狀態，較晚抵達的確認不能蓋過復原。
export async function retainGoalDraftOutcome(
  db: D1Database,
  owner: string,
  draftId: string,
  queryId: string | null
) {
  if (!queryId || !draftIdPattern.test(draftId)) return
  try {
    const [row] = await liveGoalDraftHistory(db, owner, [draftId], queryId)
    const result = outcome.safeParse(row)
    if (!result.success) return
    await db
      .prepare(`UPDATE ai_query_logs
        SET pipeline_trace = json_set(pipeline_trace, ?, json(?))
        WHERE id=? AND user_id=? AND json_valid(pipeline_trace)
          AND json_extract(pipeline_trace,'$.strategy')='agent'
          AND EXISTS (SELECT 1 FROM json_each(pipeline_trace,'$.drafts') AS d
            WHERE d.type='object' AND json_extract(d.value,'$.module')='goals'
              AND json_extract(d.value,'$.delivery')='queued' AND json_extract(d.value,'$.draft_id')=?)
          AND EXISTS (SELECT 1 FROM goal_drafts
            WHERE id=? AND user_id=? AND query_log_id=? AND status=?)`)
      .bind(
        `$.draft_history.${draftId}`,
        JSON.stringify(result.data),
        queryId,
        owner,
        draftId,
        draftId,
        owner,
        queryId,
        result.data.status
      )
      .run()
  } catch {
    // 正式操作已成功，不重送也不輸出可能含有私密資料的例外。
    console.warn('[goals] draft history unavailable')
  }
}

// 以原查詢的卡片順序合併，優先使用仍在模組內的即時狀態。
export async function goalDraftHistory(
  db: D1Database,
  owner: unknown,
  events: unknown,
  queryId?: string,
  retained?: unknown
) {
  if (typeof owner !== 'string' || !owner || !Array.isArray(events)) return []
  const ids = new Set<string>()
  const queued = new Set<string>()
  for (const event of events) {
    if (
      event?.module !== 'goals' ||
      typeof event.draft_id !== 'string' ||
      !draftIdPattern.test(event.draft_id)
    )
      continue
    ids.add(event.draft_id)
    if (event.delivery === 'queued') queued.add(event.draft_id)
  }
  if (!ids.size) return []
  const rows = await liveGoalDraftHistory(db, owner, [...ids], queryId)
  const live = new Map(rows.map((row) => [row.draft_id, row]))
  const history = []
  for (const draft_id of ids) {
    const current = live.get(draft_id)
    if (current) history.push(current)
    else if (queued.has(draft_id) && retained && typeof retained === 'object') {
      const saved = outcome.safeParse((retained as Record<string, unknown>)[draft_id])
      if (saved.success) history.push({ draft_id, ...saved.data })
    }
  }
  return history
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
