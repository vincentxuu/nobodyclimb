#!/usr/bin/env node
// 發布閘門：比較這次與上一次發布的 golden 評估，退步就 exit 1。
//
// 用法：
//   node scripts/release/compare-eval.mjs --current golden-report.json [--previous prev.json]
//     [--tolerance 0.02] [--current-run v2026.12.1 --previous-run v2026.12.0]
//     [--dataset nobodyclimb-golden] [--wait-scores 300] [--coverage-tolerance 0.1] [--summary summary.md]
//
// 檢查項目（細節見 docs/release-process.md「發布閘門」）：
//   1. 報告 metrics（tool_accuracy 等 6 項）不可比上一版低超過 tolerance
//   2. server-side judge（報告的 judge 欄位，evaluate-rag.ts 從 gatelane 讀回 judge.* / judge_shadow.*）：
//      各分數平均不可比上一版低超過 tolerance（judge.quality 是 1–4 分，容許值 ×3），
//      有 judge 分數的 trace 比例（coverage）不可比上一版低超過 coverage-tolerance；
//      上一版有 judge 分數、這一版完全沒有也算不通過。各路徑的 coverage 只列出、掉很多時警告
//      （general_knowledge／search_sql 不跑 judge，沒分數不當 0 分）
//   3. 不可出現新的幻覺題（失敗且 groundedness_score < 0.3 的題目，上一版沒有）
//   4. 有 gatelane 憑證與兩個 run 名稱時：gatelane dataset run 各 judge 分數平均同樣不可退步，
//      名稱含 hallucin 的分數改為「越低越好」，並檢查是否有新的幻覺題
// 沒有上一版報告（首次發布）時只輸出這次的數字，不擋。
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const METRICS = [
  'tool_accuracy',
  'faithfulness',
  'answer_relevancy',
  'recall_at_5',
  'filter_accuracy',
  'success_rate',
]
/** 分數名稱結尾 → 分數範圍寬度，容許值依比例放大（judge.quality 是 1–4 分） */
export const JUDGE_SCALE_WIDTH = { quality: 3 }
/** 路徑 coverage 比較至少要幾題才有意義，少於此數只列出不警告 */
const MIN_PATH_TRACED = 3
/** 與 backend/scripts/evaluate-rag.ts 的 classifyError 一致：groundedness 低於此值視為沒有根據的回答 */
export const HALLUCINATION_GROUNDEDNESS = 0.3
/** gatelane 分數名稱符合時視為「越低越好」的幻覺／風險分數 */
export const LOWER_IS_BETTER = /hallucin|unsafe|toxic|harm/i

const fmt = (v) => (v === null || v === undefined ? 'N/A' : Number(v).toFixed(3))
const pct = (v) => (v === null || v === undefined ? 'N/A' : `${(v * 100).toFixed(0)}%`)

/** judge 分數的容許值：依分數範圍放大 */
export function judgeTolerance(name, tolerance) {
  const suffix = name.split('.').pop()
  return tolerance * (JUDGE_SCALE_WIDTH[suffix] ?? 1)
}

/**
 * 比較兩份報告的 server-side judge 分數（report.judge，見 backend/scripts/lib/judge-scores.ts）。
 * 上一版報告沒有 judge 欄位（舊版）時不比平均，但這一版有 trace 卻完全沒有 judge 分數仍算不通過。
 */
export function compareJudge(current, previous, tolerance, coverageTolerance = 0.1) {
  const rows = []
  const failures = []
  const warnings = []
  const cur = current?.judge
  const prev = previous?.judge
  if (!cur) {
    rows.push('| judge（server-side） | | N/A | 這一版報告沒有 judge 分數 |')
    if (prev?.judged > 0)
      failures.push('這一版沒有 judge 分數（上一版有）：gatelane 憑證、tracing 或 judge 可能失效')
    return { rows, failures, warnings }
  }
  if (cur.traced > 0 && cur.judged === 0)
    failures.push(`${cur.traced} 個 trace 都沒有 judge 分數：judge 可能壞了或分數沒寫進 gatelane`)

  const names = new Set([...Object.keys(prev?.scores ?? {}), ...Object.keys(cur.scores ?? {})])
  for (const name of [...names].sort()) {
    const p = prev?.scores?.[name]
    const c = cur.scores?.[name]
    if (p?.count > 0 && !(c?.count > 0))
      warnings.push(`${name}：上一版有 ${p.count} 筆，這一版沒有`)
    compareNumber(rows, failures, {
      name: `${name}（n=${p?.count ?? 0}→${c?.count ?? 0}）`,
      prev: p?.count > 0 ? p.avg : null,
      cur: c?.count > 0 ? c.avg : null,
      tolerance: judgeTolerance(name, tolerance),
      lowerIsBetter: LOWER_IS_BETTER.test(name),
    })
  }
  compareNumber(rows, failures, {
    name: `judge coverage（${prev ? `${prev.judged}/${prev.traced}` : '-'}→${cur.judged}/${cur.traced}）`,
    prev: prev?.coverage,
    cur: cur.coverage,
    tolerance: coverageTolerance,
  })
  const paths = new Set([...Object.keys(prev?.by_path ?? {}), ...Object.keys(cur.by_path ?? {})])
  for (const path of [...paths].sort()) {
    const p = prev?.by_path?.[path]
    const c = cur.by_path?.[path]
    rows.push(
      `| └ 路徑 ${path} coverage | ${p ? `${pct(p.coverage)}（${p.judged}/${p.traced}）` : 'N/A'} | ${c ? `${pct(c.coverage)}（${c.judged}/${c.traced}）` : 'N/A'} | 只列出 |`
    )
    if (
      p &&
      c &&
      p.traced >= MIN_PATH_TRACED &&
      c.traced >= MIN_PATH_TRACED &&
      p.coverage !== null &&
      c.coverage !== null &&
      c.coverage < p.coverage - coverageTolerance
    )
      warnings.push(`路徑 ${path} 的 judge coverage 從 ${pct(p.coverage)} 掉到 ${pct(c.coverage)}`)
  }
  if (cur.fetch_errors > 0) warnings.push(`有 ${cur.fetch_errors} 個 trace 查 judge 分數失敗`)
  return { rows, failures, warnings }
}

