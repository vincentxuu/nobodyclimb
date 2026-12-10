#!/usr/bin/env node
// 版本發布輔助工具（流程說明見 docs/release-process.md）
//
// 版本號採 CalVer：YYYY.M.N（tag 為 vYYYY.M.N），N 為當月第幾次發布（從 0 起算）。
//
// 用法：
//   node scripts/release/release.mjs next-version [--date 2026-12-08]
//   node scripts/release/release.mjs bump <version> [--date 2026-12-08] [--base origin/main]
//   node scripts/release/release.mjs notes <version>
//   node scripts/release/release.mjs pr-body <version> [--previous v2026.12.0] [--base origin/main] [--head HEAD]
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const CHANGELOG = resolve(root, 'CHANGELOG.md')
const PACKAGE_JSON = resolve(root, 'package.json')
const PR_TEMPLATE = resolve(root, '.github/RELEASE_PR_TEMPLATE.md')
const UNRELEASED_HEADING = '## [Unreleased]'
const VERSION_RE = /^(\d{4})\.(\d{1,2})\.(\d+)$/

const git = (...args) =>
  execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()

/** 台北時間的日期（YYYY-MM-DD） */
export function taipeiDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(now)
}

/** 依既有 tag 算出下一個版本：同年同月的 N 取最大值 + 1，沒有就是 0 */
export function nextVersion(tags, date) {
  const [year, month] = date.split('-').map(Number)
  let max = -1
  for (const tag of tags) {
    const m = VERSION_RE.exec(tag.replace(/^v/, ''))
    if (m && Number(m[1]) === year && Number(m[2]) === month) max = Math.max(max, Number(m[3]))
  }
  return `${year}.${month}.${max + 1}`
}

export function assertVersion(version) {
  if (!VERSION_RE.test(version)) {
    throw new Error(`版本號格式應為 YYYY.M.N（不補零、不加 v），收到：${version}`)
  }
  return version
}

