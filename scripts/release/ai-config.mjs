#!/usr/bin/env node
// D1 ai_config 快照／比較／還原（流程見 docs/release-process.md「ai_config 與模型變更」）
//
//   snapshot  唯讀：SELECT 整張 ai_config 存成 JSON（預設 backups/ai-config/，已被 .gitignore 排除）
//   diff      比較兩份快照，輸出可貼進 CHANGELOG 的 before → after 清單
//   restore   用快照產生還原 SQL；預設只印出來，加 --apply 才寫入，寫入前會先自動快照一次
//
// 用法：
//   node scripts/release/ai-config.mjs snapshot --env production [--out file.json] [--label before-model-switch]
//   node scripts/release/ai-config.mjs diff <before.json> <after.json>
//   node scripts/release/ai-config.mjs restore <snapshot.json> --env production [--keys llm_model,simple_model] [--apply]
//
// 安全設計：
//   - snapshot / diff 不寫資料庫
//   - restore 只 UPSERT 快照裡有、且值不同的 key；快照沒有的 key 只列出不刪除
//   - 未加 --apply 時完全不寫入；--env 必填，避免誤打到 production
//   - WRANGLER 環境變數可換掉 wrangler 指令（測試用），預設 `npx wrangler`
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const BACKEND = resolve(root, 'backend')
const DATABASES = { production: 'nobodyclimb-db', preview: 'nobodyclimb-db-preview' }

/** SQL 字串常值（單引號加倍） */
export const sqlString = (value) => `'${String(value).replaceAll("'", "''")}'`

/** 比較兩份設定（key → value），回傳 changed / added / removed */
export function diffConfig(before, after) {
  const changed = []
  const added = []
  const removed = []
  for (const key of Object.keys(after).sort()) {
    if (!(key in before)) added.push(key)
    else if (before[key] !== after[key]) changed.push(key)
  }
  for (const key of Object.keys(before).sort()) if (!(key in after)) removed.push(key)
  return { changed, added, removed }
}

/** 產生把 current 還原成 snapshot 的 SQL；keys 有值時只還原這些 key */
export function restoreSql(snapshot, current, keys = null) {
  const wanted = keys ? new Set(keys) : null
  const statements = []
  const comments = []
  for (const key of Object.keys(snapshot).sort()) {
    if (wanted && !wanted.has(key)) continue
    if (current[key] === snapshot[key]) continue
    statements.push(
      `INSERT INTO ai_config (key, value, updated_at) VALUES (${sqlString(key)}, ${sqlString(snapshot[key])}, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP;`
    )
  }
  for (const key of Object.keys(current).sort()) {
    if (wanted && !wanted.has(key)) continue
    if (!(key in snapshot)) {
      comments.push(
        `-- 快照沒有 ${key}（目前值 ${JSON.stringify(current[key]).slice(0, 80)}），不自動刪除`
      )
    }
  }
  if (wanted) {
    for (const key of wanted) {
      if (!(key in snapshot) && !(key in current))
        comments.push(`-- ${key} 在快照與目前設定都不存在`)
    }
  }
  return { statements, comments }
}

const shorten = (v) => {
  const s = JSON.stringify(v) ?? 'undefined'
  return s.length > 120 ? `${s.slice(0, 117)}…` : s
}

/** diff 結果轉成 markdown 清單 */
export function diffMarkdown(before, after) {
  const { changed, added, removed } = diffConfig(before, after)
  const lines = []
  for (const k of changed) lines.push(`- \`${k}\`: ${shorten(before[k])} → ${shorten(after[k])}`)
  for (const k of added) lines.push(`- \`${k}\`（新增）: ${shorten(after[k])}`)
  for (const k of removed) lines.push(`- \`${k}\`（移除）: 原為 ${shorten(before[k])}`)
  return lines.length ? lines.join('\n') : '- 無差異'
}

function wrangler(args) {
  const [cmd, ...prefix] = (process.env.WRANGLER || 'npx wrangler').split(' ')
  return execFileSync(cmd, [...prefix, ...args], {
    cwd: BACKEND,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  })
}

function resolveEnv(env) {
  if (!DATABASES[env]) throw new Error('--env 必填，只能是 production 或 preview')
  return { env, database: DATABASES[env] }
}

/** 唯讀查詢整張 ai_config */
function readConfig(env) {
  const { database } = resolveEnv(env)
  const out = wrangler([
    'd1',
    'execute',
    database,
    '--remote',
    '--env',
    env,
    '--config',
    'wrangler.toml',
    '--json',
    '--command',
    'SELECT key, value, updated_at FROM ai_config ORDER BY key',
  ])
  const parsed = JSON.parse(out.slice(out.indexOf('[')))
  const rows = parsed[0]?.results
  if (!Array.isArray(rows)) throw new Error(`wrangler 回傳格式不符：${out.slice(0, 200)}`)
  return rows
}

