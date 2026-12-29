import { readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getMemoriesSummary, getUserMemories, upsertMemory } from '../../repositories/memory'
import { memoryTurn } from '../../services/domain/memory'
import type { Env } from '../../types'
import { aiRoutes } from '../ai'

let sqlite: DatabaseSync
let db: D1Database
const key = 'preferred_transport'
const query = '我偏好開車'
const old = '2020-01-01T00:00:00.000Z'
const recent = '2021-01-01T00:00:00.000Z'

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`PRAGMA foreign_keys = ON;
 CREATE TABLE users(id TEXT PRIMARY KEY,is_active INTEGER DEFAULT 1,last_active_at TEXT);
 INSERT INTO users(id) VALUES ('alice'),('bob');
 CREATE TABLE chat_sessions(id TEXT PRIMARY KEY,user_id TEXT);
 INSERT INTO chat_sessions VALUES ('a','alice'),('b','bob');
 CREATE TABLE chat_messages(id TEXT PRIMARY KEY,session_id TEXT,role TEXT,content TEXT);
 INSERT INTO chat_messages VALUES ('m','a','user','我偏好開車'),('n','a','user','我喜歡搭車'),('x','b','user','我偏好開車'),('bot','a','assistant','我偏好開車');
`)
  sqlite.exec(
    readFileSync(new URL('../../../migrations/0051_ai_user_memory.sql', import.meta.url), 'utf8')
  )
  sqlite.exec(
    readFileSync(
      new URL('../../../migrations/0094_memory_corrections.sql', import.meta.url),
      'utf8'
    )
  )
  db = {
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql)
      return {
        bind(...args: SQLInputValue[]) {
          return {
            run: async () => stmt.run(...args),
            first: async () => stmt.get(...args) ?? null,
            all: async () => ({ results: stmt.all(...args) }),
          }
        },
      }
    },
  } as unknown as D1Database
})
afterEach(() => sqlite.close())

