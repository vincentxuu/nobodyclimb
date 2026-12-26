/**
 * 從實際的 D1 資料庫產生 src/db/schema.sql（全量快照）。
 *
 * schema.sql 原本是手寫的，長期沒有跟著 migration 更新，落後了幾十張表。
 * 這支腳本讀 sqlite_master（唯讀），把表、索引、觸發器的 CREATE 語句整理成可重複執行的快照
 * （一律加上 IF NOT EXISTS），讓全新環境用 `pnpm db:migrate` 建出與線上相同的結構。
 *
 * 用 preview 當來源：preview 重建時會重跑所有 migration，結構最完整；
 * production 曾用不含索引的備份還原過，少了部分索引（見 migrations/0085）。
 *
 * 用法（在 backend/ 執行）：
 *   node scripts/dump-schema.mjs                        # 查 preview，寫入 src/db/schema.sql
 *   node scripts/dump-schema.mjs --from-json dump.json  # 讀已匯出的 sqlite_master 查詢結果
 *   node scripts/dump-schema.mjs --stdout               # 只輸出，不寫檔
 *
 * `wrangler d1 export` 遇到 FTS5 虛擬表會失敗，所以改查 sqlite_master。
 */

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUTPUT = join(BACKEND_DIR, 'src/db/schema.sql')
const QUERY =
  "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type DESC, name"

const args = process.argv.slice(2)
const fromJson = args.includes('--from-json') ? args[args.indexOf('--from-json') + 1] : null
const toStdout = args.includes('--stdout')

function fetchRows() {
  const raw = fromJson
    ? readFileSync(fromJson, 'utf8')
    : execFileSync(
        'wrangler',
        ['d1', 'execute', 'nobodyclimb-db-preview', '--env', 'preview', '--remote', '--json', '--command', QUERY],
        { cwd: BACKEND_DIR, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
      )
  return JSON.parse(raw)[0].results
}

// 系統表、Cloudflare 內部表、wrangler 的 migration 紀錄表不放進快照
const isInternal = (name) =>
  name.startsWith('sqlite_') || name.startsWith('_cf_') || name === 'd1_migrations'

function withIfNotExists(sql) {
  return sql
    .trim()
    .replace(
      /^CREATE\s+(UNIQUE\s+INDEX|INDEX|VIRTUAL\s+TABLE|TABLE|TRIGGER)\s+(?!IF\s+NOT\s+EXISTS)/i,
      (_, kind) => `CREATE ${kind.toUpperCase().replace(/\s+/g, ' ')} IF NOT EXISTS `
    )
    .replace(/;?\s*$/, ';')
}

const rows = fetchRows().filter((r) => !isInternal(r.name))

// FTS5 虛擬表會自動建立 <name>_data、<name>_idx 等影子表，快照只保留虛擬表本身
const virtualTables = rows
  .filter((r) => r.type === 'table' && /^CREATE\s+VIRTUAL\s+TABLE/i.test(r.sql))
  .map((r) => r.name)
const isShadow = (name) =>
  virtualTables.some((v) => name.startsWith(`${v}_`) && /_(data|idx|docsize|config|content)$/.test(name))

const tables = rows
  .filter((r) => r.type === 'table' && !isShadow(r.name) && !virtualTables.includes(r.name))
  .sort((a, b) => a.name.localeCompare(b.name))
const byTable = (type, table) =>
  rows
    .filter((r) => r.type === type && r.tbl_name === table)
    .sort((a, b) => a.name.localeCompare(b.name))

const out = [
  '-- NobodyClimb Database Schema for Cloudflare D1',
  '-- 全量快照：由 backend/scripts/dump-schema.mjs 從 preview 資料庫產生，請勿手動編輯。',
  '-- 改結構時：新增 backend/migrations/NNNN_*.sql，套用到 preview 後重新執行腳本更新本檔。',
  '',
]
for (const table of tables) {
  out.push(withIfNotExists(table.sql))
  for (const index of byTable('index', table.name)) out.push(withIfNotExists(index.sql))
  for (const trigger of byTable('trigger', table.name)) out.push(withIfNotExists(trigger.sql))
  out.push('')
}
for (const name of virtualTables) {
  out.push(withIfNotExists(rows.find((r) => r.name === name).sql))
  for (const trigger of byTable('trigger', name)) out.push(withIfNotExists(trigger.sql))
  out.push('')
}

const schema = `${out.join('\n').trimEnd()}\n`
if (toStdout) {
  process.stdout.write(schema)
} else {
  writeFileSync(OUTPUT, schema)
  const indexCount = rows.filter((r) => r.type === 'index').length
  console.log(
    `✅ 已寫入 ${OUTPUT}：${tables.length} 張表、${virtualTables.length} 張虛擬表、${indexCount} 個索引`
  )
}
