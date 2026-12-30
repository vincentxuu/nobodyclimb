import { Hono } from 'hono'
import { validator } from 'hono-openapi'
import { z } from 'zod'
import { adminMiddleware, authMiddleware } from '../middleware/auth'
import {
  computeContentHash,
  estimateTokenCount,
  managedSkillKey,
  parseSkillMd,
  saveSkillContent,
} from '../services/agent/skills/loader'
import { SkillResolver, skillTriggers } from '../services/agent/skills/resolver'
import { skillToolsSchema } from '../services/agent/skills/tool-limits'
import { Env } from '../types'

export const adminAiSkillsRoutes = new Hono<{ Bindings: Env }>()

adminAiSkillsRoutes.use('*', authMiddleware, adminMiddleware)

// 使用者技能可能和受管技能同名，也可能曾被改過 scope。管理端不讀寫這些資料或共用檔案。
const managedScope = z.enum(['team', 'org', 'public'])
const managedSkill = "owner_id IS NULL AND scope <> 'personal'"

async function hasPersonalConflict(db: D1Database, slug: string, seedId?: string) {
  return db
    .prepare(
      `SELECT 1 FROM skill WHERE (scope = 'personal' OR owner_id IS NOT NULL)
       AND ((tenant_id = 'default' AND scope = 'org' AND slug = ?) OR id = ?)`
    )
    .bind(slug, seedId ?? null)
    .first()
}

// GET /skills — list all skills with latest version info
adminAiSkillsRoutes.get('/skills', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT
      s.id, s.tenant_id, s.slug, s.display_name, s.scope, s.source, s.created_at,
      sv.id AS version_id, sv.version_number, sv.name, sv.description,
      sv.allowed_tools, sv.status, sv.token_count, sv.published_at,
      sb.enabled AS binding_enabled, sb.pinned_version_id
    FROM skill s
    LEFT JOIN skill_version sv ON sv.id = s.latest_version_id AND sv.skill_id = s.id
    LEFT JOIN skill_binding sb ON sb.skill_id = s.id AND sb.subject_type = 'agent' AND sb.subject_id = 'default'
    WHERE ${managedSkill}
    ORDER BY s.slug`
  ).all()
  return c.json({ success: true, data: results })
})

// POST /skills — create skill + first version
const createSkillSchema = z.object({
  slug: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/),
  display_name: z.string().max(255).optional(),
  scope: managedScope.optional().default('org'),
  description: z.string().min(1).max(1024),
  allowed_tools: skillToolsSchema.optional().default([]),
  body: z.string().optional(),
  skill_md: z.string().optional(),
})

adminAiSkillsRoutes.post('/skills', validator('json', createSkillSchema), async (c) => {
  const body = c.req.valid('json')
  const skillId = `sk_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
  const versionId = `skv_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
  const bindingId = `sb_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`

  const skillBody = body.body ?? ''
  const contentHash = computeContentHash(body.description + skillBody)
  const tokenCount = estimateTokenCount(body.description + skillBody)

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO skill (id, tenant_id, slug, display_name, scope, source, latest_version_id)
       VALUES (?, 'default', ?, ?, ?, 'custom', ?)`
    ).bind(skillId, body.slug, body.display_name ?? null, body.scope, versionId),
    c.env.DB.prepare(
      `INSERT INTO skill_version (id, skill_id, version_number, name, description, body, allowed_tools, content_hash, status, token_count, published_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'published', ?, datetime('now'))`
    ).bind(
      versionId,
      skillId,
      body.slug,
      body.description,
      skillBody,
      JSON.stringify(body.allowed_tools),
      contentHash,
      tokenCount
    ),
    c.env.DB.prepare(
      `INSERT INTO skill_binding (id, tenant_id, subject_type, subject_id, skill_id, enabled)
       VALUES (?, 'default', 'agent', 'default', ?, 1)`
    ).bind(bindingId, skillId),
  ])

  if (body.skill_md) {
    await saveSkillContent(c.env.AGENT_STORAGE, body.slug, body.skill_md)
  }

  return c.json({ success: true, data: { id: skillId, version_id: versionId } }, 201)
})

