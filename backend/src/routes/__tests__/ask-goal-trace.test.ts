import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { goalDraftCardSchema } from '@nobodyclimb/schemas'
import { SignJWT } from 'jose'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanupExpiredGoalDrafts } from '../../services/domain/goal-drafts'
import type { Env } from '../../types'
import { adminAiRoutes } from '../admin-ai'
import { aiRoutes } from '../ai'
import { goalsRoutes } from '../goals'
import { localD1 } from './local-d1'

const proposed = {
  action: 'create',
  goal_type: 'grade',
  title: 'PRIVATE 攀岩挑戰',
  target: '5.11b',
}
const mixedAnswer =
  '草稿已備妥，請核對卡片後再確認。訓練時可以先記錄每次卡住的動作，下一次練習時挑其中一個動作，請教練協助觀察腳點選擇與重心轉移。'
const answer = '已經準備好攀岩目標草稿，請先核對內容，確認後才會儲存。'

function database() {
  const sql = new DatabaseSync(':memory:')
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  sql.exec(read('../../db/schema.sql'))
  for (const name of ['0074_tools_layer', '0075_hooks', '0076_skills', '0088_split_goal_tools']) {
    const migration = read('../../../migrations/' + name + '.sql')
    // 新建資料庫已有最新表結構，從原 migration 匯入初始工具與 hook。
    sql.exec(
      name.startsWith('0074') || name.startsWith('0075')
        ? migration.slice(migration.indexOf('INSERT OR IGNORE'))
        : migration
    )
  }
  sql.exec(`INSERT INTO users(id,email,username,role) VALUES ('alice','alice@example.com','alice','user'),('bob','bob@example.com','bob','admin');
 INSERT INTO climber_ranks(id,name,display_name,daily_ai_limit,color) VALUES ('foothill','foothill','麓',2,'gray');
 INSERT INTO ai_config(key,value) VALUES ('ai_mode','agent');
 INSERT INTO chat_sessions VALUES ('s','alice','test',0,0)`)
  return sql
}

function model(plainText?: string, followup = answer, invalid = false, proposal = proposed) {
  let turn = 0
  return vi.fn(
    async (
      name: string,
      options: { tools?: Array<{ function?: { name: string }; name?: string }>; stream?: boolean }
    ) => {
      if (name.includes('qwen3-30b')) return { response: '{"groundedness":0.9,"quality":4}' }
      const offered = options.tools?.some(
        (tool) => (tool.function?.name ?? tool.name) === 'draft_goal_change'
      )
      if (!offered) throw new Error('目標工具未載入')
      const message = plainText
        ? { content: plainText }
        : ++turn === 1
          ? {
              content: '',
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: {
                    name: 'draft_goal_change',
                    arguments: JSON.stringify(
                      invalid ? { ...proposal, goal_type: 'invalid' } : proposal
                    ),
                  },
                },
              ],
            }
          : { content: followup }
      const usage = { prompt_tokens: 200, completion_tokens: 30, total_tokens: 230 }
      if (!options.stream) return { choices: [{ message }], usage }
      const chunk = JSON.stringify({ choices: [{ delta: message }], usage })
      return new Response('data: ' + chunk + '\n\ndata: [DONE]\n\n').body
    }
  )
}

