import { type GoalDraft, goalDraftSchema, z } from '@nobodyclimb/schemas'
import { allowGoalContext } from '../../../utils/ai-privacy'
import { createGoalDraft, GoalDraftError } from '../../domain/goal-drafts'
import { GoalService } from '../../domain/goals'
import type { GoalBatchItem, Tool, ToolContext, ToolResult } from '../types'

// 「今年挑戰 5.11b」只指定年份。難度中的點號不能當成日期分隔符。
export function hasYearOnlyGoal(query: string): boolean {
  const text = query
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/5\.\d{1,2}[abcd][+-]?/gi, '')
  return (
    /(?:今|明|後|后|這|这|20\d{2})年/.test(text) &&
    !/年底|年末|年初|跨年|除夕|月|日|號|号|天|週|周|星期|禮拜|\d[./-]\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(
      text
    )
  )
}

// 僅整理模型提議的單一級數。保留數量、範圍、比較條件和未識別的分級系統。
function gradeTarget(target: string, requested?: string): string {
  const value = target
    .normalize('NFKC')
    .trim()
    .replace(/^(?:完成|完攀|挑戰|達到|攀登)/, '')
    .replace(/(?:難度(?:的?路線)?|級數|的?路線(?:攀登)?|攀登)$/, '')
    .trim()
  // 只有原句明確要求同一級數、沒有次數限制，才能略去模型自行補的「一次」。
  const grade = value.replace(/^[一1]\s*[次條]\s*/, '')
  if (value !== grade && grade.toLowerCase() !== requested?.toLowerCase()) return target
  if (/^5\.(?:1[0-5][a-d]?|\d)[+-]?$/i.test(grade)) return grade.toLowerCase()
  if (/^v(?:[1-9]?\d|b)[+-]?$/i.test(grade)) return grade.toUpperCase()
  return target
}

const loginError = '用戶未登入，無法管理目標'
const querySchema = z.object({ action: z.enum(['list', 'progress']).default('list') }).strict()

export const listGoalsTool: Tool = {
  name: 'list_goals',
  tags: ['goals', 'personal'],
  alwaysLoad: false,
  concurrencySafe: true,
  maxResultChars: 2000,
  cacheTTL: 0,
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['list', 'progress'],
        description: 'list 查看進行中的目標與 ID，progress 查看進度摘要',
      },
    },
    additionalProperties: false,
  },
  prompt(ctx: ToolContext): string {
    return ctx.userId ? '查詢使用者的攀岩目標、目標 ID 或進度摘要。只讀取，不修改。' : loginError
  },
  async execute(input, ctx) {
    if (!ctx.userId) return { error: loginError }
    const parsed = querySchema.safeParse(input)
    if (!parsed.success) return { error: '只能查詢目標或進度摘要' }
    const service = new GoalService(ctx.env.DB)
    // 產生建議前先過濾，工具結果只帶模型需要的欄位。
    if (parsed.data.action === 'progress') {
      const progress = await service.checkGoalProgress(ctx.userId, allowGoalContext)
      return {
        activeGoals: progress.activeGoals.map(({ id, title, target, progressNote }) => ({
          id,
          title,
          target,
          progressNote,
        })),
        recentlyAchieved: progress.recentlyAchieved.map(({ title }) => ({ title })),
        suggestions: progress.suggestions,
      }
    }
    const goals = (await service.getActiveGoals(ctx.userId))
      .filter(allowGoalContext)
      .map(({ id, title, target, goal_type, current_value }) => ({
        id,
        title,
        target,
        goal_type,
        current_value,
      }))
    return { goals, count: goals.length }
  },

  formatResult(raw: unknown): ToolResult {
    const data = raw as Record<string, unknown>
    if (data.error) return { content: data.error as string }

    if (data.goals) {
      const goals = data.goals as Array<{
        id: string
        title: string
        target: string
        goal_type: string
        current_value: string | null
      }>
      if (goals.length === 0) {
        return { content: '目前沒有進行中的目標。', metadata: { count: 0 } }
      }
      const lines = goals.map(
        (g, i) =>
          `${i + 1}. ${g.title} [goal_id=${g.id}]（${g.goal_type}：${g.target}）${g.current_value ? `— 進度：${g.current_value}` : ''}`
      )
      return {
        content: `進行中的目標（${goals.length} 個）：\n${lines.join('\n')}`,
        metadata: { count: goals.length },
      }
    }

    if (data.activeGoals) {
      const active = data.activeGoals as Array<{
        id: string
        title: string
        target: string
        progressNote?: string
      }>
      const suggestions = data.suggestions as string[]
      const achieved = data.recentlyAchieved as Array<{ title: string }>

      const lines: string[] = []

      if (active.length > 0) {
        lines.push(`進行中的目標（${active.length} 個）：`)
        for (const g of active) {
          lines.push(`- ${g.title} [goal_id=${g.id}]（目標：${g.target}）`)
          if (g.progressNote) lines.push(`  ${g.progressNote}`)
        }
      } else {
        lines.push('目前沒有進行中的目標。')
      }

      if (achieved.length > 0) {
        lines.push(`\n最近達成：${achieved.map((g) => g.title).join('、')}`)
      }

      if (suggestions.length > 0) {
        lines.push(`\n提示：${suggestions.join(' ')}`)
      }

      return {
        content: lines.join('\n'),
        metadata: { activeCount: active.length, suggestionCount: suggestions.length },
      }
    }

    return { content: '無法讀取目標' }
  },
}

