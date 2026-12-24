import { goalDraftSchema, z } from '@nobodyclimb/schemas'
import { createGoalDraft } from '../../domain/goal-drafts'
import { GoalService } from '../../domain/goals'
import type { Tool, ToolContext, ToolResult } from '../types'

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
    if (parsed.data.action === 'progress') return service.checkGoalProgress(ctx.userId)
    const goals = await service.getActiveGoals(ctx.userId)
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
      target: { type: 'string', description: '目標值（create 時必填），如 5.12a、飛簷、10' },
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
    try {
      // 同一次送出的第 N 張草稿使用固定 operation_id，重送時取代原草稿而不是多一張
      const ops = ctx.draftOperations
      const operationId = ops ? `${ops.prefix}:${ops.next++}` : undefined
      const card = await createGoalDraft(ctx.env.DB, ctx.userId, parsed.data, operationId)
      // 票證僅交由串流事件傳送，不可放進工具結果或追蹤資料。
      await ctx.onDraft(card)
      return { drafted: true }
    } catch {
      return { error: '無法提供草稿，請重新確認目標與連線狀態。' }
    }
  },
  formatResult(raw) {
    const data = raw as { error?: string; drafted?: boolean }
    return {
      content:
        data.error ??
        (data.drafted
          ? '已送出目標草稿，等待使用者在卡片上確認，目標尚未變更。'
          : '無法提供草稿。'),
    }
  },
}