/** commit 標題依 conventional commit 類型分組成 CHANGELOG 條目 */
export function entriesFromCommits(subjects) {
  const groups = { 新增: [], 修正: [], 其他: [] }
  for (const s of subjects) {
    const subject = s.trim()
    if (!subject || /^Merge (pull request|branch)/.test(subject)) continue
    if (/^chore\(release\)/.test(subject)) continue
    if (/^feat(\(|:|!)/.test(subject)) groups.新增.push(subject)
    else if (/^fix(\(|:|!)/.test(subject)) groups.修正.push(subject)
    else groups.其他.push(subject)
  }
  return Object.entries(groups)
    .filter(([, list]) => list.length > 0)
    .map(([title, list]) => `### ${title}\n\n${list.map((s) => `- ${s}`).join('\n')}`)
    .join('\n\n')
}

/** 把 Unreleased 內容搬到新版本段落；Unreleased 沒內容時用 commit 清單補上 */
export function bumpChangelog(text, version, date, fallbackEntries = '') {
  const start = text.indexOf(UNRELEASED_HEADING)
  if (start === -1) throw new Error(`CHANGELOG.md 找不到「${UNRELEASED_HEADING}」段落`)
  if (text.includes(`## [v${version}]`)) throw new Error(`CHANGELOG.md 已經有 v${version}`)
  const bodyStart = start + UNRELEASED_HEADING.length
  const nextHeading = text.indexOf('\n## ', bodyStart)
  const bodyEnd = nextHeading === -1 ? text.length : nextHeading
  // Unreleased 段落裡的 HTML 註解是給人看的說明，不搬進版本段落
  const body = text
    .slice(bodyStart, bodyEnd)
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim()
  const notes = body || fallbackEntries.trim() || '- 無使用者可見的變更'
  const comment = (text.slice(bodyStart, bodyEnd).match(/<!--[\s\S]*?-->/) ?? [''])[0]
  const unreleased = `${UNRELEASED_HEADING}\n\n${comment ? `${comment}\n\n` : ''}`
  return `${text.slice(0, start)}${unreleased}## [v${version}] - ${date}\n\n${notes}\n${text.slice(bodyEnd)}`
}

/** 取出某版本在 CHANGELOG 的內容 */
export function changelogSection(text, version) {
  const heading = `## [v${version.replace(/^v/, '')}]`
  const start = text.indexOf(heading)
  if (start === -1) return null
  const bodyStart = text.indexOf('\n', start) + 1
  const next = text.indexOf('\n## ', bodyStart)
  return text.slice(bodyStart, next === -1 ? text.length : next).trim()
}

/** 只改 version 欄位，保留 package.json 其他格式 */
export function bumpPackageJson(text, version) {
  const re = /("version"\s*:\s*")[^"]*(")/
  if (!re.test(text)) throw new Error('package.json 沒有 version 欄位')
  return text.replace(re, `$1${version}$2`)
}

/** 會讓舊版程式碼壞掉的 schema 變更（回滾程式碼後仍要能跑，需拆成兩次發布） */
export const DESTRUCTIVE_SQL =
  /\b(DROP\s+(TABLE|COLUMN|VIEW)|ALTER\s+TABLE\s+\S+\s+(DROP|RENAME))\b/i
/** 會覆寫既有資料的語句；碰到 ai_config 時會蓋掉 production 上手動調整過的設定 */
export const DATA_REWRITE_SQL =
  /\b(UPDATE\s+\S+\s+SET|DELETE\s+FROM|INSERT\s+OR\s+REPLACE|ON\s+CONFLICT\s*\([^)]*\)\s*DO\s+UPDATE)\b/i

/** 逐一檢查 migration 內容，回傳需要人看的警示 */
export function migrationWarnings(file, sql) {
  const code = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
  const warnings = []
  const destructive = DESTRUCTIVE_SQL.exec(code)
  if (destructive) {
    warnings.push(`- ⚠️ \`${file}\`：含 \`${destructive[0]}\`，回滾程式碼後舊版會壞，需拆成兩次發布`)
  }
  const rewrite = DATA_REWRITE_SQL.exec(code)
  if (rewrite) {
    const aiConfig = /\bai_config\b/i.test(code)
      ? '，且動到 ai_config，會覆寫 production 手動調整的值'
      : ''
    warnings.push(`- ⚠️ \`${file}\`：含 \`${rewrite[0]}\`${aiConfig}`)
  }
  return warnings
}

function listTags() {
  const out = git('tag', '--list', 'v*')
  return out ? out.split('\n') : []
}

function previousTag() {
  try {
    return git('describe', '--tags', '--abbrev=0', '--match', 'v*')
  } catch {
    return ''
  }
}

function commitSubjects(base, head) {
  const out = git('log', '--no-merges', '--pretty=%s', `${base}..${head}`)
  return out ? out.split('\n') : []
}

function migrationReport(base, head) {
  const files = git(
    'diff',
    '--name-only',
    '--diff-filter=AM',
    `${base}...${head}`,
    '--',
    'backend/migrations'
  )
    .split('\n')
    .filter((f) => f.endsWith('.sql'))
  if (files.length === 0) return { list: '- 無', destructive: '- 無' }
  const destructive = files.flatMap((f) => migrationWarnings(f, git('show', `${head}:${f}`)))
  return {
    list: files.map((f) => `- \`${f}\``).join('\n'),
    destructive: destructive.length ? destructive.join('\n') : '- 無',
  }
}

function parseFlags(argv) {
  const flags = {}
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--'))
      flags[argv[i].slice(2)] = argv[i + 1]?.startsWith('--') ? true : argv[++i]
    else positional.push(argv[i])
  }
  return { flags, positional }
}

function main() {
  const [command, ...rest] = process.argv.slice(2)
  const { flags, positional } = parseFlags(rest)
  const date = flags.date || taipeiDate()
  const base = flags.base || 'origin/main'
  const head = flags.head || 'HEAD'

  switch (command) {
    case 'next-version':
      console.log(nextVersion(listTags(), date))
      return
    case 'bump': {
      const version = assertVersion(positional[0] ?? '')
      const fallback = entriesFromCommits(commitSubjects(base, head))
      writeFileSync(
        CHANGELOG,
        bumpChangelog(readFileSync(CHANGELOG, 'utf8'), version, date, fallback)
      )
      writeFileSync(PACKAGE_JSON, bumpPackageJson(readFileSync(PACKAGE_JSON, 'utf8'), version))
      console.log(`已更新 package.json 與 CHANGELOG.md 為 v${version}`)
      return
    }
    case 'notes': {
      const version = (positional[0] ?? '').replace(/^v/, '')
      const section = changelogSection(readFileSync(CHANGELOG, 'utf8'), version)
      if (section === null) {
        console.error(`CHANGELOG.md 沒有 v${version} 段落`)
        process.exit(1)
      }
      console.log(section)
      return
    }
    case 'pr-body': {
      const version = assertVersion(positional[0] ?? '')
      const previous = flags.previous ?? previousTag()
      const migrations = migrationReport(base, head)
      const notes =
        changelogSection(readFileSync(CHANGELOG, 'utf8'), version) ?? '（CHANGELOG 尚無此版本段落）'
      const body = readFileSync(PR_TEMPLATE, 'utf8')
        .replaceAll('{{VERSION}}', `v${version}`)
        .replaceAll('{{PREVIOUS}}', previous || '（無，首次發布）')
        .replaceAll('{{NOTES}}', notes)
        .replaceAll('{{MIGRATIONS}}', migrations.list)
        .replaceAll('{{DESTRUCTIVE}}', migrations.destructive)
      console.log(body)
      return
    }
    default:
      console.error('用法：release.mjs <next-version|bump|notes|pr-body> …（見檔案開頭說明）')
      process.exit(1)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
