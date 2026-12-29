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
