import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { diffConfig, restoreSql, sqlString } from './ai-config.mjs'
import {
  compareGatelane,
  compareJudge,
  compareReports,
  hallucinationIds,
  judgeTolerance,
} from './compare-eval.mjs'
import {
  bumpChangelog,
  bumpPackageJson,
  changelogSection,
  entriesFromCommits,
  migrationWarnings,
  nextVersion,
  root,
  taipeiDate,
} from './release.mjs'

test('nextVersion：同月遞增，跨月從 0 開始', () => {
  assert.equal(nextVersion([], '2026-12-08'), '2026.12.0')
  assert.equal(nextVersion(['v2026.12.0', 'v2026.12.1', 'v2026.11.4'], '2026-12-08'), '2026.12.2')
  assert.equal(nextVersion(['v2026.12.3'], '2027-01-02'), '2027.1.0')
  assert.equal(nextVersion(['v1.0.0', 'junk'], '2026-12-08'), '2026.12.0')
})

test('taipeiDate 用台北時區', () => {
  assert.equal(taipeiDate(new Date('2026-12-31T17:00:00Z')), '2027-01-01')
})

const changelog = `# Changelog

## [Unreleased]

<!-- 說明 -->

### 修正

- a

## 正式發布流程建立前的上線紀錄

- 舊紀錄
`

test('bumpChangelog 把 Unreleased 搬到新版本，保留後面的歷史段落', () => {
  const out = bumpChangelog(changelog, '2026.12.0', '2026-12-08')
  assert.match(
    out,
    /## \[Unreleased\]\n\n<!-- 說明 -->\n\n## \[v2026\.12\.0\] - 2026-12-08\n\n### 修正\n\n- a\n/
  )
  assert.match(out, /## 正式發布流程建立前的上線紀錄\n\n- 舊紀錄/)
  assert.equal(changelogSection(out, 'v2026.12.0'), '### 修正\n\n- a')
  assert.throws(() => bumpChangelog(out, '2026.12.0', '2026-12-08'), /已經有/)
})

test('bumpChangelog：Unreleased 空白時改用 commit 清單', () => {
  const empty = '## [Unreleased]\n\n## [v2026.12.0] - 2026-12-08\n\n- x\n'
  const entries = entriesFromCommits([
    'feat(ai): 新功能',
    'fix: 修好',
    'Merge pull request #1',
    'chore(release): v1',
    'docs: 文件',
  ])
  assert.equal(
    entries,
    '### 新增\n\n- feat(ai): 新功能\n\n### 修正\n\n- fix: 修好\n\n### 其他\n\n- docs: 文件'
  )
  const out = bumpChangelog(empty, '2026.12.1', '2026-12-09', entries)
  assert.equal(changelogSection(out, '2026.12.1'), entries)
  assert.equal(changelogSection(out, '2026.12.0'), '- x')
})

test('bumpPackageJson 只改 version', () => {
  const pkg = readFileSync(`${root}/package.json`, 'utf8')
  const out = bumpPackageJson(pkg, '2026.12.0')
  assert.equal(JSON.parse(out).version, '2026.12.0')
  assert.equal(
    out.replace('"2026.12.0"', '"1.0.0"').length,
    pkg.replace(/"version": "[^"]*"/, '"version": "1.0.0"').length
  )
})

test('migrationWarnings 抓出破壞性與覆寫 ai_config 的語句，忽略註解', () => {
  assert.deepEqual(migrationWarnings('a.sql', 'CREATE TABLE x (id TEXT);\n-- DROP TABLE y'), [])
  assert.equal(migrationWarnings('b.sql', 'ALTER TABLE users DROP COLUMN age;').length, 1)
  const [w] = migrationWarnings(
    'c.sql',
    "UPDATE ai_config SET value = 'x' WHERE key = 'llm_model';"
  )
  assert.match(w, /ai_config/)
  assert.equal(
    migrationWarnings('d.sql', "INSERT OR IGNORE INTO ai_config (key, value) VALUES ('k', 'v');")
      .length,
    0
  )
})

const report = (metrics, results = [], judge) => ({
  metrics,
  results,
  ...(judge ? { judge } : {}),
})
/** report.judge（backend/scripts/lib/judge-scores.ts 的 JudgeReport）的精簡版 */
const judgeOf = (scores, judged, traced, byPath = {}) => ({
  scores,
  judged,
  traced,
  coverage: traced ? judged / traced : null,
  fetch_errors: 0,
  by_path: byPath,
})
const fail = (id, g, tool = 'search_routes') => ({
  id,
  status: 'fail',
  details: { expected_tool: 'search_routes', actual_tool: tool, groundedness_score: g },
})

test('compareReports：容許範圍內通過，退步與新幻覺題擋下', () => {
  const prev = report(
    { tool_accuracy: 0.95, faithfulness: 0.8 },
    [fail('GT-1', 0.1)],
    judgeOf({ 'judge.groundedness': { avg: 0.9, count: 30 } }, 30, 40)
  )
  const same = report(
    { tool_accuracy: 0.94, faithfulness: 0.8 },
    [fail('GT-1', 0.1)],
    judgeOf({ 'judge.groundedness': { avg: 0.89, count: 30 } }, 30, 40)
  )
  assert.deepEqual(compareReports(same, prev, 0.02).failures, [])

  const worse = report({ tool_accuracy: 0.9, faithfulness: 0.8 }, [
    fail('GT-1', 0.1),
    fail('GT-2', 0.2),
    fail('GT-3', 0.1, 'other'),
  ])
  const { failures, newHallucinations } = compareReports(worse, prev, 0.02)
  assert.deepEqual(newHallucinations, ['GT-2'])
  // tool_accuracy 退步、新幻覺題、這一版沒有 judge 分數（上一版有）
  assert.equal(failures.length, 3)
  assert.ok(failures.some((f) => /沒有 judge 分數/.test(f)))
  assert.deepEqual([...hallucinationIds(worse)], ['GT-1', 'GT-2'])
})

test('compareJudge：judge 平均退步擋下，quality（1–4 分）容許值放大', () => {
  const prev = report(
    {},
    [],
    judgeOf(
      { 'judge.groundedness': { avg: 0.9, count: 30 }, 'judge.quality': { avg: 3.5, count: 30 } },
      30,
      40
    )
  )
  assert.equal(judgeTolerance('judge.quality', 0.02), 0.06)
  assert.equal(judgeTolerance('judge_shadow.groundedness', 0.02), 0.02)
  // quality 3.5 → 3.45 在 ×3 容許範圍內
  const ok = report(
    {},
    [],
    judgeOf(
      { 'judge.groundedness': { avg: 0.89, count: 30 }, 'judge.quality': { avg: 3.45, count: 30 } },
      30,
      40
    )
  )
  assert.deepEqual(compareJudge(ok, prev, 0.02).failures, [])
  const worse = report(
    {},
    [],
    judgeOf(
      { 'judge.groundedness': { avg: 0.8, count: 30 }, 'judge.quality': { avg: 3.3, count: 30 } },
      30,
      40
    )
  )
  const { failures } = compareJudge(worse, prev, 0.02)
  assert.equal(failures.length, 2)
  assert.match(failures[0], /judge\.groundedness/)
  assert.match(failures[1], /judge\.quality/)
})

test('compareJudge：coverage 掉超過容許值擋下，路徑 coverage 只警告', () => {
  const prev = report(
    {},
    [],
    judgeOf({ 'judge.groundedness': { avg: 0.9, count: 30 } }, 30, 40, {
      search_routes: { traced: 10, judged: 10, coverage: 1 },
      search_sql: { traced: 10, judged: 0, coverage: 0 },
    })
  )
  const cur = report(
    {},
    [],
    judgeOf({ 'judge.groundedness': { avg: 0.9, count: 20 } }, 20, 40, {
      search_routes: { traced: 10, judged: 5, coverage: 0.5 },
      search_sql: { traced: 10, judged: 0, coverage: 0 },
    })
  )
  const { failures, warnings, rows } = compareJudge(cur, prev, 0.02, 0.1)
  assert.equal(failures.length, 1)
  assert.match(failures[0], /coverage/)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /search_routes/)
  // 不跑 judge 的路徑（coverage 一直是 0）不算退步，只列出
  assert.ok(rows.some((r) => r.includes('search_sql')))
  assert.deepEqual(compareJudge(cur, prev, 0.02, 0.3).failures, [])
})

