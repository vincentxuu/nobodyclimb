/**
 * 目標變更草稿相關 Zod Schemas
 */
import type { GoalPreview } from '@nobodyclimb/types'
import { z } from 'zod'

const nonBlankString = z.string().trim().min(1, '不能為空白')

const goalTypeSchema = z.enum(['grade', 'route', 'volume', 'custom'])

const targetDateSchema = z.string().date('必須是有效的 YYYY-MM-DD 日期')

// GET /goals 只接受目前帳號的正式目標。白名單以外的欄位不進入清單快取。
export function userGoalListSchema(owner: string) {
  return z.array(
    z.object({
      id: nonBlankString,
      user_id: z.literal(owner),
      goal_type: goalTypeSchema,
      title: nonBlankString,
      target: nonBlankString,
      current_value: z.string().nullable().default(null),
      status: z.enum(['active', 'achieved']),
      notes: z.string().nullable().default(null),
      target_date: z.string().nullable().default(null),
      achieved_at: z.string().nullable().default(null),
      created_at: nonBlankString,
      updated_at: nonBlankString,
    })
  )
}

// 手動與助理新增目標共用相同的可寫欄位。目標類別與日期會回到正式清單。
export const createGoalInputSchema = z.object({
  goal_type: goalTypeSchema,
  title: nonBlankString,
  target: nonBlankString,
  notes: nonBlankString.optional(),
  target_date: targetDateSchema.optional(),
})

export const goalDraftSchema = z.discriminatedUnion('action', [
  createGoalInputSchema.extend({ action: z.literal('create') }).strict(),
  z
    .object({
      action: z.literal('progress'),
      goal_id: nonBlankString,
      current_value: nonBlankString,
    })
    .strict(),
  z
    .object({
      action: z.literal('achieve'),
      goal_id: nonBlankString,
    })
    .strict(),
])

export type GoalDraft = z.infer<typeof goalDraftSchema>

export const goalPreviewSchema: z.ZodType<GoalPreview> = z
  .object({
    kind: z.enum(['progress', 'achieve']),
    target_id: nonBlankString,
    base_version: z.string().regex(/^[a-f0-9]{64}$/),
    rows: z.tuple([
      z
        .object({
          key: z.enum(['current_value', 'status']),
          from: z.string().nullable(),
          to: nonBlankString,
          reason: z.enum(['progress', 'achieve']),
          default: z.literal('keep'),
        })
        .strict(),
    ]),
    constraints_note: z.literal('active_unchanged'),
  })
  .strict()

// 票證只在使用者端與 API 間傳遞，不加入模型上下文。
export const goalDraftCardSchema = z
  .object({
    id: nonBlankString,
    // PRD §5.5：卡片標明所屬模組與操作識別碼，前端依 module 對應允許的 API，不執行模型指定的 URL
    module: z.literal('goals'),
    operation_id: nonBlankString,
    payload: goalDraftSchema,
    approval_token: nonBlankString,
    expires_at: z.string().datetime(),
    goal_title: nonBlankString.optional(),
    preview: goalPreviewSchema.optional(),
  })
  .strict()
  .superRefine(({ payload, preview }, ctx) => {
    if (!preview) return
    const [row] = preview.rows
    if (
      payload.action === 'create' ||
      preview.kind !== payload.action ||
      preview.target_id !== payload.goal_id ||
      row.reason !== payload.action ||
      (payload.action === 'progress'
        ? row.key !== 'current_value' || row.to !== payload.current_value
        : row.key !== 'status' || row.from !== 'active' || row.to !== 'achieved')
    ) {
      ctx.addIssue({ code: 'custom', path: ['preview'], message: '預覽與目標變更不符' })
    }
  })

export type GoalDraftCard = z.infer<typeof goalDraftCardSchema>
export const goalPreviewCardSchema = goalDraftCardSchema.refine(
  (card): card is GoalDraftCard & { preview: GoalPreview } => !!card.preview,
  { message: '缺少目標變更預覽' }
)
export type GoalPreviewCard = GoalDraftCard & { preview: GoalPreview }
export const confirmGoalDraftSchema = z
  .object({ approval_token: nonBlankString, payload: goalDraftSchema })
  .strict()
export const discardGoalDraftSchema = z.object({ approval_token: nonBlankString }).strict()
export const undoGoalDraftSchema = z.object({ undo_token: nonBlankString }).strict()
export type GoalDraftConfirmation = { goal_id: string; undo_token: string }

// 清單不提供可執行票證或完整提案。使用者主動續編時才換發票證。
export const pendingGoalDraftSchema = z
  .object({
    id: nonBlankString,
    action: z.enum(['create', 'progress', 'achieve']),
    goal_title: nonBlankString,
    expires_at: z.string().datetime(),
    recovery_id: z.string().regex(/^[a-f0-9]{32}$/),
  })
  .strict()
export type PendingGoalDraft = z.infer<typeof pendingGoalDraftSchema>
export const resumeGoalDraftSchema = z
  .object({
    expected_user_id: nonBlankString,
    recovery_id: pendingGoalDraftSchema.shape.recovery_id,
  })
  .strict()

// 只提示原難度的完整標記，保留使用者可能刻意記下的起點或過去紀錄。
export function reviewGoalGradeEdit(
  original: GoalDraft,
  edited: { goal_type: string; target: string; title: string; notes?: string }
) {
  if (
    original.action !== 'create' ||
    original.goal_type !== 'grade' ||
    edited.goal_type !== 'grade'
  )
    return null
  const previous = original.target.trim()
  const next = edited.target.trim()
  if (!previous || !next || previous.toLowerCase() === next.toLowerCase()) return null

  const escaped = previous.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const mention = new RegExp(`(?:^|[^a-z0-9.])${escaped}(?![a-z0-9+-]|\\.\\d)`, 'i')
  return { title: mention.test(edited.title), notes: mention.test(edited.notes ?? '') }
}