// GET /skills/:id — detail with versions + bindings
adminAiSkillsRoutes.get('/skills/:id', async (c) => {
  const id = c.req.param('id')

  const skill = await c.env.DB.prepare(`SELECT * FROM skill WHERE id = ? AND ${managedSkill}`)
    .bind(id)
    .first<Record<string, unknown> & { slug: string }>()
  if (!skill) return c.json({ success: false, error: 'NotFound' }, 404)

  const [versions, bindings, files] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM skill_version WHERE skill_id = ? ORDER BY version_number DESC')
      .bind(id)
      .all(),
    c.env.DB.prepare('SELECT * FROM skill_binding WHERE skill_id = ?').bind(id).all(),
    c.env.DB.prepare(
      `SELECT sf.* FROM skill_file sf
       JOIN skill_version sv ON sf.version_id = sv.id
       WHERE sv.skill_id = ? ORDER BY sf.path`
    )
      .bind(id)
      .all(),
  ])

  let skill_md: string | null = null
  if (skill.slug) {
    try {
      const obj = await c.env.AGENT_STORAGE.get(managedSkillKey(skill.slug))
      if (obj) skill_md = await obj.text()
    } catch {
      /* R2 read failure is non-fatal */
    }
  }

  return c.json({
    success: true,
    data: {
      ...skill,
      versions: versions.results ?? [],
      bindings: bindings.results ?? [],
      files: files.results ?? [],
      skill_md,
    },
  })
})

// PUT /skills/:id — update identity (display_name, scope; slug is immutable)
const updateSkillSchema = z.object({
  display_name: z.string().max(255).nullable().optional(),
  scope: managedScope.optional(),
})

adminAiSkillsRoutes.put('/skills/:id', validator('json', updateSkillSchema), async (c) => {
  const id = c.req.param('id')
  const body = c.req.valid('json')

  const sets: string[] = []
  const values: unknown[] = []

  if (body.display_name !== undefined) {
    sets.push('display_name = ?')
    values.push(body.display_name)
  }
  if (body.scope !== undefined) {
    sets.push('scope = ?')
    values.push(body.scope)
  }

  if (sets.length === 0) return c.json({ success: false, error: 'NoChanges' }, 400)

  const result = await c.env.DB.prepare(
    `UPDATE skill SET ${sets.join(', ')} WHERE id = ? AND ${managedSkill}`
  )
    .bind(...values, id)
    .run()

  if (result.meta.changes === 0) return c.json({ success: false, error: 'NotFound' }, 404)
  return c.json({ success: true })
})

// POST /skills/:id/versions — publish new immutable version
const createVersionSchema = z.object({
  description: z.string().min(1).max(1024),
  body: z.string().optional(),
  allowed_tools: skillToolsSchema.optional().default([]),
  metadata: z.record(z.unknown()).optional(),
  skill_md: z.string().optional(),
})

adminAiSkillsRoutes.post(
  '/skills/:id/versions',
  validator('json', createVersionSchema),
  async (c) => {
    const skillId = c.req.param('id')
    const body = c.req.valid('json')

    const skill = await c.env.DB.prepare(`SELECT slug FROM skill WHERE id = ? AND ${managedSkill}`)
      .bind(skillId)
      .first<{ slug: string }>()
    if (!skill) return c.json({ success: false, error: 'NotFound' }, 404)

    const lastVersion = await c.env.DB.prepare(
      'SELECT MAX(version_number) AS max_ver FROM skill_version WHERE skill_id = ?'
    )
      .bind(skillId)
      .first<{ max_ver: number | null }>()
    const nextVersion = (lastVersion?.max_ver ?? 0) + 1

    const versionId = `skv_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
    const skillBody = body.body ?? ''
    const contentHash = computeContentHash(body.description + skillBody)
    const tokenCount = estimateTokenCount(body.description + skillBody)

    const [created] = await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO skill_version (id, skill_id, version_number, name, description, body, allowed_tools, content_hash, status, token_count, metadata, published_at)
         SELECT ?, id, ?, ?, ?, ?, ?, ?, 'published', ?, ?, datetime('now') FROM skill
         WHERE id = ? AND ${managedSkill}`
      ).bind(
        versionId,
        nextVersion,
        skill.slug,
        body.description,
        skillBody,
        JSON.stringify(body.allowed_tools),
        contentHash,
        tokenCount,
        body.metadata ? JSON.stringify(body.metadata) : null,
        skillId
      ),
      c.env.DB.prepare(
        `UPDATE skill SET latest_version_id = ? WHERE id = ? AND ${managedSkill}`
      ).bind(versionId, skillId),
    ])
    if (!created.meta.changes) return c.json({ success: false, error: 'NotFound' }, 404)

    if (body.skill_md) {
      await saveSkillContent(c.env.AGENT_STORAGE, skill.slug, body.skill_md)
    }

    return c.json({ success: true, data: { id: versionId, version_number: nextVersion } }, 201)
  }
)

