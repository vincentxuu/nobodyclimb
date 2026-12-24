import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { routeHistory } from '../route-history'

function fixture() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`
    CREATE TABLE chat_sessions (id TEXT PRIMARY KEY, user_id TEXT);
    CREATE TABLE chat_messages (session_id TEXT, role TEXT, content TEXT, sources TEXT, created_at INTEGER);
    INSERT INTO chat_sessions VALUES ('here','owner'),('elsewhere','owner'),('private','other');
    INSERT INTO chat_messages VALUES
      ('private','assistant','私人回答',NULL,1),
      ('elsewhere','assistant','其他分頁',NULL,1),
      ('here','user','推薦龍洞 5.11 運攀',NULL,1),
      ('here','assistant','[第一條](/crag/ld/route/one)',NULL,1);
  `)
  const db = {
    prepare: (sql: string) => ({
      bind: (...args: string[]) => ({
        all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
      }),
    }),
  } as unknown as D1Database
  const append = (content: string, sources: string | null = null) => {
    sqlite.prepare("INSERT INTO chat_messages VALUES ('here','user','換一批',NULL,2)").run()
    sqlite
      .prepare("INSERT INTO chat_messages VALUES ('here','assistant',?,?,2)")
      .run(content, sources)
  }
  return { db, append, sqlite }
}

const request = { query: '換一批', session_id: 'here' }
const initial = [
  { role: 'user', content: '推薦龍洞 5.11 運攀' },
  { role: 'assistant', content: '[第一條](/crag/ld/route/one)' },
]

describe('換批對話歷史', () => {
  it('只讀本人本次對話，同秒依寫入順序保留超過模型視窗的歷史', async () => {
    const { db, append } = fixture()
    for (let i = 0; i < 6; i++) append(`第 ${i} 批`)
    const messages = await routeHistory(db, request, 'owner')
    expect(messages).toHaveLength(14)
    expect(messages.slice(0, 2)).toEqual(initial)
    expect(messages.at(-1)?.content).toBe('第 5 批')
    expect(await routeHistory(db, { ...request, session_id: 'private' }, 'owner')).toEqual([])
  })

  it('重生時排除待取代的問答，正常追問即使字句相同也保留前輪', async () => {
    const { db, append, sqlite } = fixture()
    append('舊回答')
    expect(await routeHistory(db, { ...request, regenerate: true }, 'owner')).toEqual(initial)
    sqlite.exec("INSERT INTO chat_messages VALUES ('here','user','換一批',NULL,3)")
    const messages = await routeHistory(db, request, 'owner')
    expect(messages).toHaveLength(4)
    expect(messages.at(-1)?.content).toBe('舊回答')
  })

  it('以同則回答實際提及的唯一名稱補連結，忽略同名、未顯示與破損來源', async () => {
    const { db, append } = fixture()
    const route = (title: string, id: string) => ({
      type: 'route',
      title,
      id: 'doc',
      url: `/crag/ld/route/${id}`,
    })
    append(
      '推薦藍天與夕陽',
      JSON.stringify([
        route('藍天', 'sky'),
        route('夕陽', 'a'),
        route('夕陽', 'b'),
        route('岩壁', 'unused'),
      ])
    )
    append('缺少來源', '{')
    append('[岩壁](/crag/ld/route/wall) 可看到夕陽', JSON.stringify([route('夕陽', 'unused')]))
    const messages = await routeHistory(db, request, 'owner')
    expect(messages[3].content).toBe('推薦[藍天](/crag/ld/route/sky)與夕陽')
    expect(messages[5].content).toBe('缺少來源')
    expect(messages[7].content).toBe('[岩壁](/crag/ld/route/wall) 可看到夕陽')
  })

  it('無登入、無 session 或讀取失敗時使用請求的歷史', async () => {
    const { db, sqlite } = fixture()
    const chat_history = [{ role: 'user' as const, content: '近期問題' }]
    const req = { ...request, chat_history }
    expect(await routeHistory(db, req, null)).toEqual(chat_history)
    expect(await routeHistory(db, { ...req, session_id: undefined }, 'owner')).toEqual(chat_history)
    sqlite.close()
    expect(await routeHistory(db, req, 'owner')).toEqual(chat_history)
  })
})
