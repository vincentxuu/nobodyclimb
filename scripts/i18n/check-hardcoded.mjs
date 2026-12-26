/**
 * 寫死中文檢查（web 使用者端 UI）。
 *
 * 做法參考 eslint-plugin-i18next 的 no-literal-string 與 i18next-cli lint：
 * 以 TypeScript AST 找出「會顯示給使用者」卻沒有走 t() 的 CJK 字串。
 *
 * 會被抓的位置：
 *  1. JSX 文字：<p>你好</p>
 *  2. JSX 屬性值：placeholder="請輸入"、title={'標題'}、aria-label="關閉"
 *  3. JSX 表達式裡的字串：{loading ? '載入中' : t('done')}
 *  4. 使用者可見的呼叫：toast('…')、toast.success('…')、alert / confirm('…')
 *     （含參數物件裡的字串，例如 toast({ title: '成功' })）
 *
 * 不檢查：
 *  - 後台（路徑含 /admin/ 或檔名 Admin*）— 後台只給管理員用，刻意不做 i18n
 *  - 測試、mocks、src/data、src/app/error.tsx（在 [locale] 外，自行處理三語）
 *  - 比對用的資料值（例如 rawType.includes('抱石')）— 不在上面 4 種位置就不會被抓
 *
 * 個別豁免：在該行或上一行加 `// i18n-ignore`（JSX 裡用 {/* i18n-ignore *\/}）。
 *
 * 既有違規以基準檔 hardcoded-baseline.json 記錄（ratchet）：
 *  - 某檔案違規數超過基準、或新檔案出現違規 → 失敗
 *  - 違規數低於基準 → 提醒執行 --update 收緊基準
 *
 * 用法：
 *   node scripts/i18n/check-hardcoded.mjs            # 檢查
 *   node scripts/i18n/check-hardcoded.mjs --update   # 重寫基準檔
 *   node scripts/i18n/check-hardcoded.mjs --list     # 列出所有違規（含基準內的）
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..', '..')
const WEB = join(ROOT, 'apps', 'web')
const SRC = join(WEB, 'src')
const BASELINE = join(__dirname, 'hardcoded-baseline.json')

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/
const IGNORE_MARK = 'i18n-ignore'
const USER_FACING_CALLEES = new Set(['toast', 'alert', 'confirm'])

const EXCLUDE_DIR = /^(node_modules|__tests__|__mocks__|mocks|admin)$/
const EXCLUDE_FILE = (rel) =>
  /\.(test|spec|stories)\.tsx?$/.test(rel) ||
  /(^|\/)Admin[A-Z][^/]*\.tsx$/.test(rel) ||
  rel.startsWith('src/data/') ||
  rel === 'src/app/error.tsx'

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      if (!EXCLUDE_DIR.test(e.name)) walk(p, out)
    } else if (e.name.endsWith('.tsx')) {
      const rel = relative(WEB, p)
      if (!EXCLUDE_FILE(rel)) out.push(p)
    }
  }
  return out
}

/** 該字串節點往上（略過三元、邏輯運算、括號、模板）是否落在 JSX 表達式或屬性裡 */
function reachesJsx(node) {
  let cur = node.parent
  while (cur) {
    if (ts.isJsxExpression(cur) || ts.isJsxAttribute(cur)) return true
    if (ts.isParenthesizedExpression(cur) || ts.isConditionalExpression(cur)) {
      // 三元的條件部分不是顯示文字
      if (ts.isConditionalExpression(cur) && cur.condition === node) return false
      node = cur
      cur = cur.parent
      continue
    }
    if (ts.isBinaryExpression(cur)) {
      const op = cur.operatorToken.kind
      const passThrough =
        op === ts.SyntaxKind.BarBarToken ||
        op === ts.SyntaxKind.QuestionQuestionToken ||
        op === ts.SyntaxKind.AmpersandAmpersandToken ||
        op === ts.SyntaxKind.PlusToken
      if (!passThrough) return false
      node = cur
      cur = cur.parent
      continue
    }
    if (ts.isTemplateSpan(cur) || ts.isTemplateExpression(cur)) {
      node = cur
      cur = cur.parent
      continue
    }
    return false
  }
  return false
}

function calleeName(call) {
  const e = call.expression
  if (ts.isIdentifier(e)) return e.text
  if (ts.isPropertyAccessExpression(e)) {
    // toast.success / window.confirm
    if (ts.isIdentifier(e.expression)) {
      if (e.expression.text === 'window') return e.name.text
      return e.expression.text
    }
  }
  return null
}

