// 僅限新建本機 D1。直接取用歷史 migration 的種子，避免複製另一套技能與權限設定。
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { 'persist-to': { type: 'string' } } })
const args = ['d1', 'execute', 'DB', '--local', '--json']
if (values['persist-to'] !== undefined) {
  if (!values['persist-to'].trim()) throw new Error('請提供本機 D1 儲存路徑')
  args.push('--persist-to', values['persist-to'])
}
function execute(...options) {
  const output = execFileSync('wrangler', [...args, ...options], { encoding: 'utf8' })
  const results = JSON.parse(output)
  if (!results.length || results.some((row) => !row.success)) throw new Error('本機 D1 執行失敗')
  return results.at(-1).results
}
const tables = execute(
  '--command',
  "SELECT 1 FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*' LIMIT 1"
)
if (tables.length) throw new Error('僅限空白本機資料庫，請用 --persist-to 指定新的資料夾')

function seed(file, start, end) {
  const sql = readFileSync(new URL(`../migrations/${file}.sql`, import.meta.url), 'utf8')
  const from = start ? sql.indexOf(start) : 0
  const to = end ? sql.indexOf(end, from) : sql.length
  if (from < 0 || to <= from) throw new Error(`找不到 ${file} 的種子資料`)
  return sql.slice(from, to)
}
const sql = [
  readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8'),
  "INSERT INTO ai_config(key,value) VALUES ('ai_mode','agent');",
  seed('0074_tools_layer', 'INSERT OR IGNORE INTO tools'),
  seed('0075_hooks', 'INSERT OR IGNORE INTO hooks'),
  seed('0076_skills', 'INSERT OR IGNORE INTO skill '),
  seed('0077_hook_upgrade', 'UPDATE hooks SET', 'CREATE TABLE IF NOT EXISTS hook_execution'),
  seed('0077_hook_upgrade', 'INSERT OR IGNORE INTO enablement'),
  seed('0079_output_guard_hooks'),
  seed('0080_manage_skill_tool'),
  seed('0088_split_goal_tools'),
  seed('0090_agent_skill_tools'),
  'PRAGMA foreign_key_check;',
].join('\n')
const dir = mkdtempSync(join(tmpdir(), 'nc-agent-'))
try {
  const path = join(dir, 'init.sql')
  writeFileSync(path, sql)
  if (execute('--file', path).length) throw new Error('本機 D1 外鍵檢查失敗')
  console.log('已建立本機 D1 並啟用攀岩助理')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