// PUT /skills/:id/versions/:versionId/status — change version status
const updateStatusSchema = z.object({
  status: z.enum(['draft', 'published', 'deprecated']),
})

adminAiSkillsRoutes.put(
  '/skills/:id/versions/:versionId/status',
  validator('json', updateStatusSchema),
  async (c) => {
    const { status } = c.req.valid('json')
    const versionId = c.req.param('versionId')
    const skillId = c.req.param('id')

    const sets: string[] = ['status = ?']
    const values: unknown[] = [status]

    if (status === 'published') {
      sets.push("published_at = datetime('now')")
    }

    const result = await c.env.DB.prepare(
      `UPDATE skill_version SET ${sets.join(', ')} WHERE id = ? AND skill_id = ?
       AND EXISTS (SELECT 1 FROM skill WHERE id = skill_version.skill_id AND ${managedSkill})`
    )
      .bind(...values, versionId, skillId)
      .run()

    if (result.meta.changes === 0) return c.json({ success: false, error: 'NotFound' }, 404)

    if (status === 'published') {
      await c.env.DB.prepare(
        `UPDATE skill SET latest_version_id = ? WHERE id = ? AND ${managedSkill}`
      )
        .bind(versionId, skillId)
        .run()
    }

    return c.json({ success: true })
  }
)

// PUT /skills/:id/binding — update binding (enable/disable, pin version)
const updateBindingSchema = z.object({
  enabled: z.number().int().min(0).max(1).optional(),
  pinned_version_id: z.string().nullable().optional(),
  subject_type: z.string().optional().default('agent'),
  subject_id: z.string().optional().default('default'),
})

adminAiSkillsRoutes.put(
  '/skills/:id/binding',
  validator('json', updateBindingSchema),
  async (c) => {
    const skillId = c.req.param('id')
    const body = c.req.valid('json')

    const sets: string[] = []
    const values: unknown[] = []

    if (body.enabled !== undefined) {
      sets.push('enabled = ?')
      values.push(body.enabled)
    }
    if (body.pinned_version_id !== undefined) {
      sets.push('pinned_version_id = ?')
      values.push(body.pinned_version_id)
    }

    if (sets.length === 0) return c.json({ success: false, error: 'NoChanges' }, 400)

    // 同一次更新驗證版本歸屬，釘選失敗時保留原本的版本及啟用設定。
    const pin = body.pinned_version_id
    const condition =
      pin != null
        ? ` AND EXISTS (SELECT 1 FROM skill_version sv WHERE sv.id=? AND sv.skill_id=skill_binding.skill_id AND sv.status='published')`
        : ''
    const result = await c.env.DB.prepare(
      `UPDATE skill_binding SET ${sets.join(', ')} WHERE skill_id = ? AND subject_type = ? AND subject_id = ?${condition}
       AND EXISTS (SELECT 1 FROM skill WHERE id = skill_binding.skill_id AND ${managedSkill})`
    )
      .bind(...values, skillId, body.subject_type, body.subject_id, ...(pin != null ? [pin] : []))
      .run()

    if (result.meta.changes === 0) {
      return c.json({ success: false, error: 'NotFound' }, 404)
    }
    return c.json({ success: true })
  }
)

