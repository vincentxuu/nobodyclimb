import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SkillResolver } from '../skills/resolver'
import { createDBToolRegistry } from '../tools/db-registry'

const migration = readFileSync(
  new URL('../../../../migrations/0088_split_goal_tools.sql', import.meta.url),
  'utf8'
)
const schema = readFileSync(new URL('../../../db/schema.sql', import.meta.url), 'utf8')

describe('目標工具升級與授權', () => {
  let db: DatabaseSync

  beforeEach(() => {
    db = new DatabaseSync(':memory:')
    db.exec(schema)
    db.exec(`INSERT INTO tools (id, name, enabled, config, description_override, stats_call_count)
      VALUES ('goal', 'manage_goals', 1, '{"test":true}', '自訂', 8)`)
  })

  afterEach(() => db.close())

  function localD1() {
    return {
      prepare: (sql: string) => ({
        bind: (auth: number | string) => ({
          all: async () => ({ results: db.prepare(sql).all(auth) }),
        }),
      }),
    } as unknown as D1Database
  }

  async function resolve(requiredTools: string[], isAuthenticated = true) {
    const { registry } = await createDBToolRegistry(localD1(), { requiredTools, isAuthenticated })
    return registry.getToolNames()
  }

  it('重放升級仍保留停用狀態與管理員設定，不重複計算統計', async () => {
    db.exec("UPDATE tools SET enabled = 0 WHERE name = 'manage_goals'")
    db.exec(migration)
    db.exec(migration)
    const rows = db
      .prepare(
        'SELECT name, enabled, requires_auth, config, description_override, stats_call_count FROM tools ORDER BY name'
      )
      .all()
    const preserved = {
      enabled: 0,
      requires_auth: 1,
      config: '{"test":true}',
      description_override: '自訂',
    }
    expect(rows).toEqual([
      { ...preserved, name: 'draft_goal_change', stats_call_count: 0 },
      { ...preserved, name: 'list_goals', stats_call_count: 8 },
    ])
    expect(await resolve(['manage_goals'])).toEqual([])
  })

  it('不覆寫釘選版本，自訂技能沿用舊工具且保留其他工具', async () => {
    db.exec(`
      INSERT INTO tools (id, name) VALUES ('weather', 'weather');
      INSERT INTO skill (id, slug, latest_version_id) VALUES ('s', 'custom', 'new');
      INSERT INTO skill_version (id, skill_id, version_number, name, description, allowed_tools, content_hash, status)
      VALUES ('old', 's', 1, 'custom', '自訂', '["weather","manage_goals"]', 'v1', 'published'),
             ('new', 's', 2, 'custom', '自訂', '["weather"]', 'v2', 'published');
      INSERT INTO skill_binding (id, subject_type, subject_id, skill_id, pinned_version_id)
      VALUES ('b', 'user', 'member', 's', 'old');
    `)
    db.exec(migration)
    const resolver = new SkillResolver()
    await resolver.load(localD1(), 'member')
    const tools = resolver.getRequiredTools(resolver.getAllSkills())
    expect(tools).toEqual(['weather', 'manage_goals'])
    expect(await resolve(tools)).toEqual(['weather', 'list_goals', 'draft_goal_change'])
  })

  it('舊技能展開為兩個工具，保留新技能的唯讀權限並排除訪客', async () => {
    db.exec(migration)
    expect(await resolve(['manage_goals', 'list_goals'])).toEqual([
      'list_goals',
      'draft_goal_change',
    ])
    expect(await resolve(['list_goals'])).toEqual(['list_goals'])
    expect(await resolve(['manage_goals'], false)).toEqual([])
    db.exec("UPDATE tools SET enabled = 0 WHERE name = 'draft_goal_change'")
    expect(await resolve(['manage_goals'])).toEqual(['list_goals'])
  })
})