const toMap = (rows) => Object.fromEntries(rows.map((r) => [r.key, r.value]))

function loadSnapshot(file) {
  const data = JSON.parse(readFileSync(file, 'utf8'))
  if (!data || typeof data.config !== 'object') throw new Error(`${file} 不是 ai-config 快照`)
  return data
}

function takeSnapshot(env, { out, label } = {}) {
  const rows = readConfig(env)
  const takenAt = new Date().toISOString()
  const file =
    out ||
    resolve(
      root,
      'backups/ai-config',
      `${env}-${takenAt.replace(/[:.]/g, '-')}${label ? `-${label}` : ''}.json`
    )
  mkdirSync(dirname(file), { recursive: true })
  const snapshot = {
    env,
    database: DATABASES[env],
    taken_at: takenAt,
    label: label ?? null,
    config: toMap(rows),
    updated_at: Object.fromEntries(rows.map((r) => [r.key, r.updated_at])),
  }
  writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`)
  return { file, snapshot }
}

function parseFlags(argv) {
  const flags = {}
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--apply') flags.apply = true
    else if (a.startsWith('--')) flags[a.slice(2)] = argv[++i]
    else positional.push(a)
  }
  return { flags, positional }
}

function main() {
  const [command, ...rest] = process.argv.slice(2)
  const { flags, positional } = parseFlags(rest)

  if (command === 'snapshot') {
    const { file, snapshot } = takeSnapshot(resolveEnv(flags.env).env, flags)
    console.log(`已儲存 ${Object.keys(snapshot.config).length} 個 key 的快照：${file}`)
    return
  }

  if (command === 'diff') {
    if (positional.length !== 2)
      throw new Error('用法：ai-config.mjs diff <before.json> <after.json>')
    const [a, b] = positional.map(loadSnapshot)
    console.log(`ai_config（${a.env}）${a.taken_at} → ${b.taken_at}\n`)
    console.log(diffMarkdown(a.config, b.config))
    return
  }

  if (command === 'restore') {
    if (positional.length !== 1)
      throw new Error(
        '用法：ai-config.mjs restore <snapshot.json> --env <env> [--keys a,b] [--apply]'
      )
    const { env } = resolveEnv(flags.env)
    const snap = loadSnapshot(positional[0])
    if (snap.env !== env) throw new Error(`快照來自 ${snap.env}，與 --env ${env} 不同`)
    const keys = flags.keys
      ? flags.keys
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean)
      : null
    const current = toMap(readConfig(env))
    const { statements, comments } = restoreSql(snap.config, current, keys)

    console.log(`-- 還原 ${env} ai_config 到 ${snap.taken_at} 的快照（${positional[0]}）`)
    console.log('-- 目前 → 還原後：')
    const target = { ...current }
    for (const k of Object.keys(snap.config))
      if (!keys || keys.includes(k)) target[k] = snap.config[k]
    for (const line of diffMarkdown(current, target).split('\n')) console.log(`--   ${line}`)
    for (const c of comments) console.log(c)
    console.log(statements.join('\n') || '-- 沒有需要還原的 key')

    if (!flags.apply) {
      console.log('\n-- 只印出 SQL，未寫入。確認無誤後加上 --apply 執行。')
      return
    }
    if (statements.length === 0) return

    const backup = takeSnapshot(env, { label: 'pre-restore' })
    console.error(`\n已先備份目前設定：${backup.file}`)
    const dir = mkdtempSync(join(tmpdir(), 'ai-config-restore-'))
    const sqlFile = join(dir, 'restore.sql')
    writeFileSync(sqlFile, `${statements.join('\n')}\n`)
    try {
      wrangler([
        'd1',
        'execute',
        DATABASES[env],
        '--remote',
        '--env',
        env,
        '--config',
        'wrangler.toml',
        '--file',
        sqlFile,
        '--yes',
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    const after = toMap(readConfig(env))
    const mismatch = Object.keys(snap.config).filter(
      (k) => (!keys || keys.includes(k)) && after[k] !== snap.config[k]
    )
    if (mismatch.length) throw new Error(`寫入後仍不一致：${mismatch.join(', ')}`)
    console.error(`已還原 ${statements.length} 個 key，並確認與快照一致。`)
    return
  }

  throw new Error('用法：ai-config.mjs <snapshot|diff|restore> …（見檔案開頭說明）')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
