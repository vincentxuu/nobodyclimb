import type { SkillContextTrace } from '../types'
import { readSkillBody, SKILL_BODY_BUDGET, SKILL_SECTION_BUDGET, skillPromptCost } from './loader'
import { canGrantTool } from './tool-limits'
import type { ResolvedSkill } from './types'

// 變更進度不一定包含「目標」。只在有具體操作時覆蓋教練／推薦直達。
function updatesProgress(query: string) {
  return /(?:更新|調整|调整|修改|設定|设置).{0,20}(?:進度|进度)|(?:進度|进度).{0,8}(?:改成|改為|改为|更新|調整|调整)|\b(?:update|change|set) (?:my )?(?:training )?progress\b/iu.test(
    query
  )
}

// 「完攀」也會命中個人紀錄；明確表達目標時仍需載入目標工具。
function wantsGoal(query: string): boolean {
  return (
    updatesProgress(query) ||
    /目[標标]|목표|(?:我想|希望|打算|想要|計畫|计划).{0,32}(?:完攀|達到|达到|挑戰|挑战)|\b(?:my goals?|(?:set|create|update|change|add|mark) (?:a |my |the )?(?:climbing |training )?goals?)\b/iu.test(
      query
    )
  )
}

// 混合意圖交給有目標工具的主助理，保留「推薦適合我目標難度的路線」的直達路徑。
function wantsGoalChange(query: string): boolean {
  if (updatesProgress(query)) return true
  if (!wantsGoal(query)) return false
  return (
    /(?:設定|设定|设置|建立|創建|创建|新增|起草|更新|標記|标记|修改).{0,40}目[標标]|目[標标].{0,20}(?:改成|更新|達成|达成|設定|设定|標記|标记)|목표.{0,16}(?:설정|수정|달성)|\b(?:set|create|update|change|add|mark) (?:a |my |the )?(?:climbing |training )?goals?\b/iu.test(
      query
    ) || !/推薦|推荐|建議|建议|適合|适合|おすすめ|추천|\b(?:recommend|suggest)/iu.test(query)
  )
}

export function skillTriggers(description: string) {
  const words = description.match(/當使用者(?:說|問)?([^。]+?)時?觸發/)?.[1]
  return (
    words
      ?.split(/[、，,]/)
      .map((word) => word.trim())
      .filter(Boolean) ?? []
  )
}

function matchesTrigger(description: string, query: string) {
  return skillTriggers(description).some((word) => query.includes(word))
}

const DEFAULT_TOOLS = new Map([
  ['search', ['search_routes', 'search_crags']],
  ['data', ['sql_query', 'crag_info']],
])

function readTools(raw: unknown, personal: boolean): string[] {
  if (typeof raw !== 'string') return []
  try {
    const names: unknown = JSON.parse(raw)
    if (!Array.isArray(names)) return []
    // 個人技能不能自行授權使用站方 MCP 憑證。
    return names.filter(
      (name) => typeof name === 'string' && canGrantTool(name) && !(personal && name.includes('__'))
    )
  } catch {
    return []
  }
}

export class SkillResolver {
  private skills: ResolvedSkill[] = []

  async load(db: D1Database, userId?: string | null): Promise<void> {
    // 舊個人技能的 owner_id 不隨管理員調整 scope 消失，仍須僅對本人開放。
    const query = `SELECT
        s.id AS skillId,
        s.slug,
        s.display_name AS displayName,
        s.source,
        CASE WHEN s.owner_id IS NOT NULL THEN 'personal' ELSE s.scope END AS scope,
        sv.id AS versionId,
        sv.version_number AS versionNumber,
        sv.name,
        sv.description,
        sv.body,
        sv.allowed_tools AS allowedToolsJson,
        sv.content_hash AS contentHash,
        sv.token_count AS tokenCount
      FROM skill_binding sb
      JOIN skill s ON sb.skill_id = s.id AND sb.tenant_id = s.tenant_id
      JOIN skill_version sv ON sv.skill_id = s.id AND sv.id = COALESCE(sb.pinned_version_id, s.latest_version_id)
      WHERE sb.tenant_id = 'default' AND sb.enabled = 1 AND sv.status = 'published'
        AND ((s.scope <> 'personal' AND s.owner_id IS NULL)
          OR (sb.subject_type = 'user' AND sb.subject_id = s.owner_id))
        AND (
          (sb.subject_type = 'agent' AND sb.subject_id = 'default')
          ${userId ? "OR (sb.subject_type = 'user' AND sb.subject_id = ?)" : ''}
        )
      ORDER BY CASE WHEN s.source = 'builtin' THEN 0 ELSE 1 END, sv.name`

    const stmt = userId ? db.prepare(query).bind(userId) : db.prepare(query)
    const { results } = await stmt.all()

    const seen = new Set<string>()
    this.skills = (results ?? [])
      .map((r) => ({
        scope: r.scope as string,
        skillId: r.skillId as string,
        slug: r.slug as string,
        displayName: r.displayName as string | null,
        versionId: r.versionId as string,
        versionNumber: r.versionNumber as number,
        name: r.name as string,
        description: r.description as string,
        body: r.body as string | null,
        allowedTools: readTools(r.allowedToolsJson, r.scope === 'personal'),
        contentHash: r.contentHash as string,
        tokenCount: r.tokenCount as number | null,
        source: r.source as string,
      }))
      .filter((s) => {
        if (seen.has(s.slug)) return false
        seen.add(s.slug)
        return true
      })
  }