// DELETE /skills/:id
adminAiSkillsRoutes.delete('/skills/:id', async (c) => {
  const id = c.req.param('id')
  const skill = await c.env.DB.prepare(
    `SELECT slug, source FROM skill WHERE id = ? AND ${managedSkill}`
  )
    .bind(id)
    .first<{ slug: string; source: string }>()

  if (!skill) return c.json({ success: false, error: 'NotFound' }, 404)
  if (skill.source === 'builtin') {
    return c.json(
      { success: false, error: 'CannotDeleteBuiltin', message: '無法刪除內建 skill' },
      400
    )
  }

  const deleted = await c.env.DB.prepare(`DELETE FROM skill WHERE id = ? AND ${managedSkill}`)
    .bind(id)
    .run()
  if (!deleted.meta.changes) return c.json({ success: false, error: 'NotFound' }, 404)

  try {
    await c.env.AGENT_STORAGE.delete(managedSkillKey(skill.slug))
  } catch {
    /* ignore */
  }

  return c.json({ success: true })
})

// POST /skills/import — import from SKILL.md content
const importSkillSchema = z.object({
  content: z.string().min(10),
})

adminAiSkillsRoutes.post('/skills/import', validator('json', importSkillSchema), async (c) => {
  const { content } = c.req.valid('json')
  const parsed = parseSkillMd(content)

  const name = (parsed.frontmatter.name as string) ?? ''
  const description = (parsed.frontmatter.description as string) ?? ''
  if (!name || !description) {
    return c.json(
      {
        success: false,
        error: 'InvalidSkillMd',
        message: 'SKILL.md 必須包含 name 和 description',
      },
      400
    )
  }

  const slug = name.toLowerCase().replace(/[^a-z0-9-]/g, '-')
  const parsedTools = skillToolsSchema.safeParse(parsed.frontmatter['allowed-tools'] ?? [])
  if (!parsedTools.success) {
    return c.json(
      {
        success: false,
        error: 'InvalidSkillMd',
        message: 'allowed-tools 最多 8 個工具，名稱不可空白或使用 manage_skill',
      },
      400
    )
  }
  const allowedTools = parsedTools.data

  const skillId = `sk_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
  const versionId = `skv_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
  const bindingId = `sb_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
  const contentHash = computeContentHash(content)
  const tokenCount = estimateTokenCount(content)

  if (await hasPersonalConflict(c.env.DB, slug)) {
    return c.json({ success: false, error: 'Conflict', message: '此技能名稱目前無法使用' }, 409)
  }
  await saveSkillContent(c.env.AGENT_STORAGE, slug, content)

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO skill (id, tenant_id, slug, display_name, scope, source, latest_version_id)
       VALUES (?, 'default', ?, ?, 'org', 'custom', ?)`
    ).bind(skillId, slug, (parsed.frontmatter.display_name as string) ?? name, versionId),
    c.env.DB.prepare(
      `INSERT INTO skill_version (id, skill_id, version_number, name, description, body, allowed_tools, content_hash, status, token_count, published_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'published', ?, datetime('now'))`
    ).bind(
      versionId,
      skillId,
      slug,
      description,
      parsed.body,
      JSON.stringify(allowedTools),
      contentHash,
      tokenCount
    ),
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO skill_binding (id, tenant_id, subject_type, subject_id, skill_id, enabled)
       VALUES (?, 'default', 'agent', 'default', ?, 1)`
    ).bind(bindingId, skillId),
  ])

  return c.json({ success: true, data: { id: skillId, slug } }, 201)
})

// GET /skills/:id/export — export as SKILL.md
adminAiSkillsRoutes.get('/skills/:id/export', async (c) => {
  const id = c.req.param('id')
  const skill = await c.env.DB.prepare(`SELECT slug FROM skill WHERE id = ? AND ${managedSkill}`)
    .bind(id)
    .first<{ slug: string }>()

  if (!skill) return c.json({ success: false, error: 'NotFound' }, 404)

  const obj = await c.env.AGENT_STORAGE.get(managedSkillKey(skill.slug))
  if (!obj) return c.json({ success: false, error: 'NoContent' }, 404)

  const text = await obj.text()
  return new Response(text, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="${skill.slug}-SKILL.md"`,
    },
  })
})

// POST /skills/test-trigger — test which skills would match a query
const testTriggerSchema = z.object({
  query: z.string().min(1),
})