it('新建與由 0051 升級至 0094 的記憶資料表有相同欄位順序、預設值、外鍵與索引', () => {
  const fresh = new DatabaseSync(':memory:')
  try {
    fresh.exec(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'))
    for (const table of ['user_ai_memory', 'ai_memory_changes', 'ai_memory_deletions']) {
      for (const check of ['table_info', 'foreign_key_list', 'index_list']) {
        const query = `PRAGMA ${check}(${table})`
        const migrated = sqlite.prepare(query).all()
        expect(fresh.prepare(query).all()).toEqual(migrated)
        if (check === 'index_list') {
          for (const { name } of migrated) {
            const details = 'SELECT * FROM pragma_index_xinfo(?) ORDER BY seqno'
            expect(fresh.prepare(details).all(name)).toEqual(sqlite.prepare(details).all(name))
          }
        }
      }
    }
  } finally {
    fresh.close()
  }
})

async function request(method: string, path: string, body?: unknown, user = 'alice') {
  const secret = 'local-only'
  const token = await new SignJWT({ sub: user })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('test')
    .sign(new TextEncoder().encode(secret))
  return aiRoutes.request(
    '/memory' + path,
    {
      method,
      headers: { Authorization: user ? 'Bearer ' + token : '', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    { DB: db, JWT_SECRET: secret, JWT_ISSUER: 'test' } as Env
  )
}
async function seed() {
  await upsertMemory('alice', key, 'preference', '開車', db, {
    messageId: 'm',
    query,
    observedAt: old,
  })
  return (await getUserMemories('alice', db))[0]
}
function change(id: string, content = '公車', revision = 1, user = 'alice') {
  return request('PUT', '/' + id, { expected_user_id: user, revision, content }, user)
}
describe('記憶修正與來源', () => {
  it('來源限制在自己的原始自述，拒絕跨帳號與過期版本，手動修改後不再誤指舊來源', async () => {
    const { id } = await seed()
    const read = (user = 'alice', revision = 1) =>
      request(
        'GET',
        '/' + id + '/source?revision=' + revision + '&expected_user_id=' + user,
        undefined,
        user
      )
    expect(await (await read()).json()).toEqual({
      success: true,
      data: { user_id: 'alice', message_id: 'm', content: query },
    })
    expect((await read('bob')).status).toBe(404)
    expect((await read('alice', 2)).status).toBe(409)
    sqlite.exec("UPDATE user_ai_memory SET source_message_id='x'")
    expect((await read()).status).toBe(404)
    await change(id)
    expect((await read('alice', 2)).status).toBe(404)
  })
  it('先驗證來源歸屬與角色，依陳述時間更新，同一訊息不重複寫', async () => {
    for (const messageId of ['bot', 'x', 'n', 'deleted'])
      await upsertMemory('alice', key, 'preference', '開車', db, {
        messageId,
        query,
        observedAt: old,
      })
    expect(await getUserMemories('alice', db)).toEqual([])
    await seed()
    for (let i = 0; i < 2; i++)
      await upsertMemory('alice', key, 'preference', '搭車', db, {
        messageId: 'n',
        query: '我喜歡搭車',
        observedAt: recent,
      })
    expect(await seed()).toMatchObject({ revision: 2, source_message_id: 'n', content: '搭車' })
    sqlite.exec("DELETE FROM chat_messages WHERE id='n'")
    expect((await getUserMemories('alice', db))[0].source_message_id).toBeNull()
  })
  it('只允許本人修改，切換帳號或舊版本不能寫入，手動值優先', async () => {
    const { id } = await seed()
    expect((await request('GET', '', undefined, '')).status).toBe(401)
    const other = await request('GET', '', undefined, 'bob')
    expect(other.headers.get('Cache-Control')).toContain('no-store')
    expect(await other.json()).toEqual({ success: true, data: [] })
    expect((await change(id, '公車', 1, 'bob')).status).toBe(404)
    expect(
      (
        await request(
          'PUT',
          '/' + id,
          { expected_user_id: 'alice', revision: 1, content: '搭車' },
          'bob'
        )
      ).status
    ).toBe(409)
    const result = await change(id)
    expect(result.status).toBe(200)
    expect(await result.json()).toMatchObject({
      success: true,
      data: { revision: 2, source: 'manual', content: '公車', source_message_id: null },
    })
    expect((await change(id, '捷運')).status).toBe(409)
    await upsertMemory('alice', key, 'preference', '搭車', db, {
      messageId: 'n',
      query: '我喜歡搭車',
      observedAt: recent,
    })
    expect(await getMemoriesSummary('alice', db)).toBe('preferred_transport：公車')
    expect(sqlite.prepare('SELECT revision,source FROM ai_memory_changes').all()).toEqual([
      { revision: 2, source: 'manual' },
    ])
    const remove = (revision: number, user = 'alice') =>
      request(
        'DELETE',
        '/' + id + '?revision=' + revision + '&expected_user_id=' + user,
        undefined,
        user
      )
    expect((await remove(1)).status).toBe(409)
    expect((await remove(2, 'bob')).status).toBe(409)
    expect((await remove(2)).status).toBe(204)
    await seed()
    expect(await getMemoriesSummary('alice', db)).toBeNull()
    expect(sqlite.prepare('SELECT * FROM ai_memory_changes').all()).toEqual([])
  })
  it.each([
    '',
    ' ',
    '我住台北',
    '復健',
    '嚴重過敏',
    '70kg',
    'a\nb',
    'x'.repeat(101),
  ])('拒絕無效修正 %s', async (content) => {
    const { id } = await seed()
    expect((await change(id, content)).status).toBe(400)
    expect((await getUserMemories('alice', db))[0].revision).toBe(1)
  })
  it.each([true, false])('存檔與引擎先後順序 %s，重複登記只抽一次', async (first) => {
    const tasks: Promise<void>[] = []
    const run = vi.fn(async () => ({
      response: JSON.stringify([
        { memory_key: key, content: '開車' },
        { memory_key: 'preferred_style', content: '抱石' },
      ]),
    }))
    const turn = memoryTurn({ DB: db, AI: { run } } as unknown as Env, 'alice', query, old, (t) =>
      tasks.push(t)
    )
    if (first) turn.saved('m')
    else turn.requestMemoryExtraction()
    expect(run).not.toHaveBeenCalled()
    turn.saved('m')
    turn.requestMemoryExtraction()
    turn.requestMemoryExtraction()
    await Promise.all(tasks)
    expect(run).toHaveBeenCalledTimes(1)
    expect(await getMemoriesSummary('alice', db)).toBe('preferred_transport：開車')
  })
})

describe('私人資料不進記憶，舊資料仍可由本人刪除', () => {
  it.each([
    'current_location',
    'pain_log',
    'injury_summary',
    'rehab_log',
    'reflection',
    'unknown',
    'constructor',
  ])('舊欄位 %s 不能提供給模型', async (memoryKey) => {
    const { id } = await seed()
    sqlite.prepare('UPDATE user_ai_memory SET memory_key=? WHERE id=?').run(memoryKey, id)
    expect((await getUserMemories('alice', db))[0]).toMatchObject({ id, editable: false })
    expect(await getMemoriesSummary('alice', db)).toBeNull()
    expect((await change(id)).status).toBe(400)
    expect(
      (await request('DELETE', '/' + id + '?revision=1&expected_user_id=bob', undefined, 'bob'))
        .status
    ).toBe(409)
    expect((await request('DELETE', '/' + id + '?revision=1&expected_user_id=alice')).status).toBe(
      204
    )
    expect(await getUserMemories('alice', db)).toEqual([])
  })
  it.each([
    ['current_location', '台北', query],
    [key, '開車', '我在復健，偏好開車'],
    [key, '目前位置：岩場', query],
    [key, '재활 중', query],
    [key, 'I’m currently at the gym', query],
    [key, 'recovery_id: fixture', query],
  ])('寫入層拒絕敏感來源、內容或未支援的種類 %s %s %s', async (memoryKey, content, source) => {
    sqlite.prepare("UPDATE chat_messages SET content=? WHERE id='m'").run(source)
    await upsertMemory('alice', memoryKey, 'preference', content, db, {
      messageId: 'm',
      query: source,
      observedAt: old,
    })
    expect(await getUserMemories('alice', db)).toEqual([])
  })
  it.each([
    '私の現在位置は東京です',
    '현재 위치는 서울',
    '손목 통증',
    'I am currently in Taipei',
    '我正位於龍洞',
    '我最近在做物理治療',
    'recoveryId: fixture',
  ])('手動修正也不接受 %s', async (value) => {
    const { id } = await seed()
    expect((await change(id, value)).status).toBe(400)
    expect(await getMemoriesSummary('alice', db)).toBe('preferred_transport：開車')
  })
})
