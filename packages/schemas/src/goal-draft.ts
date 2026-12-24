/**
 * 目標變更草稿相關 Zod Schemas
 */
import { z } from 'zod'

const nonBlankString = z.string().trim().min(1, '不能為空白')

const targetDateSchema = z.string().date('必須是有效的 YYYY-MM-DD 日期')

export const goalDraftSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('create'),
      goal_type: z.enum(['grade', 'route', 'volume', 'custom']),
      title: nonBlankString,
      target: nonBlankString,
      notes: nonBlankString.optional(),
      target_date: targetDateSchema.optional(),
    })
    .strict(),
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
  })
  .strict()

export type GoalDraftCard = z.infer<typeof goalDraftCardSchema>
export const confirmGoalDraftSchema = z
  .object({ approval_token: nonBlankString, payload: goalDraftSchema })
  .strict()
export const discardGoalDraftSchema = z.object({ approval_token: nonBlankString }).strict()
export const undoGoalDraftSchema = z.object({ undo_token: nonBlankString }).strict()
export type GoalDraftConfirmation = { goal_id: string; undo_token: string }