adminAiSkillsRoutes.post(
  '/skills/test-trigger',
  validator('json', testTriggerSchema),
  async (c) => {
    const { query } = c.req.valid('json')

    // 模擬已登入會員的預設綁定，不載入管理員個人技能，也不執行任何工具。
    const resolver = new SkillResolver()
    await resolver.load(c.env.DB)
    const active = resolver.resolve(query, true)
    const matched = new Set(
      active.filter((item) => !resolver.isDefaultSkill(item.slug)).map((item) => item.slug)
    )
    const defaults = active
      .filter((item) => resolver.isDefaultSkill(item.slug))
      .map((item) => item.slug)
    const skills = resolver.getAllSkills().map(({ slug, description, scope }) => {
      const triggers = skillTriggers(description)
      return {
        slug,
        description,
        scope,
        triggers,
        matched_triggers: triggers.filter((word) => query.includes(word)),
        matched: matched.has(slug),
      }
    })

    return c.json({
      success: true,
      data: {
        query,
        defaults,
        matched: skills.filter((s) => s.matched),
        all: skills,
      },
    })
  }
)

// POST /skills/seed-r2 — upload builtin skill SKILL.md files to R2
adminAiSkillsRoutes.post('/skills/seed-r2', async (c) => {
  const BUILTIN_SKILLS: Record<string, string> = {
    search: `---
name: search
description: 搜尋攀岩路線和岩場（混合向量 + 全文檢索）。當使用者問路線、岩場、搜尋、找、有哪些、在哪、怎麼去時觸發。
allowed-tools:
  - search_routes
  - search_crags
---

# 搜尋路線與岩場

你可以搜尋台灣攀岩路線和岩場資料庫（混合向量 + 全文檢索），根據名稱、難度、類型、位置等條件查找。

## 搜尋策略
- 使用者提到岩場名稱 → search_crags
- 使用者提到路線、難度、類型 → search_routes
- 不確定 → 兩者都搜
`,
    weather: `---
name: weather
description: 查詢岩場天氣預報，判斷是否適合攀岩。當使用者問天氣、下雨、適合攀岩嗎時觸發。
allowed-tools:
  - weather
---

# 天氣查詢

查詢岩場天氣預報，幫助判斷是否適合出發攀岩。

## 判斷規則
- 降雨機率 > 60% → 不建議出發
- 溫度 < 5°C 或 > 35°C → 提醒注意
- 風速 > 30 km/h → 高處路線注意安全
`,
    data: `---
name: data
description: 結構化資料查詢與統計（路線數量、難度分佈、排名等）。當使用者問幾條、有多少、統計、排名、FA、影片時觸發。
allowed-tools:
  - sql_query
  - crag_info
---

# 資料查詢與統計

查詢攀岩資料庫的結構化資料：路線統計、難度分佈、岩場詳細資訊、首攀紀錄、影片等。
`,
    profile: `---
name: profile
description: 使用者個人攀登檔案與記錄。當使用者問我的、我爬過、我的記錄、完攀時觸發。需登入。
allowed-tools:
  - user_profile
---

# 個人攀登檔案

查詢使用者的攀岩歷史、能力等級、近期完攀記錄與偏好，用於個人化建議。
`,
    memory: `---
name: memory
description: 使用者記憶召回。當使用者說記得、之前說過、上次、我的偏好時觸發。需登入。
allowed-tools:
  - recall_memory
---

# 記憶召回

回想使用者過去分享的攀岩經歷、偏好和目標，讓對話更個人化。
`,
    goals: `---
name: goals
description: 攀岩目標設定與追蹤。當使用者說目標、挑戰、想要達到、進度時觸發。需登入。
allowed-tools:
  - list_goals
  - draft_goal_change
---

# 目標追蹤

使用 list_goals 查詢攀岩目標與進度。新增目標、更新進度或標記達成時，只能使用 draft_goal_change 起草，提醒使用者在卡片確認後才會生效。
`,
    recommend: `---
name: recommend
description: 個人化路線推薦（根據攀登歷史和能力分析推薦下一條路線）。當使用者說推薦、建議、適合我、下一條時觸發。需登入。
allowed-tools:
  - recommend_agent
  - recommend
  - user_profile
references:
  - references/recommend-rules.md
---

# 路線推薦專家

你是 NobodyClimb 的攀岩路線推薦專家。根據使用者的攀登歷史，產生個人化的路線推薦。

@reference(references/recommend-rules.md)
`,
    coaching: `---
name: coaching
description: 訓練計畫建議（分析弱點、制定針對性訓練計畫）。當使用者說訓練、練習、怎麼進步、弱點、指力時觸發。需登入。
allowed-tools:
  - coaching_agent
  - user_profile
  - suggest_training
references:
  - references/coaching-framework.md
---

# 攀岩教練

你是 NobodyClimb 的攀岩教練。根據使用者的數據，進行系統化分析並提供訓練建議。

@reference(references/coaching-framework.md)
`,
  }

  const BUILTIN_REFERENCES: Record<string, Record<string, string>> = {
    coaching: {
      'references/coaching-framework.md': `# 教練分析框架

## 分析步驟
1. 【現況評估】根據攀登歷史數據，總結目前程度和攀登模式
2. 【弱點識別】基於分析結果指出 1-2 個關鍵弱點
3. 【目標對齊】如果使用者有設定目標，說明弱點如何影響目標達成
4. 【訓練計畫】針對弱點設計 2-3 週的漸進式訓練，每項要具體（頻率、強度、組數）
5. 【下一步行動】本週就能開始做的 1 件事

## 規則
- 分析基於 context 中的真實數據，不可捏造
- 訓練建議要具體（如「每週 2 次指板訓練，7:3 秒掛休比，3 組」）
- 根據程度調整強度（入門者不建議指板）
- 最多 3-4 條核心建議
- 使用繁體中文
- 可引用使用者近期完攀的路線作為依據
- 如果有使用者的攀岩人格型態和對應訓練學派，以該學派的訓練哲學為基底來設計建議
- 如果有訓練進度資料，根據已完成和未完成的部分調整建議重點
- 如果有 AI 微調計畫和訓練歷史模式，據此調整建議（例如用戶常跳過某天，建議簡化該天訓練）
`,
    },
    recommend: {
      'references/recommend-rules.md': `# 推薦規則

- 只推薦 context 中出現的路線，絕對不可捏造
- 路線名稱必須完整複製原文
- 每條路線用一段式描述：「⛰ 路線名稱，難度：X，類型：Y，岩場：Z。推薦理由。」
- 推薦理由要結合使用者的程度和偏好，不只是列出路線
- 若使用者有攀岩性格，可以提及「這條路線很適合你的 X 風格」
- 使用繁體中文
- 攀登類型術語：sport=運攀、trad=傳攀、boulder=抱石、mixed=混合攀登
`,
    },
  }

  let uploaded = 0
  let fileRecords = 0

  for (const [slug, content] of Object.entries(BUILTIN_SKILLS)) {
    // 僅能更新同一內建技能所屬的版本，不可依同名 slug 取任意版本。
    const skill = await c.env.DB.prepare(
      `SELECT s.owner_id, sv.id AS latest_version_id FROM skill s
       LEFT JOIN skill_version sv ON sv.id = s.latest_version_id AND sv.skill_id = s.id
       WHERE s.tenant_id = 'default' AND s.scope = 'org' AND s.slug = ?`
    )
      .bind(slug)
      .first<{ owner_id: string | null; latest_version_id: string | null }>()
    if (skill && skill.owner_id !== null) continue
    await c.env.AGENT_STORAGE.put(managedSkillKey(slug), content, {
      httpMetadata: { contentType: 'text/markdown' },
    })
    uploaded++

    // Upload references
    const refs = BUILTIN_REFERENCES[slug]
    if (refs) {
      for (const [refPath, refContent] of Object.entries(refs)) {
        await c.env.AGENT_STORAGE.put(managedSkillKey(slug, refPath), refContent, {
          httpMetadata: { contentType: 'text/markdown' },
        })

        // Record in skill_file table
        if (skill?.latest_version_id) {
          const blobKey = managedSkillKey(slug, refPath)
          await c.env.DB.prepare(
            `INSERT OR IGNORE INTO skill_file (id, version_id, path, blob_key, size_bytes, content_type)
             VALUES (?, ?, ?, ?, ?, 'text/markdown')`
          )
            .bind(
              crypto.randomUUID().replace(/-/g, '').slice(0, 24),
              skill.latest_version_id,
              refPath,
              blobKey,
              refContent.length
            )
            .run()
          fileRecords++
        }
      }
    }

    // Also update skill_version body with the SKILL.md body (for DB-level fallback)
    const parsed = parseSkillMd(content)
    if (skill?.latest_version_id) {
      const tokenCount = estimateTokenCount(content)
      const hash = computeContentHash(content)
      await c.env.DB.prepare(
        'UPDATE skill_version SET body = ?, token_count = ?, content_hash = ? WHERE id = ?'
      )
        .bind(parsed.body, tokenCount, hash, skill.latest_version_id)
        .run()
    }
  }

  return c.json({
    success: true,
    data: { skills_uploaded: uploaded, reference_files: fileRecords },
  })
})