/** 失敗題中屬於幻覺（工具選對但回答沒有根據）的題目 id */
export function hallucinationIds(report) {
  const ids = new Set()
  for (const r of report?.results ?? []) {
    if (r.status !== 'fail') continue
    const d = r.details ?? {}
    if (d.actual_tool !== undefined && d.actual_tool !== d.expected_tool) continue
    const g = d.groundedness_score
    if (typeof g === 'number' && g < HALLUCINATION_GROUNDEDNESS) ids.add(r.id)
  }
  return ids
}

/** 判斷 gatelane 單題分數是否代表「有幻覺」 */
export function isHallucinationScore(value) {
  if (value === true) return true
  if (typeof value === 'number') return value >= 0.5
  if (typeof value === 'string')
    return /^(true|yes|hallucinat|unsupported|fail)/i.test(value.trim())
  return false
}

function compareNumber(rows, failures, { name, prev, cur, tolerance, lowerIsBetter = false }) {
  if (prev === null || prev === undefined || cur === null || cur === undefined) {
    rows.push(`| ${name} | ${fmt(prev)} | ${fmt(cur)} | 略過（缺值） |`)
    return
  }
  const delta = cur - prev
  const worse = lowerIsBetter ? delta > tolerance : delta < -tolerance
  rows.push(
    `| ${name} | ${fmt(prev)} | ${fmt(cur)} | ${delta >= 0 ? '+' : ''}${delta.toFixed(3)} ${worse ? '❌' : '✅'} |`
  )
  if (worse) failures.push(`${name} 從 ${fmt(prev)} 變成 ${fmt(cur)}（容許 ${tolerance}）`)
}

/** 比較兩份 evaluate-rag.ts 的 golden 報告 */
export function compareReports(current, previous, tolerance, coverageTolerance = 0.1) {
  const rows = ['| 指標 | 上一版 | 這一版 | 差異 |', '| --- | --- | --- | --- |']
  const failures = []
  for (const m of METRICS) {
    compareNumber(rows, failures, {
      name: m,
      prev: previous?.metrics?.[m],
      cur: current.metrics?.[m],
      tolerance,
    })
  }
  const judge = compareJudge(current, previous, tolerance, coverageTolerance)
  rows.push(...judge.rows)
  failures.push(...judge.failures)
  const before = hallucinationIds(previous)
  const fresh = [...hallucinationIds(current)].filter((id) => !before.has(id))
  if (fresh.length > 0)
    failures.push(`新的幻覺題（groundedness < ${HALLUCINATION_GROUNDEDNESS}）：${fresh.join(', ')}`)
  return { rows, failures, warnings: judge.warnings, newHallucinations: fresh }
}