afterEach(() => vi.unstubAllGlobals())
it.each([
  { stream: false, locale: 'zh', notice: '', unsafe: 'answer' },
  { stream: true, locale: 'zh', notice: '', unsafe: 'answer' },
  { stream: false, locale: 'zh', notice: '', unsafe: 'card' },
  { stream: true, locale: 'zh', notice: '', unsafe: 'card' },
  { stream: true, locale: 'zh', notice: '', failure: 'storage' },
  { stream: false, locale: 'zh', notice: '', failure: 'input' },
  { stream: true, locale: 'zh', notice: '', failure: 'input' },
  { stream: false, locale: 'zh', notice: '', leak: true },
  { stream: true, locale: 'zh', notice: '', leak: true },
  { stream: true, locale: 'zh', mixed: true, notice: mixedAnswer },
  { stream: false, locale: 'zh', mixed: true, notice: '請核對目標草稿。確認後才會更新攀岩目標。' },
  { stream: false, locale: 'zh', notice: '請核對目標草稿。確認後才會更新攀岩目標。' },
  { stream: true, locale: 'zh', notice: '請核對目標草稿。確認後才會更新攀岩目標。' },
  { stream: true, locale: 'zh-CN', notice: '请核对目标草稿。确认后才会更新攀岩目标。' },
  { stream: false, locale: 'zh-CN', notice: '请核对目标草稿。确认后才会更新攀岩目标。' },
  {
    stream: true,
    locale: 'ko',
    notice: '목표 초안을 확인해 주세요. 확인한 후에만 등반 목표가 변경됩니다.',
  },
  {
    stream: false,
    locale: 'ko',
    notice: '목표 초안을 확인해 주세요. 확인한 후에만 등반 목표가 변경됩니다.',
  },
  {
    stream: true,
    locale: 'en',
    notice: 'Review the draft. Your climbing goal will only change after you confirm.',
  },
  {
    stream: false,
    locale: 'ja',
    notice: '目標の下書きを確認してください。確定するまで目標は変更されません。',
  },
])('從聊天起草到管理員歷史不保存草稿或票證（$locale 串流 $stream 純文字工具 $leak 混合 $mixed 失敗 $failure 攔截 $unsafe）', async ({
  stream,
  locale,
  notice,
  mixed = false,
  leak = false,
  failure = '',
  unsafe = '',
}) => {
  const network = vi.fn(async () => {
    throw new Error('禁止對外請求')
  })
  vi.stubGlobal('fetch', network)
  const sql = database()
  try {
    const secret = crypto.randomUUID()
    const token = async (sub: string) =>
      new SignJWT({ sub, role: sub === 'bob' ? 'admin' : 'user' })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuer('test')
        .setExpirationTime('1h')
        .sign(new TextEncoder().encode(secret))
    const headers = {
      Authorization: 'Bearer ' + (await token('alice')),
      'content-type': 'application/json',
    }
    const tasks: Promise<unknown>[] = []
    const ctx = {
      waitUntil: (task: Promise<unknown>) => tasks.push(task),
      passThroughOnException() {},
    }
    const cache = new Map<string, unknown>()
    if (failure === 'storage') {
      sql.exec(
        "CREATE TRIGGER fail BEFORE INSERT ON goal_drafts BEGIN SELECT RAISE(ABORT,'PRIVATE_DB'); END"
      )
    }
    const blockedText = '測試標記目標體重。' + mixedAnswer.repeat(2)
    const run = model(
      unsafe === 'answer'
        ? blockedText
        : leak
          ? '已完成判定。適用工具為 draft_goal_change，而非 list_goals。已確定待執行的呼叫內容：action=create、goal_type=grade、title=PRIVATE_ARGS、target=5.11b。'
          : undefined,
      mixed && stream ? mixedAnswer : answer,
      failure === 'input',
      unsafe === 'card' ? { ...proposed, title: '測試標記目標體重' } : proposed
    )
    const env = {
      DB: localD1(sql),
      JWT_SECRET: secret,
      JWT_ISSUER: 'test',
      CACHE: {
        get: async (k: string) => cache.get(k) ?? null,
        put: async (k: string, v: unknown) => cache.set(k, v),
        delete: async (k: string) => cache.delete(k),
      },
      AGENT_STORAGE: { get: async () => null },
      AI: { run },
    } as unknown as Env
    const query = {
      query: '我想設定一個目標，今年挑戰 5.11b，請幫我起草' + (mixed ? '，也請說明訓練方式' : ''),
      session_id: 's',
      client_request_id: crypto.randomUUID(),
      supports_preview: true,
      locale,
    }
    const res = await aiRoutes.request(
      '/ask' + (stream ? '?stream=true' : ''),
      { method: 'POST', headers, body: JSON.stringify(query) },
      env,
      ctx as never
    )
    expect(res.status).toBe(200)
    const events = stream
      ? (await res.text())
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => JSON.parse(line.slice(5)))
      : []
    const response = stream ? events.find((e) => e.type === 'done') : (await res.json()).data
    const cards = stream
      ? events.filter((e) => e.type === 'draft').map((e) => e.draft)
      : response.drafts
    await Promise.all(tasks)
    const progress = events.filter((e) => e.type === 'progress' && e.tool === 'draft_goal_change')
    for (const event of progress) expect(event.input).toBeUndefined()
    if (unsafe) {
      expect(response.safety).toBeTruthy()
      expect(cards ?? []).toHaveLength(0)
      expect(sql.prepare('SELECT * FROM user_goals').all()).toEqual([])
      expect(sql.prepare('SELECT * FROM chat_messages').all()).toEqual([])
      const logs = sql.prepare('SELECT * FROM ai_query_logs').all()
      expect(logs).toHaveLength(1)
      const detail = await adminAiRoutes.request(
        '/logs/' + logs[0].id,
        { headers: { Authorization: 'Bearer ' + (await token('bob')) } },
        env
      )
      expect(detail.status).toBe(200)
      const log = (await detail.json()).data
      const rows = sql.prepare('SELECT * FROM goal_drafts').all()
      expect
        .soft(JSON.stringify([logs, log, response, events, Array.from(cache), rows]))
        .not.toContain('測試標記')
      expect
        .soft(log.pipeline_trace)
        .toMatchObject({ redacted: true, guard: { reason: 'weight_guard' } })
      expect.soft(Array.from(cache.keys()).filter((key) => key.startsWith('ai:ask:'))).toEqual([])
      expect(sql.prepare('SELECT rule_id FROM agent_safety_events').all()).toEqual([
        { rule_id: 'weight_guard' },
      ])
      if (unsafe === 'card') {
        expect.soft(rows).toMatchObject([{ status: 'discarded', recovery_id: null }])
        expect.soft(log.pipeline_trace.drafts).toMatchObject([{ delivery: 'blocked' }])
      }
      return
    }
    if (failure) {
      if (stream)
        expect(progress).toContainEqual(expect.objectContaining({ status: 'done', is_error: true }))
      expect(cards ?? []).toHaveLength(0)
      expect(sql.prepare('SELECT * FROM goal_drafts').all()).toEqual([])
      expect(sql.prepare('SELECT * FROM user_goals').all()).toEqual([])
      const detail = await adminAiRoutes.request(
        '/logs/' + response.query_id,
        { headers: { Authorization: 'Bearer ' + (await token('bob')) } },
        env
      )
      expect(detail.status).toBe(200)
      const log = (await detail.json()).data
      expect(
        JSON.stringify([
          log,
          events,
          response,
          [...cache],
          sql.prepare('SELECT * FROM chat_messages').all(),
        ])
      ).not.toContain('PRIVATE')
      expect(log.pipeline_trace.turn_traces[0].tools).toMatchObject([
        { name: 'draft_goal_change', outcome: failure === 'storage' ? 'error' : 'rejected' },
      ])
      return
    }
    if (leak) {
      expect(response.answer).toBeTruthy()
      expect(cards ?? []).toHaveLength(0)
      expect(sql.prepare('SELECT * FROM goal_drafts').all()).toEqual([])
      expect(sql.prepare('SELECT * FROM user_goals').all()).toEqual([])
      expect(
        JSON.stringify([
          events,
          response,
          [...cache],
          sql.prepare('SELECT * FROM chat_messages').all(),
          sql.prepare('SELECT response FROM ai_query_logs').all(),
        ])
      ).not.toMatch(/PRIVATE_ARGS|draft_goal_change/)
      const log = sql.prepare('SELECT pipeline_trace FROM ai_query_logs').get()
      expect(String(log?.pipeline_trace)).not.toContain('PRIVATE_ARGS')
      expect(JSON.parse(String(log?.pipeline_trace)).guard?.reason).toBe('tool_call_leak')
      if (stream)
        expect(
          events
            .filter((e) => e.type === 'token')
            .map((e) => e.token)
            .join('')
        ).toBe(response.answer)
      return
    }
    expect(cards).toHaveLength(1)
    expect(response.answer).toBe(notice)
    if (stream) {
      expect(
        events
          .filter((e) => e.type === 'token')
          .map((e) => e.token)
          .join('')
      ).toBe(notice)
    }
    const card = goalDraftCardSchema.parse(cards[0])
    expect(card.payload).toEqual(proposed)
    expect(sql.prepare('SELECT * FROM user_goals').all()).toEqual([])
    const path = '/logs/' + response.query_id
    const detail = async () => {
      const res = await adminAiRoutes.request(
        path,
        { headers: { Authorization: 'Bearer ' + (await token('bob')) } },
        env
      )
      expect(res.status).toBe(200)
      return (await res.json()).data
    }
    expect((await adminAiRoutes.request(path, { headers }, env)).status).toBe(403)
    const quota = () =>
      sql
        .prepare("SELECT daily_ai_used,daily_token_used FROM user_ranks WHERE user_id='alice'")
        .get()
    const charged = quota()
    expect(charged).toEqual({ daily_ai_used: 1, daily_token_used: mixed ? 460 : 230 })
    const log = await detail()
    expect(run.mock.calls.filter(([name]) => !name.includes('qwen3-30b'))).toHaveLength(
      mixed ? 2 : 1
    )
    expect(log.pipeline_trace.turn_traces).toHaveLength(mixed ? 2 : 1)
    if (!mixed) expect(log.pipeline_trace.guard ?? null).toBeNull()
    expect(log.query).toBe('[redacted]')
    expect(log.response).toBe('[redacted]')
    expect(log.pipeline_trace).toMatchObject({
      strategy: 'agent',
      redacted: true,
      routing: { path: 'loop' },
      drafts: [{ draft_id: card.id, delivery: 'queued' }],
      draft_history: [{ action: 'create', status: 'pending', edit_summary: null }],
    })
    expect(log.pipeline_trace.turn_traces[0].tools).toMatchObject([
      { name: 'draft_goal_change', outcome: 'success' },
    ])
    const messages = sql.prepare('SELECT * FROM chat_messages ORDER BY rowid').all()
    expect(messages).toMatchObject([
      { role: 'user', content: query.query },
      { role: 'assistant', query_id: response.query_id, content: response.answer },
    ])
    const change = async (action: string, body: unknown) => {
      const result = await goalsRoutes.request(
        '/drafts/' + card.id + '/' + action,
        { method: 'POST', headers, body: JSON.stringify(body) },
        env
      )
      expect(result.status).toBe(200)
      return (await result.json()).data
    }
    const { undo_token } = await change('confirm', {
      approval_token: card.approval_token,
      payload: { ...proposed, target: '5.11c' },
    })
    expect(sql.prepare('SELECT target FROM user_goals').all()).toMatchObject([{ target: '5.11c' }])
    const confirmed = (await detail()).pipeline_trace.draft_history[0]
    expect(confirmed).toMatchObject({
      status: 'confirmed',
      action: 'create',
      confirmed_at: expect.any(String),
      edit_summary: { changed_fields: ['target'], editable_count: 5 },
    })
    expect(JSON.stringify(confirmed)).not.toContain('5.11c')
    expect(JSON.stringify(confirmed)).not.toContain(proposed.title)
    await change('undo', { undo_token })
    const undone = (await detail()).pipeline_trace.draft_history[0]
    expect(undone).toMatchObject({
      status: 'undone',
      confirmed_at: confirmed.confirmed_at,
      undone_at: expect.any(String),
      edit_summary: null,
    })
    expect(sql.prepare('SELECT * FROM user_goals').all()).toEqual([])
    expect(quota()).toEqual(charged)
    sql.exec("UPDATE goal_drafts SET undo_expires_at='2000-01-01T00:00:00.000Z'")
    await cleanupExpiredGoalDrafts(env.DB)
    expect(sql.prepare('SELECT * FROM goal_drafts').all()).toEqual([])
    expect((await detail()).pipeline_trace.draft_history).toEqual([undone])
    const stored = JSON.stringify([
      messages,
      sql.prepare('SELECT * FROM ai_query_logs').all(),
      [...cache],
      confirmed,
      undone,
      log,
      run.mock.calls,
    ])
    for (const value of [
      card.approval_token,
      undo_token,
      card.operation_id,
      query.client_request_id,
      'approval_token',
      'undo_token',
    ])
      expect(stored).not.toContain(value)
    expect(
      JSON.stringify([messages, sql.prepare('SELECT * FROM ai_query_logs').all(), [...cache], log])
    ).not.toContain(proposed.title)
    expect(network).not.toHaveBeenCalled()
  } finally {
    sql.close()
  }
})