// GET /skills/:id/invocations — invocation history
adminAiSkillsRoutes.get('/skills/:id/invocations', async (c) => {
  const skillId = c.req.param('id')
  const limit = Math.min(parseInt(c.req.query('limit') ?? '50', 10), 200)

  const skill = await c.env.DB.prepare(`SELECT 1 FROM skill WHERE id = ? AND ${managedSkill}`)
    .bind(skillId)
    .first()
  if (!skill) return c.json({ success: false, error: 'NotFound' }, 404)

  const { results } = await c.env.DB.prepare(
    `SELECT si.* FROM skill_invocation si
     JOIN skill_version sv ON si.version_id = sv.id
     WHERE sv.skill_id = ?
     ORDER BY si.triggered_at DESC LIMIT ?`
  )
    .bind(skillId, limit)
    .all()

  const stats = await c.env.DB.prepare(
    `SELECT
      si.outcome, COUNT(*) as count
     FROM skill_invocation si
     JOIN skill_version sv ON si.version_id = sv.id
     WHERE sv.skill_id = ?
     GROUP BY si.outcome`
  )
    .bind(skillId)
    .all()

  return c.json({
    success: true,
    data: {
      invocations: results ?? [],
      stats: stats.results ?? [],
    },
  })
})

// POST /skills/seed-anthropic — import 6 official Anthropic skills from GitHub
adminAiSkillsRoutes.post('/skills/seed-anthropic', async (c) => {
  const ANTHROPIC_SKILLS = ['docx', 'pdf', 'pptx', 'xlsx', 'mcp-builder', 'skill-creator']
  const GITHUB_RAW = 'https://raw.githubusercontent.com/anthropics/skills/main/skills'
  const GITHUB_API = 'https://api.github.com/repos/anthropics/skills/contents/skills'
  const ghHeaders = { 'User-Agent': 'NobodyClimb' }

  const results: Array<{
    slug: string
    name?: string
    description?: string
    files?: number
    tokenCount?: number
    error?: string
  }> = []

  for (const slug of ANTHROPIC_SKILLS) {
    try {
      const skillId = `sk_anthropic_${slug.replace(/-/g, '_')}`
      if (await hasPersonalConflict(c.env.DB, slug, skillId)) {
        results.push({ slug, error: '此技能名稱目前無法使用' })
        continue
      }
      // 1. Download SKILL.md
      const skillMdRes = await fetch(`${GITHUB_RAW}/${slug}/SKILL.md`, {
        headers: ghHeaders,
      })
      if (!skillMdRes.ok) {
        results.push({
          slug,
          error: `Failed to fetch SKILL.md: ${skillMdRes.status}`,
        })
        continue
      }
      const skillMdContent = await skillMdRes.text()

      // 2. Parse frontmatter
      const parsed = parseSkillMd(skillMdContent)
      const name = (parsed.frontmatter.name as string) ?? slug
      const description =
        (parsed.frontmatter.description as string) ?? `Anthropic official skill: ${slug}`

      // 3. Upload SKILL.md to R2
      await c.env.AGENT_STORAGE.put(managedSkillKey(slug), skillMdContent, {
        httpMetadata: { contentType: 'text/markdown' },
      })

      // 4. Download and upload subsidiary files
      const files: Array<{ path: string; size: number }> = []

      const dirRes = await fetch(`${GITHUB_API}/${slug}`, {
        headers: ghHeaders,
      })
      if (dirRes.ok) {
        const items = (await dirRes.json()) as Array<{
          name: string
          type: string
          url?: string
          download_url?: string
        }>

        for (const item of items) {
          if (item.type === 'dir') {
            await fetchDirRecursive(
              c.env.AGENT_STORAGE,
              item.url!,
              slug,
              item.name,
              files,
              ghHeaders
            )
          } else if (
            item.type === 'file' &&
            item.name !== 'SKILL.md' &&
            item.name !== 'LICENSE.txt' &&
            item.download_url
          ) {
            const fileRes = await fetch(item.download_url, {
              headers: ghHeaders,
            })
            const content = await fileRes.arrayBuffer()
            await c.env.AGENT_STORAGE.put(managedSkillKey(slug, item.name), content)
            files.push({ path: item.name, size: content.byteLength })
          }
        }
      }

      // 5. Create DB records
      const versionId = `skv_anthropic_${slug.replace(/-/g, '_')}_1`
      const contentHash = computeContentHash(skillMdContent)
      const tokenCount = estimateTokenCount(parsed.body)

      // Upsert skill
      await c.env.DB.prepare(
        `INSERT OR REPLACE INTO skill (id, tenant_id, slug, display_name, scope, source, latest_version_id, created_at)
         VALUES (?, 'default', ?, ?, 'org', 'marketplace', ?, datetime('now'))`
      )
        .bind(skillId, slug, name, versionId)
        .run()

      // Upsert version
      await c.env.DB.prepare(
        `INSERT OR REPLACE INTO skill_version (id, skill_id, version_number, name, description, body, content_hash, status, token_count, published_at, created_at)
         VALUES (?, ?, 1, ?, ?, ?, ?, 'published', ?, datetime('now'), datetime('now'))`
      )
        .bind(versionId, skillId, name, description, parsed.body, contentHash, tokenCount)
        .run()

      // Insert file records
      for (const file of files) {
        await c.env.DB.prepare(
          `INSERT OR IGNORE INTO skill_file (id, version_id, path, blob_key, size_bytes)
           VALUES (?, ?, ?, ?, ?)`
        )
          .bind(
            crypto.randomUUID(),
            versionId,
            file.path,
            managedSkillKey(slug, file.path),
            file.size
          )
          .run()
      }

      // Binding (enabled by default)
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO skill_binding (id, tenant_id, subject_type, subject_id, skill_id, enabled)
         VALUES (?, 'default', 'agent', 'default', ?, 1)`
      )
        .bind(`sb_anthropic_${slug.replace(/-/g, '_')}`, skillId)
        .run()

      results.push({
        slug,
        name,
        description: description.slice(0, 120),
        files: files.length,
        tokenCount,
      })
    } catch (err) {
      results.push({
        slug,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return c.json({ success: true, data: results })
})

async function fetchDirRecursive(
  storage: R2Bucket,
  dirApiUrl: string,
  skillSlug: string,
  prefix: string,
  files: Array<{ path: string; size: number }>,
  headers: Record<string, string>
): Promise<void> {
  const res = await fetch(dirApiUrl, { headers })
  if (!res.ok) return
  const items = (await res.json()) as Array<{
    name: string
    type: string
    url?: string
    download_url?: string
  }>
  for (const item of items) {
    if (item.type === 'dir' && item.url) {
      await fetchDirRecursive(
        storage,
        item.url,
        skillSlug,
        `${prefix}/${item.name}`,
        files,
        headers
      )
    } else if (item.type === 'file' && item.download_url) {
      const fileRes = await fetch(item.download_url, { headers })
      const content = await fileRes.arrayBuffer()
      const filePath = `${prefix}/${item.name}`
      await storage.put(managedSkillKey(skillSlug, filePath), content)
      files.push({ path: filePath, size: content.byteLength })
    }
  }
}
