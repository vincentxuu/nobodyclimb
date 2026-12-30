import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

// 保留實際 SQL 和受影響列數，整批在同一個 SQLite 交易內執行以模擬 D1 batch。
export function localD1(sqlite: DatabaseSync): D1Database {
  function prepare(sql: string, args: SQLInputValue[] = []) {
    const stmt = sqlite.prepare(sql)
    function execute() {
      const results = stmt.all(...args)
      const meta = sqlite.prepare('SELECT changes() AS changes').get()
      return { success: true, results, meta }
    }
    return {
      bind: (...values: SQLInputValue[]) => prepare(sql, values),
      first: async () => stmt.get(...args) ?? null,
      run: async () => execute(),
      all: async () => execute(),
      execute,
    }
  }
  return {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) {
      sqlite.exec('BEGIN')
      try {
        const results = statements.map((statement) => statement.execute())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  } as unknown as D1Database
}
