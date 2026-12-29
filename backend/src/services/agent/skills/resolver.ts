import type { SkillContextTrace } from '../types'
import { readSkillBody, SKILL_BODY_BUDGET, SKILL_SECTION_BUDGET, skillPromptCost } from './loader'
import { canGrantTool } from './tool-limits'
import type { ResolvedSkill } from './types'

// 「完攀」也會命中個人紀錄；明確表達目標時仍需載入目標工具。
function wantsGoal(query: string): boolean {
  return /目標|(?:我想|希望|打算|想要|計畫).{0,32}(?:完攀|達到|挑戰)|\b(?:my goals?|set a goal)\b/i.test(
    query
  )
}

// 表達或變更目標時才跳過子 agent 直達；「推薦適合我目標難度的路線」這類推薦問句仍走推薦子 agent
function wantsGoalChange(query: string): boolean {
  return wantsGoal(query) && !/推薦|建議|適合|\b(?:recommend|suggest)/i.test(query)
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
    const query = `SELECT
        s.id AS skillId,
        s.slug,
        s.display_name AS displayName,
        s.source,
        s.scope,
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
        AND (s.scope <> 'personal' OR (sb.subject_type = 'user' AND sb.subject_id = s.owner_id))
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
      (s) => isAuthenticated || !s.description.includes('需登入')
    )
    // 以已啟用的技能權限取交集，不因同名技能額外授權個人資料或寫入工具。
    const defaults = available.flatMap((skill) => {
      const allowed = DEFAULT_TOOLS.get(skill.slug)
      if (!allowed || skill.source !== 'builtin') return []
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
    if (skill.source !== 'builtin' || (skill.slug !== 'recommend' && skill.slug !== 'coaching'))
      return null
    const tool = skill.slug + '_agent'
    return skill.allowedTools.includes(tool) && registeredTools.includes(tool) ? skill : null
  }

  getAllSkills(): ResolvedSkill[] {
    return this.skills
  }

  async prepareSkillContext(storage: R2Bucket, skills: ResolvedSkill[]) {
    // 個人技能和內建技能可能同名，按路由順序逐一配對。
    const loaded = []
    for (const skill of skills) loaded.push(await readSkillBody(storage, skill.slug, skill.body))
    let prompt = ''
    const separator = loaded.some((item) => 'body' in item) ? '\n\n' : '\n'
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
