/**
 * P0：i18n 健康檢查（供 CI 與本機使用）。
 *
 * 檢查項目：
 *  1. 三語系（zh/en/ja）的 namespace 與 key 集合完全一致
 *  2. modules.mjs 涵蓋所有 namespace，且模組檔內容與宣告一致
 *  3. 各語系 index.ts 存在
 *  4. 找出程式碼「已定義但從未被引用」的 namespace（warning，不阻擋）
 *  5. 譯文品質（參考 i18next-cli lint / lingual i18n-check）：
 *     - ICU 語法錯誤（大括號不平衡等）→ 錯誤
 *     - 譯文用了原文（zh）沒有的參數或 rich text 標籤 → 錯誤（執行時拿不到值）
 *     - 譯文少用原文的參數 / 標籤 → 提醒（有時是刻意，例如英文不需要英文名）
 *     - 空字串譯文 → 錯誤；刻意留空的列在 EMPTY_ALLOWED
 *     - en / ko 譯文含漢字 → 錯誤（漏翻）；例外列在 EN_CJK_ALLOWED
 *     - ko 譯文用「은(는)」「(으)로」這類兩可助詞 → 錯誤（讀起來像表單；改寫句子，
 *       讓變數後面接不隨收尾音變化的助詞，例如 에、의、에서는）
 *  6. 簡中（zh-CN）由 gen-zh-cn.mjs 從繁中產生，另以 `gen-zh-cn.mjs --check` 驗證同步
 *
 * 用法：node scripts/i18n/check-i18n.mjs
 * 有任何「錯誤」時以非 0 退出碼結束。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractIcu } from './icu-args.mjs'
import { LOCALES, MODULES } from './modules.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..', '..')
const MESSAGES_DIR = join(ROOT, 'apps', 'web', 'messages')
const SRC_DIR = join(ROOT, 'apps', 'web', 'src')

const errors = []
const warnings = []

// en / ko 譯文允許出現漢字的 key（語言名稱等本來就要顯示原文）
const EN_CJK_ALLOWED = new Set(['LocaleSwitcher.zh', 'LocaleSwitcher.zh-CN', 'LocaleSwitcher.ja'])
// 這些語系的譯文不該出現漢字：出現就是漏翻（ja、zh-CN 本來就用漢字，不適用）
const NO_HAN_LOCALES = ['en', 'ko']
// 韓文兩可助詞：은(는)、이(가)、을(를)、와(과)、(으)로、(이)라 等
const KO_DUAL_PARTICLE = /[은는이가을를와과]\([은는이가을를와과]\)|\(으\)로|\(이\)/
// 刻意留空的 key（例如中文「春季」的「季」，英日文不需要後綴）
const EMPTY_ALLOWED = new Set(['CragPage.seasonSuffix'])
const CJK = /[\u3400-\u9fff\uf900-\ufaff]/

function readModuleFile(locale, mod) {
  const p = join(MESSAGES_DIR, locale, `${mod}.json`)
  if (!existsSync(p)) {
    errors.push(`缺少模組檔：apps/web/messages/${locale}/${mod}.json`)
    return null
  }
  return JSON.parse(readFileSync(p, 'utf8'))
}

function leafKeys(obj, prefix = '') {
  const out = []
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) out.push(...leafKeys(v, path))
    else out.push(path)
  }
  return out
}

function collect(locale) {
  const namespaces = {}
  for (const mod of Object.keys(MODULES)) {
    const data = readModuleFile(locale, mod)
    if (data) Object.assign(namespaces, data)
  }
  return namespaces
}

function leafEntries(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) leafEntries(v, path, out)
    else out[path] = v
  }
  return out
}

function diff(a, b) {
  const setB = new Set(b)
  return a.filter((x) => !setB.has(x))
}

function walk(dir, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const p = join(dir, entry.name)
    if (entry.isDirectory()) walk(p, acc)
    else if (/\.(ts|tsx)$/.test(entry.name)) acc.push(p)
  }
  return acc
}

function findReferencedNamespaces() {
  const roots = new Set()
  const res = [
    /useTranslations\(\s*['"]([A-Za-z0-9_.]+)['"]/g,
    /getTranslations\(\s*['"]([A-Za-z0-9_.]+)['"]/g,
    /namespace:\s*['"]([A-Za-z0-9_.]+)['"]/g,
    /messages\.([A-Z][A-Za-z0-9_]+)/g,
  ]
  for (const file of walk(SRC_DIR)) {
    const src = readFileSync(file, 'utf8')
    for (const re of res) {
      let m
      while ((m = re.exec(src))) roots.add(m[1].split('.')[0])
    }
  }
  return roots
}

// --- 1. 三語系 key 對齊 ---
const byLocale = {}
for (const locale of LOCALES) byLocale[locale] = collect(locale)

const keysByLocale = {}
for (const locale of LOCALES) {
  keysByLocale[locale] = leafKeys(byLocale[locale]).sort()
}

const base = LOCALES[0]
for (const locale of LOCALES.slice(1)) {
  const missing = diff(keysByLocale[base], keysByLocale[locale])
  const extra = diff(keysByLocale[locale], keysByLocale[base])
  if (missing.length)
    errors.push(
      `${locale} 缺少 ${missing.length} 個 key（相對於 ${base}）：${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ' …' : ''}`
    )
  if (extra.length)
    errors.push(
      `${locale} 多出 ${extra.length} 個 key（相對於 ${base}）：${extra.slice(0, 10).join(', ')}${extra.length > 10 ? ' …' : ''}`
    )
}

// --- 2. 模組宣告 vs 檔案內容 ---
for (const locale of LOCALES) {
  for (const [mod, namespaces] of Object.entries(MODULES)) {
    const data = readModuleFile(locale, mod)
    if (!data) continue
    const inFile = Object.keys(data).sort()
    const expected = [...namespaces].sort()
    if (inFile.join(',') !== expected.join(',')) {
      errors.push(
        `apps/web/messages/${locale}/${mod}.json 內容與 modules.mjs 不符：檔案=[${inFile.join(', ')}] 宣告=[${expected.join(', ')}]`
      )
    }
  }
}

// --- 3. index.ts 存在 ---
for (const locale of LOCALES) {
  if (!existsSync(join(MESSAGES_DIR, locale, 'index.ts'))) {
    errors.push(`缺少 apps/web/messages/${locale}/index.ts（重跑 split-messages.mjs 產生）`)
  }
}

// --- 4. 未被引用的 namespace（warning） ---
const referenced = findReferencedNamespaces()
const defined = Object.keys(byLocale[base])
const unreferenced = defined.filter((ns) => !referenced.has(ns))
if (unreferenced.length) {
  warnings.push(
    `以下 ${unreferenced.length} 個 namespace 在 apps/web/src 找不到引用（可能是動態字串或死訊息）：${unreferenced.join(', ')}`
  )
}

// --- 5. 譯文品質：ICU 參數 / 標籤一致、空值、en 漏翻 ---
const entries = Object.fromEntries(LOCALES.map((l) => [l, leafEntries(byLocale[l])]))
const fmt = (set) => [...set].sort().join(', ') || '（無）'
const strings = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string')
const quality = { syntax: [], extra: [], fewer: [], empty: [], enCjk: [], koParticle: [] }

for (const key of Object.keys(entries[base])) {
  let baseIcu
  try {
    baseIcu = strings(entries[base][key]).map(extractIcu)
  } catch (e) {
    quality.syntax.push(`${base} ${key}：${e.message}`)
    continue
  }
  const baseArgs = new Set(baseIcu.flatMap((x) => [...x.args]))
  const baseTags = new Set(baseIcu.flatMap((x) => [...x.tags]))

  for (const locale of LOCALES) {
    const value = entries[locale][key]
    if (value === undefined) continue // key 缺漏已在第 1 項回報
    if (!EMPTY_ALLOWED.has(key) && strings(value).some((s) => s.trim() === ''))
      quality.empty.push(`${locale} ${key}`)
    if (
      NO_HAN_LOCALES.includes(locale) &&
      !EN_CJK_ALLOWED.has(key) &&
      strings(value).some((s) => CJK.test(s))
    )
      quality.enCjk.push(`${locale} ${key} = ${JSON.stringify(value).slice(0, 60)}`)
    if (locale === 'ko' && strings(value).some((s) => KO_DUAL_PARTICLE.test(s)))
      quality.koParticle.push(`${key} = ${JSON.stringify(value).slice(0, 60)}`)
    if (locale === base) continue

    let icu
    try {
      icu = strings(value).map(extractIcu)
    } catch (e) {
      quality.syntax.push(`${locale} ${key}：${e.message}`)
      continue
    }
    const args = new Set(icu.flatMap((x) => [...x.args]))
    const tags = new Set(icu.flatMap((x) => [...x.tags]))
    const extraArgs = [...args].filter((a) => !baseArgs.has(a))
    const extraTags = [...tags].filter((t) => !baseTags.has(t))
    if (extraArgs.length || extraTags.length)
      quality.extra.push(
        `${locale} ${key}：多了 ${[...extraArgs.map((a) => `{${a}}`), ...extraTags.map((t) => `<${t}>`)].join(' ')}（${base} 參數：${fmt(baseArgs)}）`
      )
    const fewer = [
      ...[...baseArgs].filter((a) => !args.has(a)).map((a) => `{${a}}`),
      ...[...baseTags].filter((t) => !tags.has(t)).map((t) => `<${t}>`),
    ]
    if (fewer.length) quality.fewer.push(`${locale} ${key}：沒用到 ${fewer.join(' ')}`)
  }
}

const listOf = (arr) =>
  `${arr.slice(0, 10).join('；')}${arr.length > 10 ? ` …（共 ${arr.length} 筆）` : ''}`
if (quality.syntax.length)
  errors.push(`ICU 語法錯誤 ${quality.syntax.length} 筆：${listOf(quality.syntax)}`)
if (quality.extra.length)
  errors.push(`譯文用了原文沒有的參數/標籤 ${quality.extra.length} 筆：${listOf(quality.extra)}`)
if (quality.empty.length)
  errors.push(`空字串譯文 ${quality.empty.length} 筆：${listOf(quality.empty)}`)
if (quality.enCjk.length)
  errors.push(
    `en/ko 譯文含漢字（疑似漏翻）${quality.enCjk.length} 筆：${listOf(quality.enCjk)}（確定要顯示中文就加進 EN_CJK_ALLOWED）`
  )
if (quality.koParticle.length)
  errors.push(
    `ko 譯文用了「은(는)」這類兩可助詞 ${quality.koParticle.length} 筆：${listOf(quality.koParticle)}（改寫句子，讓變數後面接 에、의、에서는 等不變的助詞）`
  )
if (quality.fewer.length)
  warnings.push(
    `譯文少用了原文的參數/標籤 ${quality.fewer.length} 筆（確認是否刻意）：${listOf(quality.fewer)}`
  )

// --- 輸出 ---
if (warnings.length) {
  console.log('⚠️  i18n 檢查提醒')
  for (const w of warnings) console.log(`   - ${w}`)
}
if (errors.length) {
  console.error('❌ i18n 檢查失敗')
  for (const e of errors) console.error(`   - ${e}`)
  process.exit(1)
}
console.log('✅ i18n 檢查通過（各語系 key 對齊、模組檔一致、index.ts 齊全、ICU 參數一致、無漏翻）')
