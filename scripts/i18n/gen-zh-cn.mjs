/**
 * 由繁中（zh）自動產生簡中（zh-CN），用 OpenCC 的「台灣用語 → 大陸用語」轉換（twp → cn）。
 *
 * 簡中不手動維護：改繁中後重跑本腳本即可；check-i18n.mjs 會驗證 zh-CN 與轉換結果一致，
 * 避免兩邊不同步。
 *
 * 產生內容：
 *  1. apps/web/messages/zh-CN/*.json（介面文字）
 *  2. apps/web/src/data/i18n/zh-CN/**（岩場、岩館資料翻譯檔；以 en 翻譯檔的結構為準，text = 轉換後的 zh）
 *  3. apps/web/src/lib/quiz/training-plan.zh-CN.json（訓練計畫字典）
 *
 * 用法：
 *   node scripts/i18n/gen-zh-cn.mjs           # 產生
 *   node scripts/i18n/gen-zh-cn.mjs --check   # 只比對，不一致時以非 0 結束（供 check-i18n 使用）
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as OpenCC from 'opencc-js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..', '..')
const WEB = join(ROOT, 'apps', 'web')

const opencc = OpenCC.Converter({ from: 'twp', to: 'cn' })

// OpenCC 轉完仍不符大陸慣用寫法的詞，轉換後再修正（只放不會誤傷的詞）
const POST_FIX = [
  ['帐号', '账号'],
  ['帐户', '账户'],
  ['行动装置', '移动设备'],
  ['行动设备', '移动设备'],
]

export function toZhCN(text) {
  let out = opencc(text)
  for (const [from, to] of POST_FIX) out = out.replaceAll(from, to)
  return out
}

const convertDeep = (v) => {
  if (typeof v === 'string') return toZhCN(v)
  if (Array.isArray(v)) return v.map(convertDeep)
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, convertDeep(x)]))
  return v
}

// 資料翻譯檔：沿用 en 的結構；{zh, text} 的 zh 原樣保留，text 換成 zh 的簡中轉換
const overlayFrom = (v) => {
  if (Array.isArray(v)) return v.map(overlayFrom)
  if (v && typeof v === 'object') {
    if (typeof v.zh === 'string' && 'text' in v) return { ...v, text: toZhCN(v.zh) }
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, overlayFrom(x)]))
  }
  return v
}

const json = (obj) => `${JSON.stringify(obj, null, 2)}\n`

function plan() {
  const files = []
  // 1. 介面文字
  const zhDir = join(WEB, 'messages', 'zh')
  for (const f of readdirSync(zhDir)) {
    if (!f.endsWith('.json')) continue
    const zh = JSON.parse(readFileSync(join(zhDir, f), 'utf8'))
    const converted = convertDeep(zh)
    // 語言切換器上的語言名稱要用各語言自己的寫法（繁體中文、日本語），不轉換；只轉 label
    if (zh.LocaleSwitcher)
      converted.LocaleSwitcher = { ...zh.LocaleSwitcher, label: toZhCN(zh.LocaleSwitcher.label) }
    files.push([join(WEB, 'messages', 'zh-CN', f), json(converted)])
  }
  // 2. 資料翻譯檔
  const enData = join(WEB, 'src', 'data', 'i18n', 'en')
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.json')) {
        const target = join(WEB, 'src', 'data', 'i18n', 'zh-CN', relative(enData, p))
        files.push([target, json(overlayFrom(JSON.parse(readFileSync(p, 'utf8'))))])
      }
    }
  }
  walk(enData)
  // 3. 訓練計畫字典（key 是繁中原文）
  const en = JSON.parse(
    readFileSync(join(WEB, 'src', 'lib', 'quiz', 'training-plan.en.json'), 'utf8')
  )
  files.push([
    join(WEB, 'src', 'lib', 'quiz', 'training-plan.zh-CN.json'),
    json(Object.fromEntries(Object.keys(en).map((k) => [k, toZhCN(k)]))),
  ])
  return files
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const check = process.argv.includes('--check')
  const stale = []
  for (const [path, content] of plan()) {
    const current = existsSync(path) ? readFileSync(path, 'utf8') : null
    if (current === content) continue
    if (check) stale.push(relative(ROOT, path))
    else {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, content)
      stale.push(relative(ROOT, path))
    }
  }
  if (check) {
    if (stale.length) {
      console.error(`❌ 簡中（zh-CN）與繁中不同步 ${stale.length} 個檔案：${stale.join(', ')}`)
      console.error('   修法：node scripts/i18n/gen-zh-cn.mjs')
      process.exit(1)
    }
    console.log('✅ 簡中（zh-CN）與繁中同步')
  } else {
    console.log(stale.length ? `✅ 已產生/更新 ${stale.length} 個簡中檔案` : '✅ 簡中檔案已是最新')
  }
}
