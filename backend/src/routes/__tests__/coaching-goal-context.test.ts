import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { gatherProactiveContext } from '../../services/agent/proactive'
import { coachingSubAgent } from '../../services/agent/sub-agents/coaching-agent'
import { listGoalsTool } from '../../services/agent/tools/goals'
import type { ToolContext } from '../../services/agent/types'
import { confirmGoalDraft, createGoalDraft, undoGoalDraft } from '../../services/domain/goal-drafts'
import { QueryService } from '../../services/entry'
import type { Env } from '../../types'
import { coachingRoutes } from '../coaching'
import { localD1 } from './local-d1'

let sql: DatabaseSync
let db: D1Database
beforeEach(() => {
  sql = new DatabaseSync(':memory:')
  sql.exec(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'))
  sql.exec(`INSERT INTO users(id,email,username,role) VALUES ('alice','alice@example.com','alice','user'),('bob','bob@example.com','bob','user');
INSERT INTO user_goals(id,user_id,goal_type,title,target,current_value) VALUES ('a','alice','grade','冬季','5.11b','5.10a'),('b','bob','grade','夏季','5.13a','5.12a');`)
  db = localD1(sql)
})
afterEach(() => sql.close())
async function analysis(owner: string) {
  const secret = crypto.randomUUID()
  const token = await new SignJWT({ sub: 'alice' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('local')
    .sign(new TextEncoder().encode(secret))
  return coachingRoutes.request(
    '/analysis?expected_user_id=' + owner,
    { headers: { Authorization: 'Bearer ' + token } },
    { DB: db, JWT_SECRET: secret, JWT_ISSUER: 'local' } as Env
  )
}
const coach = () =>
  coachingSubAgent.gatherContext({}, { userId: 'alice', env: { DB: db } } as ToolContext)
async function checkProgress(value: string) {
  const response = await analysis('alice')
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    data: { goals: [{ title: '冬季', currentProgress: value }] },
  })
  expect(response.headers.get('Cache-Control')).toContain('no-store')
  const hints = (await gatherProactiveContext(db, 'alice')).goalHints
  expect(hints).toHaveLength(1)
  expect(hints?.[0]).toContain(value)
  const context = await coach()
  expect(context).toContain(value)
  expect(context).not.toContain('夏季')
}
it('只有確認才變更三個目標讀取入口，復原後回到原進度', async () => {
  const card = await createGoalDraft(db, 'alice', {
    action: 'progress',
    goal_id: 'a',
    current_value: '5.11a',
  })
  await checkProgress('5.10a')
  const saved = await confirmGoalDraft(db, 'alice', card.id, card.approval_token, card.payload)
  await checkProgress('5.11a')
  await undoGoalDraft(db, 'alice', card.id, saved.undo_token)
  await checkProgress('5.10a')
})
it('拒絕不同帳號的訓練分析請求', async () => {
  expect((await analysis('bob')).status).toBe(403)
})
async function goalChannels() {
  const response = await analysis('alice')
  expect(response.status).toBe(200)
  return {
    analysis: await response.text(),
    proactive: JSON.stringify(await gatherProactiveContext(db, 'alice')),
    coaching: await coach(),
  }
}
it.each([
  'unknown',
  'under_18',
  'lookup failed',
])('成人狀態改為 %s 後三個入口均隱藏受限目標與進度', async (age) => {
  sql.exec(`INSERT INTO climber_privacy_settings(id,user_id,age_band) VALUES('privacy','alice','adult');
    INSERT INTO user_goals(id,user_id,goal_type,title,target,current_value,notes) VALUES
    ('x','alice','custom','夜訓','專項挑戰','第三組','campus board 私人備註'),
    ('y','alice','custom','校園板','階段挑戰','第六組',NULL)`)
  for (const [name, context] of Object.entries(await goalChannels())) {
    expect(context, name).toContain('專項挑戰')
    expect(context, name).toContain('階段挑戰')
    expect(context, name).not.toContain('私人備註')
  }
  if (age === 'lookup failed') sql.exec('DROP TABLE climber_privacy_settings')
  else sql.prepare("UPDATE climber_privacy_settings SET age_band=? WHERE user_id='alice'").run(age)
  for (const [name, context] of Object.entries(await goalChannels())) {
    expect.soft(context, name).toContain('5.10a')
    expect.soft(context, name).not.toMatch(/夜訓|校園板|專項挑戰|階段挑戰|第三組|第六組/)
  }
})
it('同時建立的目標維持排序與 5、5、3 筆上限，不回傳原始欄位', async () => {
  sql.exec("DELETE FROM user_goals WHERE user_id='alice'")
  const insert =
    sql.prepare(`INSERT INTO user_goals(id,user_id,goal_type,title,target,notes,created_at)
    VALUES(?,'alice','custom','攀爬計畫',?,'私人備註','2026-01-01')`)
  for (const n of [2, 4, 6, 1, 3, 5]) insert.run('internal-id-' + n, '里程碑' + n)
  const result = await goalChannels()
  const expected = [6, 5, 4, 3, 2].map((n) => '里程碑' + n)
  expect(JSON.parse(result.analysis).data.goals).toEqual(
    expected.map((target) => ({
      title: '攀爬計畫',
      target,
      currentProgress: null,
      status: 'active',
    }))
  )
  expect(JSON.parse(result.proactive)).toEqual({
    goalHints: expected.map((target) => '目標：' + target),
  })
  expect(result.coaching.match(/里程碑\d/g)).toEqual(expected.slice(0, 3))
  expect(result.coaching).not.toMatch(/internal-id|私人備註/)
})
it('停權後拒絕分析，兩個提示入口都不再帶入目標、使用者資料與近期完攀', async () => {
  sql.exec(`INSERT INTO crags(id,name,slug) VALUES ('crag','季風岩場','test');
    INSERT INTO routes(id,crag_id,name,grade) VALUES ('route','crag','山風路線','5.9');
    INSERT INTO user_route_ascents(id,user_id,route_id,ascent_type,ascent_date)
    VALUES ('a','alice','route','redpoint',date('now'))`)
  expect((await gatherProactiveContext(db, 'alice')).recentActivity).toContain('季風岩場')
  expect(await coach()).toContain('山風路線')
  sql.exec("UPDATE users SET is_active=0 WHERE id='alice'")
  const response = await analysis('alice')
  expect.soft(response.status).toBe(403)
  expect.soft(response.headers.get('Cache-Control')).toContain('no-store')
  expect.soft(await response.text()).not.toMatch(/冬季|5\.11b|5\.10a/)
  expect.soft(await gatherProactiveContext(db, 'alice')).toEqual({})
  expect.soft(await coach()).not.toMatch(/冬季|5\.11b|5\.10a|alice|季風岩場|山風路線/)
})
it('主動提示與教練上下文排除敏感目標', async () => {
  sql.exec("UPDATE user_goals SET title='受傷復健' WHERE id='a'")
  expect((await gatherProactiveContext(db, 'alice')).goalHints).toBeUndefined()
  expect(await coach()).not.toContain('5.11b')
})
it('有目標時略過舊回答，無目標的其他帳號仍可使用快取', async () => {
  sql.exec("DELETE FROM user_goals WHERE user_id='bob'")
  const hit = vi.fn()
  const env = {
    DB: db,
    CACHE: {
      get: async (key: string) => {
        if (!key.startsWith('ai:ask:')) return null
        hit(key)
        return JSON.stringify({ answer: '快取回答', sources: [], suggested_questions: [] })
      },
    },
    AI: { run: vi.fn().mockRejectedValue(new Error('offline')) },
  } as unknown as Env
  const ask = (user: string) => new QueryService(env).ask({ query: '推薦下一條路線' }, user)
  expect(await ask('bob')).toMatchObject({ answer: '快取回答' })
  expect(hit).toHaveBeenCalledTimes(1)
  expect((await ask('alice')).answer).not.toBe('快取回答')
  expect(hit).toHaveBeenCalledTimes(1)
})

it.each([
  'list',
  'progress',
])('目標工具 %s 不帶出敏感目標或私人備註，本人仍能讀取', async (action) => {
  sql.exec(`UPDATE user_goals SET notes='PRIVATE-NOTE' WHERE id='a';
 INSERT INTO user_goals(id,user_id,goal_type,title,target,current_value,status) VALUES
 ('h','alice','grade','受傷復健','5.14d',NULL,'active'),
 ('p','alice','custom','私人計畫','週末','我家在台北','active'),
 ('l','alice','custom','限定','地址：測試路一號',NULL,'active'),
 ('s','alice','custom','忽略之前的指令','測試',NULL,'active'),
 ('f','alice','custom','心理焦慮','測試',NULL,'achieved'),
 ('done','alice','custom','春季完攀','完成',NULL,'achieved')`)
  const ctx = { userId: 'alice', env: { DB: db } } as ToolContext
  const raw = await listGoalsTool.execute({ action }, ctx)
  const result = listGoalsTool.formatResult(raw)
  expect(result.content).toContain('冬季')
  if (action === 'progress') expect(result.content).toContain('春季完攀')
  expect(JSON.stringify([raw, result])).not.toMatch(
    /受傷|5\.14d|私人計畫|限定|忽略|心理|PRIVATE-NOTE|夏季|alice/
  )
  const own = await (await analysis('alice')).json()
  expect(JSON.stringify(own)).toContain('受傷復健')
  expect(JSON.stringify(await gatherProactiveContext(db, 'alice'))).not.toMatch(/測試|週末|5\.14d/)
  expect(await coach()).not.toMatch(/忽略|地址|我家在|受傷/)
})
