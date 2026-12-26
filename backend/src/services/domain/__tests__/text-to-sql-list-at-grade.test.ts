import { describe, expect, it } from 'vitest'
import { TextToSqlService } from '../text-to-sql'

// 只記錄 SQL 與 bind 參數的假 D1
function captureDb() {
  const calls: Array<{ sql: string; binds: unknown[] }> = []
  const db = {
    prepare(sql: string) {
      return {
        bind(...binds: unknown[]) {
          calls.push({ sql, binds })
          return { all: async () => ({ results: [] }) }
        },
      }
    },
  } as unknown as D1Database
  return { db, calls }
}

describe('LIST_ROUTES_AT_GRADE：JOIN crags / areas 後欄位都要帶 r. 前綴', () => {
  // 原本 ORDER BY 用裸的 name，D1 回「ambiguous column name: name」，模板每次都失敗退回 RAG 重路徑
  it.each([
    ['5.10', 'r.grade LIKE ?', '5.10%'],
    ['5.11b', 'r.grade = ?', '5.11b'],
  ])('grade=%s', async (grade, condition, bind) => {
    const { db, calls } = captureDb()
    await new TextToSqlService(db).execute('LIST_ROUTES_AT_GRADE', { crag_id: 'longdong', grade })
    const { sql, binds } = calls[0]
    expect(sql).toContain(`AND ${condition}`)
    expect(sql).toContain('r.name ASC')
    expect(sql).not.toMatch(/[^.\w](name|grade) (ASC|DESC|LIKE|=)/)
    expect(binds.slice(0, 2)).toEqual(['longdong', bind])
  })
})