  resolve(query: string, isAuthenticated: boolean): ResolvedSkill[] {
    const available = this.skills.filter(
      (s) => isAuthenticated || (s.scope !== 'personal' && !s.description.includes('需登入'))
    )
    // 以已啟用的技能權限取交集，不因同名技能額外授權個人資料或寫入工具。
    const defaults = available.flatMap((skill) => {
      const allowed = DEFAULT_TOOLS.get(skill.slug)
      if (!allowed || skill.source !== 'builtin' || skill.scope === 'personal') return []
      return [
        { ...skill, allowedTools: skill.allowedTools.filter((tool) => allowed.includes(tool)) },
      ]
    })
    const matched = available.filter((skill) => {
      if (DEFAULT_TOOLS.has(skill.slug)) return false
      if (skill.slug === 'goals' && wantsGoal(query)) return true
      return matchesTrigger(skill.description, query)
    })
    // 情境工具優先，剩餘名額才補預設搜尋。舊版目標別名由 registry 展開後計數。
    return [...matched, ...defaults]
  }

  isDefaultSkill(slug: string) {
    return DEFAULT_TOOLS.has(slug)
  }

  getRequiredTools(skills: ResolvedSkill[]): string[] {
    return [...new Set(skills.flatMap((s) => s.allowedTools))]
  }

  findDirectRoute(
    query: string,
    isAuthenticated: boolean,
    registeredTools: readonly string[]
  ): ResolvedSkill | null {
    if (!isAuthenticated || wantsGoalChange(query)) return null
    // 直達和一般流程使用同一輪註冊結果，不能略過工具停用、數量上限或借用其他技能的授權。
    const matched = this.skills.filter(
      (skill) =>
        skill.allowedTools.some((name) => name.endsWith('_agent')) &&
        matchesTrigger(skill.description, query)
    )
    if (matched.length !== 1) return null
    const skill = matched[0]
    if (
      skill.scope === 'personal' ||
      skill.source !== 'builtin' ||
      (skill.slug !== 'recommend' && skill.slug !== 'coaching')
    )
      return null
    const tool = skill.slug + '_agent'
    return skill.allowedTools.includes(tool) && registeredTools.includes(tool) ? skill : null
  }

  getAllSkills(): ResolvedSkill[] {
    return this.skills
  }

  async prepareSkillContext(storage: R2Bucket, skills: ResolvedSkill[]) {
    // 個人技能僅用於本人觸發及已允許的工具。不得載入共用 R2 或把文字當成系統指令。
    const loaded = []
    for (const skill of skills) {
      loaded.push(
        skill.scope === 'personal' ? null : await readSkillBody(storage, skill.slug, skill.body)
      )
    }
    let prompt = ''
    const separator = loaded.some((item) => item && 'body' in item) ? '\n\n' : '\n'
    const trace: SkillContextTrace = { entries: [], estimated_tokens: 0 }
    const append = (candidate: string) => {
      const next = prompt ? prompt + separator + candidate : candidate
      const cost = skillPromptCost(next)
      if (cost > SKILL_SECTION_BUDGET) return false
      prompt = next
      trace.estimated_tokens = cost
      return true
    }
    for (const [index, result] of loaded.entries()) {
      if (result === null) {
        trace.entries.push({ index, mode: 'omitted' })
        continue
      }
      const skill = skills[index]
      const name = skill.displayName ?? skill.name
      if ('body' in result && append(`## ${name}\n\n${result.body}`)) {
        trace.entries.push({ index, mode: 'body' })
        continue
      }
      const reason = 'reason' in result ? result.reason : 'section_limit'
      const summary = `- **${name}**：${skill.description}`
      if (skillPromptCost(summary) > SKILL_BODY_BUDGET) {
        trace.entries.push({ index, mode: 'omitted', reason, omission: 'summary_limit' })
      } else if (append(summary)) {
        trace.entries.push({ index, mode: 'summary', reason })
      } else {
        trace.entries.push({ index, mode: 'omitted', reason, omission: 'section_limit' })
      }
    }
    return { prompt, trace }
  }
}

export async function recordSkillInvocation(
  db: D1Database,
  versionId: string,
  sessionId: string | null,
  outcome: 'used' | 'loaded_unused' | 'error'
): Promise<void> {
  try {
    await db
      .prepare(
        'INSERT INTO skill_invocation (id, version_id, session_id, outcome) VALUES (?, ?, ?, ?)'
      )
      .bind(crypto.randomUUID().replace(/-/g, ''), versionId, sessionId, outcome)
      .run()
  } catch {
    /* non-blocking */
  }
}