// 首次送出按新增項目編號。重送時僅在原批次內配對，避免模型改寫標題或
// 交換順序後把已確認或已放棄的項目當成新操作。包含舊版以標題產生的鍵。
export async function nextDraftOperationId(
  ctx: ToolContext,
  draft: GoalDraft
): Promise<string | undefined> {
  const ops = ctx.draftOperations
  if (!ops || !ctx.userId) return undefined
  // client_request_id 不含冒號。以 [前綴 + ':', 前綴 + ';') 走本人操作索引，
  // 同一輪共用初始快照，包含已處理項目，避免重送時另開操作。
  ops.previousBatch ??= ctx.env.DB.prepare(`SELECT operation_id,action,goal_id,
    json_extract(payload,'$.title') AS title,json_extract(payload,'$.target') AS target,
    json_extract(payload,'$.goal_type') AS goal_type, json_extract(payload,'$.target_date') AS target_date,
    json_extract(payload,'$.notes') AS notes
    FROM goal_drafts WHERE user_id=? AND operation_id>=? AND operation_id<?
    ORDER BY created_at,operation_id`)
    .bind(ctx.userId, ops.prefix + ':', ops.prefix + ';')
    .all<GoalBatchItem>()
    .then((r) => r.results)
  const batch = await ops.previousBatch
  if (draft.action !== 'create') {
    // 同一目標在本輪只能有一次同類變更。模型重試不能用 :1 繞過已處理的 :0。
    const key = `${ops.prefix}:${draft.action}.${draft.goal_id}:0`
    if (
      ops.seen[key] ||
      (batch.length &&
        !batch.some(
          (row) =>
            row.operation_id === key && row.action === draft.action && row.goal_id === draft.goal_id
        ))
    ) {
      throw new GoalDraftError(409, 'BatchMismatch', '無法對應原批次，請重新提出變更')
    }
    ops.seen[key] = 1
    return key
  }
  if (!batch.length) {
    // 本輪完全相同的工具呼叫只能發一張卡。內容僅用於記憶體比對，不放進操作識別碼。
    const key = JSON.stringify(draft)
    if (ops.seen[key]) throw new GoalDraftError(409, 'BatchMismatch', '本輪已提出相同目標')
    ops.seen[key] = 1
    const n = ops.seen.create ?? 0
    ops.seen.create = n + 1
    return `${ops.prefix}:create:${n}`
  }
  const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase()
  const previous = batch
    .filter((row) => row.action === 'create')
    .map((row) => {
      // 安全攔截會清空提案。不能略過該筆，否則重送可能誤配同批其他新增卡。
      if (
        typeof row.title !== 'string' ||
        typeof row.target !== 'string' ||
        typeof row.goal_type !== 'string'
      ) {
        throw new GoalDraftError(409, 'BatchMismatch', '無法對應原批次，請重新提出變更')
      }
      // 舊草稿可能把「完成」等描述一併存入，重送配對也需使用相同的級數。
      const value = row.goal_type === 'grade' ? gradeTarget(row.target, ctx.goalGrade) : row.target
      return { ...row, title: normalize(row.title), target: normalize(value) }
    })
  // 先從完整原批次辨認，再檢查本輪是否已配對。先排除用過的項目會讓
  // 同一項目的重複呼叫落到另一張同值卡，甚至把已放棄的內容移過去。
  const target = normalize(draft.target)
  const title = normalize(draft.title)
  const byTarget = previous.filter((row) => row.target === target)
  const byTitle = previous.filter((row) => row.title === title)
  let candidates = previous
  if (byTarget.length && byTitle.length) {
    candidates = byTarget.filter((row) => row.title === title)
  } else if (byTarget.length || byTitle.length) {
    candidates = byTarget.length ? byTarget : byTitle
  } else if (previous.length !== 1) {
    candidates = []
  }
  // 同值卡片即使只剩一張標題相符，仍須排除日期、備註或類型指向另一張的情形。
  if (byTarget.length > 1 || candidates.length > 1) {
    candidates = candidates.filter(
      (row) =>
        row.goal_type === draft.goal_type &&
        row.target_date === (draft.target_date ?? null) &&
        row.notes === (draft.notes ?? null)
    )
  }
  const match = candidates.length === 1 ? candidates[0] : undefined
  if (!match || ops.seen[match.operation_id])
    throw new GoalDraftError(409, 'BatchMismatch', '無法對應原批次，請重新提出變更')
  ops.seen[match.operation_id] = 1
  return match.operation_id
}