/** 比較 gatelane compare API 的結果（GET /v1/eval-datasets/:name/runs/compare） */
export function compareGatelane(data, previousRun, currentRun, tolerance) {
  const rows = ['| gatelane 分數 | 上一版 | 這一版 | 差異 |', '| --- | --- | --- | --- |']
  const failures = []
  const warnings = []
  const prev = data.runs.find((r) => r.name === previousRun)
  const cur = data.runs.find((r) => r.name === currentRun)
  const names = new Set([...Object.keys(prev?.scores ?? {}), ...Object.keys(cur?.scores ?? {})])
  for (const name of [...names].sort()) {
    const p = prev?.scores?.[name]
    const c = cur?.scores?.[name]
    if (p && c && c.count < p.count * 0.8) {
      warnings.push(
        `${name}：這一版只有 ${c.count} 筆分數（上一版 ${p.count}），judge 可能還沒跑完`
      )
    }
    compareNumber(rows, failures, {
      name: `${name}（n=${p?.count ?? 0}→${c?.count ?? 0}）`,
      prev: p?.avg,
      cur: c?.avg,
      tolerance,
      lowerIsBetter: LOWER_IS_BETTER.test(name),
    })
  }
  const fresh = []
  for (const item of data.items ?? []) {
    const p = item.runs?.[previousRun]?.scores ?? {}
    const c = item.runs?.[currentRun]?.scores ?? {}
    for (const [name, value] of Object.entries(c)) {
      if (!/hallucin/i.test(name)) continue
      if (isHallucinationScore(value) && !isHallucinationScore(p[name]))
        fresh.push(`${item.id}（${name}）`)
    }
  }
  if (fresh.length > 0) failures.push(`gatelane judge 判定的新幻覺題：${fresh.join(', ')}`)
  return { rows, failures, warnings }
}

async function fetchGatelaneCompare({ baseUrl, publicKey, secretKey, dataset, runs }) {
  const host = baseUrl.replace(/\/+$/, '').replace(/\/api\/public$/, '')
  const url = `${host}/v1/eval-datasets/${encodeURIComponent(dataset)}/runs/compare?runs=${runs.map(encodeURIComponent).join(',')}`
  const auth = Buffer.from(`${publicKey}:${secretKey}`).toString('base64')
  const res = await fetch(url, {
    headers: { Authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) throw new Error(`gatelane HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

function parseFlags(argv) {
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--'))
      flags[argv[i].slice(2)] = argv[i + 1]?.startsWith('--') ? true : argv[++i]
  }
  return flags
}

async function main() {
  const flags = parseFlags(process.argv.slice(2))
  if (!flags.current) {
    console.error(
      '用法：compare-eval.mjs --current <report.json> [--previous <report.json>] …（見檔案開頭說明）'
    )
    process.exit(1)
  }
  const tolerance = Number(flags.tolerance ?? 0.02)
  const current = JSON.parse(readFileSync(flags.current, 'utf8'))
  const previous = flags.previous ? JSON.parse(readFileSync(flags.previous, 'utf8')) : null

  const lines = ['## 發布閘門：golden 評估比較', '']
  const failures = []
  const warnings = []
  if (!previous) {
    lines.push('> 找不到上一版的報告（首次發布），只記錄這次的數字，不比較。', '')
  }
  const local = compareReports(
    current,
    previous,
    tolerance,
    Number(flags['coverage-tolerance'] ?? 0.1)
  )
  lines.push(...local.rows, '')
  if (previous) failures.push(...local.failures)
  warnings.push(...local.warnings)

  const pk = process.env.LANGFUSE_PUBLIC_KEY
  const sk = process.env.LANGFUSE_SECRET_KEY
  const baseUrl = process.env.LANGFUSE_BASEURL
  if (pk && sk && baseUrl && flags['current-run'] && flags['previous-run']) {
    const runs = [flags['previous-run'], flags['current-run']]
    const waitUntil = Date.now() + Number(flags['wait-scores'] ?? 0) * 1000
    try {
      let result
      // judge 分數是背景寫入的，等到這一版分數數量追上上一版或逾時
      for (;;) {
        const data = await fetchGatelaneCompare({
          baseUrl,
          publicKey: pk,
          secretKey: sk,
          dataset: flags.dataset ?? 'nobodyclimb-golden',
          runs,
        })
        result = compareGatelane(data, runs[0], runs[1], tolerance)
        if (result.warnings.length === 0 || Date.now() >= waitUntil) break
        await new Promise((r) => setTimeout(r, 30_000))
      }
      lines.push(...result.rows, '')
      failures.push(...result.failures)
      warnings.push(...result.warnings)
    } catch (error) {
      // gatelane 不可用不擋發布，但要人工到 gatelane 看比較頁
      warnings.push(
        `無法取得 gatelane run 比較（${error.message}），請到 gatelane 資料集頁面手動比較 ${runs.join(' vs ')}`
      )
    }
  } else if (flags['current-run']) {
    warnings.push('沒有 gatelane 憑證或上一版 run 名稱，略過 gatelane judge 分數比較')
  }

  if (warnings.length) lines.push('### 注意', '', ...warnings.map((w) => `- ${w}`), '')
  lines.push(failures.length ? '### ❌ 未通過' : '### ✅ 通過', '')
  if (failures.length) lines.push(...failures.map((f) => `- ${f}`), '')

  const summary = lines.join('\n')
  console.log(summary)
  if (flags.summary) writeFileSync(flags.summary, summary)
  process.exit(failures.length ? 1 : 0)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error)
    process.exit(2)
  })
}
