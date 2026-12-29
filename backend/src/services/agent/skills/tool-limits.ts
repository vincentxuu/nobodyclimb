import { z } from 'zod'

export const MAX_AGENT_TOOLS = 8
// 舊版 manage_skill 直接寫入 D1 和 R2。技能模組支援草稿確認前，不允許重新授權。
export const canGrantTool = (name: string) => name.trim() !== 'manage_skill'
export const skillToolsSchema = z
  .array(
    z.string().trim().min(1).refine(canGrantTool, '技能變更需由本人確認，暫不支援 manage_skill')
  )
  .max(MAX_AGENT_TOOLS)
