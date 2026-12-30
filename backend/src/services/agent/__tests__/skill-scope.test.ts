import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { localD1 as sqliteD1 } from '../../../routes/__tests__/local-d1'
import { adminAiSkillsRoutes } from '../../../routes/admin-ai-skills'
import type { Env } from '../../../types'
import { runAgent } from '../index'
import { registerMCPTools } from '../mcp/registry'
import { ToolRegistry } from '../registry'
import { SkillResolver } from '../skills/resolver'
import { skillToolsSchema } from '../skills/tool-limits'
import { recommendSubAgent } from '../sub-agents/recommend-agent'
import { createDBToolRegistry } from '../tools/db-registry'

const migration = (name: string) =>
  readFileSync(new URL(`../../../../migrations/${name}.sql`, import.meta.url), 'utf8')
const upgrade = () => migration('0090_agent_skill_tools')

describe('情境工具授權與上限', () => {
  let db: DatabaseSync
  beforeEach(() => {
    db = new DatabaseSync(':memory:')
    db.exec(readFileSync(new URL('../../../db/schema.sql', import.meta.url), 'utf8'))
    db.exec(migration('0076_skills'))
    const tools = migration('0074_tools_layer')
    db.exec(tools.slice(tools.indexOf('INSERT OR IGNORE INTO tools')))
    db.exec(migration('0080_manage_skill_tool'))
    db.exec(migration('0088_split_goal_tools'))
  })
  afterEach(() => db.close())

  function localD1() {
    return {
      prepare(sql: string) {
        const bind = (...args: string[]) => ({
          all: async () => ({ results: db.prepare(sql).all(...args) }),
        })
        return { ...bind(), bind }
      },
    } as unknown as D1Database
  }

  async function tools(query: string, loggedIn = true) {
    const resolver = new SkillResolver()
    const d1 = localD1()
    await resolver.load(d1, loggedIn ? 'alice' : null)
    const skills = resolver.resolve(query, loggedIn)
    const requiredTools = resolver.getRequiredTools(skills)
    const { registry } = await createDBToolRegistry(d1, {
      requiredTools,
      isAuthenticated: loggedIn,
    })
    return registry.getToolNames()
  }

  async function direct(query: string) {
    const resolver = new SkillResolver()
    const d1 = localD1()
    await resolver.load(d1, 'alice')
    const { registry } = await createDBToolRegistry(d1, {
      isAuthenticated: true,
      requiredTools: resolver.getRequiredTools(resolver.resolve(query, true)),
    })
    return resolver.findDirectRoute(query, true, registry.getToolNames())?.slug ?? null
  }

  it.each([
    ['推薦路線', 'recommend'],
    ['訓練', 'coaching'],
  ])('直達 %s 只能使用本輪已啟用的對應子助理', async (query, slug) => {
    db.exec(upgrade())
    expect(await direct(query)).toBe(slug)
    db.prepare('UPDATE tools SET enabled=0 WHERE name=?').run(slug + '_agent')
    expect(await direct(query)).toBeNull()
    expect(await tools(query)).not.toContain(slug + '_agent')
  })
  it('其他技能的子助理權限不能代替本技能授權', async () => {
    db.exec(
      `UPDATE skill_version SET allowed_tools='["coaching_agent"]' WHERE skill_id='sk_recommend'`
    )
    expect(await direct('推薦路線')).toBeNull()
  })
  it('超過本輪工具數量上限而未註冊的子助理不能直達', async () => {
    const resolver = new SkillResolver()
    await resolver.load(localD1(), 'alice')
    expect(resolver.findDirectRoute('推薦路線', true, [])).toBeNull()
  })
  it('不載入釘選到另一技能的版本', async () => {
    db.exec(
      "UPDATE skill_binding SET pinned_version_id='skv_goals_1' WHERE skill_id='sk_recommend'"
    )
    const resolver = new SkillResolver()
    await resolver.load(localD1(), 'alice')
    expect(resolver.getAllSkills().map((skill) => skill.slug)).not.toContain('recommend')
  })
  it('誤綁給別人或全站的個人技能不得載入', async () => {
    db.exec(`UPDATE skill SET scope='personal',owner_id='bob' WHERE id='sk_recommend'`)
    expect(await direct('推薦路線')).toBeNull()
    db.exec(
      "UPDATE skill_binding SET subject_type='user',subject_id='alice' WHERE skill_id='sk_recommend'"
    )
    expect(await tools('推薦路線')).not.toContain('recommend_agent')
  })
  it.each([
    ['推薦路線', 'recommend_agent', 'recommend'],
    ['訓練', 'coaching_agent', 'suggest_training'],
    ['推薦路線', 'recommend_agent', 'user_profile'],
    ['訓練', 'coaching_agent', 'user_profile'],
  ])('停用內部相依工具時阻止 %s 透過 %s 執行 %s', async (query, agent, dependency) => {
    db.exec(upgrade())
    const set = db.prepare('UPDATE tools SET enabled=? WHERE name=?')
    set.run(0, dependency)
    expect(await tools(query)).not.toContain(agent)
    expect(await direct(query)).toBeNull()
    set.run(1, dependency)
    expect(await tools(query)).toContain(agent)
  })

  it('停用推薦子助理時，一般流程不會執行其資料收集', async () => {
    db.exec(upgrade())
    db.exec("UPDATE tools SET enabled=0 WHERE name='recommend_agent'")
    const gather = vi.spyOn(recommendSubAgent, 'gatherContext').mockResolvedValue('合成背景')
    const synthesize = vi
      .spyOn(recommendSubAgent, 'synthesize')
      .mockResolvedValue({ answer: '請先告訴我你希望挑戰的路線難度。', tokensUsed: 10 })
    const run = vi.fn(async () => ({
      response: '請先告訴我希望挑戰的路線難度，我可以依照偏好推薦。',
    }))
    const env = {
      DB: sqliteD1(db),
      CACHE: { get: async () => null, put: async () => {} },
      AI: { run },
      AGENT_STORAGE: { get: async () => null },
    } as unknown as Env
    const request = { env, userId: 'alice', query: '幫我推薦適合我的攀岩路線' }
    try {
      await runAgent(request)
      expect(gather).not.toHaveBeenCalled()
      expect(synthesize).not.toHaveBeenCalled()
      expect(run).toHaveBeenCalled()
      db.exec("UPDATE tools SET enabled=1 WHERE name='recommend_agent'")
      await runAgent(request)
      expect(gather).toHaveBeenCalledTimes(1)
      expect(synthesize).toHaveBeenCalledTimes(1)
    } finally {
      gather.mockRestore()
      synthesize.mockRestore()
    }
  })

  it('管理員只能固定該技能已發布的版本，失敗時不更動啟用狀態或原釘選', async () => {
    db.exec(upgrade())
    db.exec(
      "INSERT INTO users(id,email,username,role) VALUES ('alice','a@example.com','alice','admin')"
    )
    const secret = crypto.randomUUID()
    const jwt = await new SignJWT({ sub: 'alice', role: 'admin' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('local')
      .sign(new TextEncoder().encode(secret))
    const pin = (id: string | null, enabled = 1) =>
      adminAiSkillsRoutes.request(
        '/skills/sk_recommend/binding',
        {
          method: 'PUT',
          headers: { Authorization: 'Bearer ' + jwt, 'content-type': 'application/json' },
          body: JSON.stringify({ pinned_version_id: id, enabled }),
        },
        { DB: sqliteD1(db), JWT_SECRET: secret, JWT_ISSUER: 'local' } as Env
      )
    expect((await pin('skv_recommend_1')).status).toBe(200)
    expect((await pin('skv_goals_1', 0)).status).toBe(404)
    db.exec("UPDATE skill_version SET status='draft' WHERE id='skv_recommend_1_g5'")
    expect((await pin('skv_recommend_1_g5', 0)).status).toBe(404)
    expect(
      db
        .prepare(
          "SELECT enabled,pinned_version_id FROM skill_binding WHERE skill_id='sk_recommend'"
        )
        .get()
    ).toEqual({ enabled: 1, pinned_version_id: 'skv_recommend_1' })
    expect((await pin(null)).status).toBe(200)
    expect(
      db.prepare("SELECT pinned_version_id FROM skill_binding WHERE skill_id='sk_recommend'").get()
    ).toEqual({ pinned_version_id: null })
  })
  it('管理員觸發測試沿用正式語意、已啟用預設技能及釘選版本', async () => {
    db.exec(upgrade())
    db.exec(`INSERT INTO users(id,email,username,role) VALUES ('alice','a@example.com','alice','admin');
      UPDATE skill_binding SET enabled=0 WHERE skill_id='sk_data';
      UPDATE skill_binding SET pinned_version_id='skv_recommend_1' WHERE skill_id='sk_recommend';
      UPDATE skill_version SET description='當使用者說其他時觸發。' WHERE id='skv_recommend_1_g5'`)
    const secret = crypto.randomUUID()
    const jwt = await new SignJWT({ sub: 'alice', role: 'admin' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('local')
      .sign(new TextEncoder().encode(secret))
    async function probe(query: string) {
      const res = await adminAiSkillsRoutes.request(
        '/skills/test-trigger',
        {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + jwt, 'content-type': 'application/json' },
          body: JSON.stringify({ query }),
        },
        { DB: sqliteD1(db), JWT_SECRET: secret, JWT_ISSUER: 'local' } as Env
      )
      expect(res.status).toBe(200)
      return (await res.json()).data
    }
    expect(await probe('你好')).toMatchObject({ matched: [], defaults: ['search'] })
    expect((await probe('希望明年挑戰 5.11b')).matched).toContainEqual(
      expect.objectContaining({ slug: 'goals' })
    )
    expect((await probe('推薦路線')).matched).toContainEqual(
      expect.objectContaining({ slug: 'recommend', scope: 'org', matched_triggers: ['推薦'] })
    )
    expect((await probe('其他')).matched).toEqual([])
  })
  it.each([true, false])('未命中只提供查詢與搜尋，登入狀態 %s', async (loggedIn) => {
    expect((await tools('你好', loggedIn)).sort()).toEqual([
      'crag_info',
      'search_crags',
      'search_routes',
      'sql_query',
    ])
  })

  it('預設技能停用時不擴大權限', async () => {
    db.exec("UPDATE skill_binding SET enabled=0 WHERE skill_id IN ('sk_search','sk_data')")
    expect(await tools('你好')).toEqual([])
  })

  it('只升級預設版本，重跑不重複，訪客無法取得個人工具', async () => {
    db.exec(upgrade())
    db.exec(upgrade())
    expect(await tools('幫我推薦')).toEqual(
      expect.arrayContaining(['recommend_agent', 'recommend'])
    )
    expect(await tools('怎麼訓練')).toEqual(
      expect.arrayContaining(['coaching_agent', 'suggest_training'])
    )
    expect(await tools('推薦訓練', false)).not.toContain('recommend')
    expect(await tools('推薦訓練', false)).not.toContain('suggest_training')
    expect(db.prepare('SELECT count(*) AS n FROM skill_version').get()).toEqual({ n: 10 })
  })

  it('釘選版本、自訂版本與工具停用設定優先', async () => {
    db.exec(`UPDATE skill_binding SET pinned_version_id='skv_coaching_1' WHERE skill_id='sk_coaching';
      INSERT INTO skill_version (id,skill_id,version_number,name,description,allowed_tools,content_hash,status)
      VALUES ('custom','sk_recommend',2,'recommend','當使用者說推薦時觸發。需登入。','["recommend_agent"]','custom','published');
      UPDATE skill SET latest_version_id='custom' WHERE id='sk_recommend';`)
    db.exec(upgrade())
    expect(await tools('推薦訓練')).not.toContain('recommend')
    expect(await tools('推薦訓練')).not.toContain('suggest_training')
    db.exec(
      "UPDATE skill_binding SET pinned_version_id=NULL; UPDATE tools SET enabled=0 WHERE name='suggest_training'"
    )
    expect(await tools('訓練')).not.toContain('suggest_training')
    expect(await tools('訓練')).not.toContain('coaching_agent')
  })

  it('預設搜尋不能夾帶管理工具或第三方工具', async () => {
    db.exec(`UPDATE skill_version SET allowed_tools='["search_routes","manage_goals","catalog__lookup"]'
       WHERE id='skv_search_1'`)
    const resolver = new SkillResolver()
    await resolver.load(localD1(), 'alice')
    expect(resolver.getRequiredTools(resolver.resolve('你好', true)).sort()).toEqual([
      'crag_info',
      'search_routes',
      'sql_query',
    ])
  })

  it.each([
    'personal',
    'org',
  ])('個人技能被釘選或曾變更 scope 為 %s 仍只有本人能觸發，且不可載入文字或外部工具', async (scope) => {
    db.exec(`INSERT INTO skill (id,scope,slug,owner_id,latest_version_id)
      VALUES ('p','${scope}','personal-lookup','alice','pv2');
      INSERT INTO skill_version (id,skill_id,version_number,name,description,body,allowed_tools,content_hash,status)
      VALUES ('pv','p',1,'PRIVATE_NAME','當使用者說型錄時觸發。PRIVATE_DESCRIPTION','PRIVATE_BODY @reference(file)','["catalog__lookup","manage_skill","weather"]','custom','published'),
             ('pv2','p',2,'PRIVATE_NEW','當使用者說新版時觸發。','PRIVATE_LATEST','[]','custom','published');
      INSERT INTO skill_binding (id,subject_type,subject_id,skill_id,pinned_version_id)
      VALUES ('pb','user','alice','p','pv'), ('wrong','user','bob','p','pv'), ('all','agent','default','p','pv');`)
    const resolver = new SkillResolver()
    await resolver.load(localD1(), 'alice')
    const owned = resolver.resolve('型錄', true).filter((s) => s.skillId === 'p')
    expect(owned).toHaveLength(1)
    expect(owned[0].versionId).toBe('pv')
    expect(resolver.getRequiredTools(owned)).toEqual(['weather'])
    const get = vi.fn()
    const result = await resolver.prepareSkillContext({ get } as unknown as R2Bucket, owned)
    expect(result.prompt).toBe('')
    expect(get).not.toHaveBeenCalled()
    expect(resolver.resolve('型錄', false).some((s) => s.skillId === 'p')).toBe(false)
    for (const user of ['bob', null]) {
      await resolver.load(localD1(), user)
      expect(resolver.getAllSkills().some((s) => s.skillId === 'p')).toBe(false)
    }
  })

  it('個人綁定即使沿用內建技能名稱與來源，也不能讀取直達子助理共用路徑', async () => {
    db.exec(`UPDATE skill SET scope='personal',owner_id='alice' WHERE id='sk_recommend';
      UPDATE skill_binding SET subject_type='user',subject_id='alice' WHERE skill_id='sk_recommend';`)
    expect(await direct('推薦路線')).toBeNull()
  })

  it('個人技能無法自行授權第三方工具', async () => {
    db.exec(`INSERT INTO skill (id,scope,slug,owner_id,latest_version_id)
      VALUES ('p','personal','personal-lookup','alice','pv');
      INSERT INTO skill_version (id,skill_id,version_number,name,description,allowed_tools,content_hash,status)
      VALUES ('pv','p',1,'lookup','當使用者說型錄時觸發。','["catalog__lookup","weather"]','custom','published');
      INSERT INTO skill_binding (id,subject_type,subject_id,skill_id) VALUES ('pb','user','alice','p');`)
    const resolver = new SkillResolver()
    await resolver.load(localD1(), 'alice')
    const names = resolver.getRequiredTools(resolver.resolve('型錄', true))
    expect(names).not.toContain('catalog__lookup')
    expect(names).toContain('weather')
  })

  it('舊個人技能無法再次授權未經確認的技能寫入，其他工具仍可用', async () => {
    db.exec(`INSERT INTO skill (id,scope,slug,owner_id,latest_version_id)
      VALUES ('p','personal','personal-lookup','alice','pv');
      INSERT INTO skill_version (id,skill_id,version_number,name,description,allowed_tools,content_hash,status)
      VALUES ('pv','p',1,'lookup','當使用者說型錄時觸發。','["manage_skill","weather"]','custom','published');
      INSERT INTO skill_binding (id,subject_type,subject_id,skill_id,pinned_version_id) VALUES ('pb','user','alice','p','pv');`)
    const resolver = new SkillResolver()
    await resolver.load(localD1(), 'alice')
    const names = resolver.getRequiredTools(resolver.resolve('型錄', true))
    expect(names).toContain('weather')
    expect(names).not.toContain('manage_skill')
    expect(await tools('型錄')).not.toContain('manage_skill')
  })

  it.each([
    true,
    false,
  ])('即使舊資料庫仍啟用 manage_skill，直接指定工具也無法寫入，登入 %s', async (isAuthenticated) => {
    const { registry } = await createDBToolRegistry(localD1(), {
      isAuthenticated,
      requiredTools: ['manage_skill', 'weather'],
    })
    expect(registry.getToolNames()).toEqual(['weather'])
  })

  it('禁止新技能要求直接寫入權限', () => {
    expect(skillToolsSchema.safeParse([' manage_skill ']).success).toBe(false)
  })

  it('新技能授權最多八項，禁止空白名稱', () => {
    const eight = Array.from({ length: 8 }, (_, i) => 'tool_' + i)
    expect(skillToolsSchema.safeParse(eight).success).toBe(true)
    expect(skillToolsSchema.safeParse([...eight, 'extra']).success).toBe(false)
    expect(skillToolsSchema.safeParse([' ']).success).toBe(false)
  })

  it('多情境工具展開後最多八項，仍可處理明確目標', async () => {
    db.exec(upgrade())
    const names = await tools('我的目標是每週訓練，記得上次推薦的路線和天氣嗎')
    expect(names).toContain('draft_goal_change')
    expect(names.length).toBeLessThanOrEqual(8)
  })

  it('只註冊本次技能允許的 MCP 工具，無授權時完全略過', async () => {
    db.exec(`INSERT INTO mcp_server(id,name,url) VALUES ('s','catalog','https://example.invalid');
      INSERT INTO tool_snapshot(id,server_id,tool_name,qualified_key,description,input_schema,schema_hash,
        read_only_hint,read_only_approved_at,read_only_revision) VALUES
        ('a','s','lookup','catalog__lookup','','{"type":"object"}','a',1,datetime('now'),1),
        ('b','s','other','catalog__other','','{"type":"object"}','b',1,datetime('now'),1);`)
    const d1 = sqliteD1(db)
    const registry = new ToolRegistry()
    await registerMCPTools(d1, registry, {}, [])
    expect(registry.getToolNames()).toEqual([])
    await registerMCPTools(d1, registry, {}, ['catalog__lookup'])
    expect(registry.getToolNames()).toEqual(['catalog__lookup'])
  })
})