export const draftGoalChangeTool: Tool = {
  name: 'draft_goal_change',
  tags: ['goals', 'personal'],
  alwaysLoad: false,
  concurrencySafe: false,
  maxResultChars: 2000,
  cacheTTL: 0,
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['create', 'progress', 'achieve'],
        description: 'create 新增目標、progress 更新進度、achieve 標記達成',
      },
      goal_type: {
        type: 'string',
        enum: ['grade', 'route', 'volume', 'custom'],
        description:
          '目標類型（create 時必填）：grade=挑戰難度、route=完攀特定路線、volume=攀登量、custom=自訂',
      },
      title: { type: 'string', description: '目標標題（create 時必填）' },
      target: {
        type: 'string',
        description: '目標值（create 時必填），單一難度只填級數，如 5.12a；路線填名稱，數量填數字',
      },
      goal_id: { type: 'string', description: '目標 ID（progress、achieve 時必填）' },
      target_date: { type: 'string', description: '目標日期（可選），僅明確日期 YYYY-MM-DD' },
      current_value: { type: 'string', description: '新進度字串（progress 時必填）' },
      notes: { type: 'string', description: '備註（可選）' },
    },
    required: ['action'],
    additionalProperties: false,
  },
  prompt(ctx) {
    if (!ctx.userId) return loginError
    return '僅在使用者要求變更攀岩目標時產生草稿。更新或標記達成前用 list_goals 取得目標 ID，無法確定是哪一項時先詢問。不得臆測日期。草稿需本人在卡片確認，請勿宣稱已修改。'
  },
  async execute(input, ctx) {
    if (!ctx.userId) return { error: loginError }
    if (!ctx.onDraft) return { error: '此對話不支援草稿確認，請改用支援草稿卡片的聊天介面。' }
    const parsed = goalDraftSchema.safeParse(input)
    if (!parsed.success) return { error: '目標變更資料不完整或格式錯誤，請確認後再試。' }
    if (parsed.data.action === 'create' && parsed.data.goal_type === 'grade') {
      parsed.data.target = gradeTarget(parsed.data.target, ctx.goalGrade)
    }
    const omittedDate =
      !!ctx.goalYearOnly && parsed.data.action === 'create' && !!parsed.data.target_date
    if (omittedDate && parsed.data.action === 'create') delete parsed.data.target_date
    try {
      // 同一次送出的同一個變更使用固定 operation_id，重送時取代原草稿而不是多一張
      const operationId = await nextDraftOperationId(ctx, parsed.data)
      const card = await createGoalDraft(ctx.env.DB, ctx.userId, parsed.data, operationId)
      // 票證僅交由串流事件傳送，不可放進工具結果或追蹤資料。
      await ctx.onDraft(card)
      return omittedDate ? { drafted: true, omittedDate: true } : { drafted: true }
    } catch (error) {
      // 依原因回覆模型（不含票證），避免把「已確認過」說成「失敗」
      if (error instanceof GoalDraftError && error.error === 'InvalidRequestTime') {
        return { error: '請使用者確認裝置時間後重新送出，不要自動重試。' }
      }
      if (error instanceof GoalDraftError && error.error === 'BatchMismatch') {
        return { error: '無法對應原批次，請使用者核對待確認清單後另行提出變更，不要自動重試。' }
      }
      if (error instanceof GoalDraftError && error.status === 410) {
        return { error: '草稿已過期。請使用者重新提出變更，不要自動重試。' }
      }
      if (error instanceof GoalDraftError && error.error === 'GoalChanged') {
        return { error: '目標已變更。請使用者重新檢視最新進度後再提出變更，不要自動重試。' }
      }
      if (error instanceof GoalDraftError && error.status === 409) {
        return {
          error:
            '這項目標變更在這次對話中已經處理過（已確認或已放棄），不會再產生草稿。請告訴使用者到目標頁查看目前狀態，不要說變更失敗。',
        }
      }
      if (error instanceof GoalDraftError && error.status === 400) {
        // 日期等可修正的輸入錯誤：把原因交給模型修正後重試（訊息不含票證）
        return { error: `草稿內容不正確：${error.message}。請修正後再呼叫一次。` }
      }
      if (error instanceof GoalDraftError && error.status === 404) {
        return {
          error:
            '找不到本人進行中的這個目標，請先用 list_goals 確認目標 ID，或詢問使用者是哪一個目標。',
        }
      }
      return { failed: true, error: '無法提供草稿，請重新確認目標與連線狀態。' }
    }
  },
  formatResult(raw) {
    const data = raw as {
      error?: string
      drafted?: boolean
      omittedDate?: boolean
      failed?: boolean
    }
    return {
      metadata: data.failed ? { failed: true } : { rejected: !data.drafted },
      content:
        data.error ??
        (data.drafted
          ? (data.omittedDate ? '只指定年份，草稿未設定日期，請勿提及推定日期。' : '') +
            '已送出目標草稿，等待使用者在卡片上確認，目標尚未變更。'
          : '無法提供草稿。'),
    }
  },
}