it('管理員僅看到原查詢已接收且符合對應欄位、狀態與時間格式的摘要', async () => {
  const sql = database()
  try {
    const secret = crypto.randomUUID()
    const token = await new SignJWT({ sub: 'bob', role: 'admin' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('test')
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode(secret))
    const env = { DB: localD1(sql), JWT_SECRET: secret, JWT_ISSUER: 'test' } as Env
    const stamp = new Date().toISOString()
    const valid = {
      action: 'progress',
      status: 'confirmed',
      created_at: stamp,
      expires_at: stamp,
      confirmed_at: stamp,
      discarded_at: null,
      undone_at: null,
      edit_summary: { changed_fields: ['current_value'], editable_count: 1 },
    }
    const entries = [
      { ...valid, payload: 'PRIVATE', edit_summary: { ...valid.edit_summary, note: 'PRIVATE' } },
      { ...valid, created_at: 'PRIVATE' },
      { ...valid, status: 'undone' },
      { ...valid, edit_summary: { changed_fields: ['title'], editable_count: 1 } },
      { ...valid, edit_summary: { changed_fields: ['current_value'], editable_count: 5 } },
      { ...valid, edit_summary: { changed_fields: ['PRIVATE'], editable_count: 1 } },
      valid,
      valid,
    ]
    const ids = entries.map(() => crypto.randomUUID().replaceAll('-', ''))
    const drafts = ids.slice(0, -1).map((draft_id, index) => ({
      module: 'goals',
      draft_id,
      delivery: index === ids.length - 2 ? 'blocked' : 'queued',
    }))
    const draft_history = Object.fromEntries(entries.map((entry, index) => [ids[index], entry]))
    sql
      .prepare(
        "INSERT INTO ai_query_logs(id,user_id,query,pipeline_trace) VALUES ('log1','alice','test',?)"
      )
      .run(JSON.stringify({ strategy: 'agent', drafts, draft_history }))
    const response = await adminAiRoutes.request(
      '/logs/log1',
      { headers: { Authorization: 'Bearer ' + token } },
      env
    )
    expect(response.status).toBe(200)
    const detail = await response.json()
    expect(detail.data.pipeline_trace.draft_history).toEqual([{ draft_id: ids[0], ...valid }])
    expect(JSON.stringify(detail)).not.toContain('PRIVATE')
  } finally {
    sql.close()
  }
})

it.each([
  ['降權', "UPDATE users SET role='user' WHERE id='bob'"],
  ['停權', "UPDATE users SET is_active=0 WHERE id='bob'"],
  ['刪除', "DELETE FROM users WHERE id='bob'"],
])('管理員%s後仍在有效期的原權杖不能再讀取日誌', async (_action, revoke) => {
  const sql = database()
  try {
    sql.exec("INSERT INTO ai_query_logs(id,user_id,query) VALUES ('log1','alice','PRIVATE')")
    const secret = crypto.randomUUID()
    const token = await new SignJWT({ sub: 'bob', role: 'admin' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('test')
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode(secret))
    const env = { DB: localD1(sql), JWT_SECRET: secret, JWT_ISSUER: 'test' } as Env
    const request = (path: string) =>
      adminAiRoutes.request(path, { headers: { Authorization: 'Bearer ' + token } }, env)
    expect((await request('/logs/log1')).status).toBe(200)
    sql.exec(revoke)
    for (const path of ['/logs', '/logs/log1']) {
      const response = await request(path)
      expect(response.status).toBe(403)
      const result = await response.json()
      expect(result).toMatchObject({ success: false, error: 'Forbidden' })
      expect(result).not.toHaveProperty('data')
    }
  } finally {
    sql.close()
  }
})