/** 字串是否在使用者可見呼叫的參數裡（含參數物件的屬性值） */
function insideUserFacingCall(node) {
  let cur = node.parent
  while (cur) {
    if (ts.isCallExpression(cur)) return USER_FACING_CALLEES.has(calleeName(cur) ?? '')
    if (
      ts.isPropertyAssignment(cur) ||
      ts.isObjectLiteralExpression(cur) ||
      ts.isConditionalExpression(cur) ||
      ts.isParenthesizedExpression(cur) ||
      ts.isTemplateSpan(cur) ||
      ts.isTemplateExpression(cur) ||
      (ts.isBinaryExpression(cur) &&
        [
          ts.SyntaxKind.BarBarToken,
          ts.SyntaxKind.QuestionQuestionToken,
          ts.SyntaxKind.PlusToken,
        ].includes(cur.operatorToken.kind))
    ) {
      cur = cur.parent
      continue
    }
    return false
  }
  return false
}

function scanFile(file) {
  const text = readFileSync(file, 'utf8')
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const lines = text.split('\n')
  const hits = []

  const ignored = (line) =>
    lines[line]?.includes(IGNORE_MARK) || (line > 0 && lines[line - 1]?.includes(IGNORE_MARK))

  const report = (node, kind, value) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
    if (ignored(line)) return
    hits.push({ line: line + 1, kind, text: value.trim().replace(/\s+/g, ' ').slice(0, 60) })
  }

  const visit = (node) => {
    if (ts.isJsxText(node)) {
      if (CJK.test(node.text)) report(node, 'jsx-text', node.text)
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (CJK.test(node.text)) {
        if (ts.isJsxAttribute(node.parent)) report(node, 'jsx-attr', node.text)
        else if (reachesJsx(node)) report(node, 'jsx-expr', node.text)
        else if (insideUserFacingCall(node)) report(node, 'call', node.text)
      }
    } else if (ts.isTemplateExpression(node)) {
      const raw = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('…')
      if (CJK.test(raw)) {
        if (reachesJsx(node)) report(node, 'jsx-expr', raw)
        else if (insideUserFacingCall(node)) report(node, 'call', raw)
      }
      // 仍需往下走，模板內的 ${'中文'} 也要抓
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return hits
}

// --- main ---
const args = new Set(process.argv.slice(2))
const results = {}
for (const file of walk(SRC)) {
  const hits = scanFile(file)
  if (hits.length) results[relative(WEB, file)] = hits
}

if (args.has('--list')) {
  for (const [f, hits] of Object.entries(results)) {
    for (const h of hits) console.log(`apps/web/${f}:${h.line}  [${h.kind}] ${h.text}`)
  }
  process.exit(0)
}

const counts = Object.fromEntries(
  Object.entries(results)
    .map(([f, h]) => [f, h.length])
    .sort(([a], [b]) => a.localeCompare(b))
)

if (args.has('--update')) {
  writeFileSync(BASELINE, `${JSON.stringify(counts, null, 2)}\n`)
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  console.log(
    `✅ 已更新 ${relative(ROOT, BASELINE)}（${Object.keys(counts).length} 檔、${total} 處）`
  )
  process.exit(0)
}

let baseline = {}
try {
  baseline = JSON.parse(readFileSync(BASELINE, 'utf8'))
} catch {
  // 沒有基準檔 = 零容忍
}

const errors = []
const shrunk = []
for (const [f, hits] of Object.entries(results)) {
  const allowed = baseline[f] ?? 0
  if (hits.length > allowed) {
    errors.push(
      `apps/web/${f}：寫死中文 ${hits.length} 處（基準 ${allowed}）\n` +
        hits.map((h) => `       L${h.line} [${h.kind}] ${h.text}`).join('\n')
    )
  } else if (hits.length < allowed) shrunk.push(`apps/web/${f}（${allowed} → ${hits.length}）`)
}
for (const f of Object.keys(baseline)) {
  if (!results[f]) shrunk.push(`apps/web/${f}（${baseline[f]} → 0）`)
}

if (shrunk.length) {
  console.log(
    '⚠️  寫死中文已減少，請執行 `node scripts/i18n/check-hardcoded.mjs --update` 收緊基準：'
  )
  for (const s of shrunk) console.log(`   - ${s}`)
}
if (errors.length) {
  console.error('❌ 發現新增的寫死中文（使用者看得到的文字要走 next-intl 的 t()）')
  for (const e of errors) console.error(`   - ${e}`)
  console.error(
    '\n   修法：把文字加進 apps/web/messages/{zh,en,ja}/ 對應模組，改用 t()；\n' +
      '   確定不是 UI 文字（資料值、比對用）就在該行或上一行加 // i18n-ignore'
  )
  process.exit(1)
}
console.log('✅ 寫死中文檢查通過（沒有超出基準）')