test('compareJudge：缺分數不當 0 分；有 trace 卻完全沒有 judge 分數擋下', () => {
  // 舊版報告沒有 judge 欄位：這一版有分數就只列出
  const legacyPrev = report({}, [])
  const cur = report({}, [], judgeOf({ 'judge.groundedness': { avg: 0.9, count: 5 } }, 5, 10))
  assert.deepEqual(compareJudge(cur, legacyPrev, 0.02).failures, [])
  // shadow 分數上一版沒有、這一版才有：略過，不擋
  const withShadow = report(
    {},
    [],
    judgeOf(
      {
        'judge.groundedness': { avg: 0.9, count: 5 },
        'judge_shadow.groundedness': { avg: 0.1, count: 5 },
      },
      5,
      10
    )
  )
  assert.deepEqual(compareJudge(withShadow, cur, 0.02).failures, [])
  // 有 trace 但 0 題有 judge 分數（judge 壞掉、分數沒寫進 gatelane）
  const broken = report({}, [], judgeOf({}, 0, 10))
  const { failures } = compareJudge(broken, legacyPrev, 0.02)
  assert.equal(failures.length, 1)
  assert.match(failures[0], /都沒有 judge 分數/)
  // 兩版都沒有 judge 欄位（沒設 gatelane 憑證）：不擋
  assert.deepEqual(compareJudge(legacyPrev, legacyPrev, 0.02).failures, [])
})

test('compareGatelane：分數退步、幻覺分數上升與新幻覺題', () => {
  const data = {
    runs: [
      {
        name: 'v1',
        scores: { relevance: { avg: 0.9, count: 10 }, hallucination: { avg: 0.1, count: 10 } },
      },
      {
        name: 'v2',
        scores: { relevance: { avg: 0.85, count: 10 }, hallucination: { avg: 0.3, count: 5 } },
      },
    ],
    items: [
      {
        id: 'GT-9',
        runs: { v1: { scores: { hallucination: 0 } }, v2: { scores: { hallucination: 1 } } },
      },
    ],
  }
  const { failures, warnings } = compareGatelane(data, 'v1', 'v2', 0.02)
  assert.equal(failures.length, 3)
  assert.match(failures[2], /GT-9/)
  assert.equal(warnings.length, 1)
})

test('ai-config restoreSql 只還原不同的 key，不刪除快照沒有的 key', () => {
  const snapshot = { llm_model: "@cf/a'b", simple_model: 'x', same: '1' }
  const current = { llm_model: '@cf/new', same: '1', extra: 'e' }
  const { statements, comments } = restoreSql(snapshot, current)
  assert.equal(statements.length, 2)
  assert.match(statements[0], /VALUES \('llm_model', '@cf\/a''b'/)
  assert.match(comments[0], /extra/)
  assert.equal(restoreSql(snapshot, current, ['llm_model']).statements.length, 1)
  assert.equal(sqlString("it's"), "'it''s'")
  assert.deepEqual(diffConfig(current, snapshot), {
    changed: ['llm_model'],
    added: ['simple_model'],
    removed: ['extra'],
  })
})
