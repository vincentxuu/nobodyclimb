/**
 * 部署後冒煙：抓已部署站台的 en / ko / zh-CN 頁面，找出畫面上漏翻的文字。
 *
 * 靜態檢查（check-i18n / check-hardcoded）看的是原始碼；這支看的是實際輸出的 HTML，
 * 能抓到 server 端拼字串、第三方元件、錯誤路由 fallback 到 zh 等原始碼看不出來的漏翻。
 *
 * 只檢查「頁面骨架是 UI 文字」的列表頁。岩場、人物誌等詳情頁會帶資料庫內容（名稱、地址
 * 本來就是中文），不在檢查範圍。
 *
 * 檢查範圍：<title>、meta description / og:title / og:description、可見文字
 * （去掉 script / style / noscript）。
 *
 * 用法：
 *   node scripts/i18n/smoke-locales.mjs https://nobodyclimb.cc
 *   node scripts/i18n/smoke-locales.mjs https://preview.nobodyclimb.cc
 * 有頁面漏出中文或回應非 200 時以非 0 退出碼結束。
 */

import { toZhCN } from './gen-zh-cn.mjs'

const BASE = (process.argv[2] ?? 'https://nobodyclimb.cc').replace(/\/$/, '')

// 只放 UI 骨架為主的列表頁（不含語系前綴）
const PATHS = [
  '',
  '/crag',
  '/gym',
  '/biography',
  '/videos',
  '/gallery',
  '/about',
  '/blog',
  '/games/rope-system',
  '/quiz',
  '/search',
]

// 頁面本來就該顯示原文的文字（語言切換器上的語言名稱等）
const ALLOWED = new Set(['繁中', '简中', '日本語', '繁體中文', '简体中文'])
const HAN = /[\u3400-\u9fff\uf900-\ufaff]/

/**
 * 各語系「漏翻」的判斷方式：
 *  - en / ko：出現漢字就是漏翻
 *  - zh-CN：文字轉成簡體後應該不變；會變代表漏出繁體
 *  - ja 本來就會用漢字、zh 是原文，無法用字元判斷，不檢查
 */
const LEAK_RULES = {
  en: (t) => HAN.test(t),
  ko: (t) => HAN.test(t),
  'zh-CN': (t) => toZhCN(t) !== t,
}
const PAGES = Object.keys(LEAK_RULES).flatMap((locale) =>
  PATHS.map((p) => ({ locale, path: `/${locale}${p}` }))
)

// 手動驗收要求每頁都能核對；既有部署 job 保留全站 403 只警告的政策。
const internal = process.argv.includes('--preview-bindings')
const strict = internal || process.argv.includes('--strict')
let fetchPage = fetch
const TIMEOUT_MS = 20_000

function decode(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Number.parseInt(n, 16)))
}

function leakedText(html, isLeak) {
  const found = []
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]
  if (title) found.push(['title', decode(title)])
  for (const m of html.matchAll(/<meta\s[^>]*>/gi)) {
    const tag = m[0]
    if (!/(name|property)="(description|og:title|og:description)"/i.test(tag)) continue
    const content = /content="([^"]*)"/i.exec(tag)?.[1]
    if (content) found.push(['meta', decode(content)])
  }
  const body = html
    .replace(/<head[\s\S]*?<\/head>/i, '')
    .replace(/<(script|style|noscript|template)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
  for (const chunk of body.split(/<[^>]+>/)) {
    const text = decode(chunk).trim()
    if (text) found.push(['text', text])
  }
  return found.filter(([, t]) => isLeak(t) && !ALLOWED.has(t))
}

async function check({ locale, path }) {
  const url = `${BASE}${path}`
  try {
    const res = await fetchPage(url, {
      redirect: strict ? 'error' : 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'user-agent': 'nobodyclimb-i18n-smoke',
        'accept-language': locale,
        // NBC_CI_TOKEN：讓 Cloudflare WAF 規則豁免 CI（見 docs/release-process.md）
        ...(!internal && process.env.NBC_CI_TOKEN && { 'x-nbc-ci': process.env.NBC_CI_TOKEN }),
      },
    })
    const ray = res.headers.get('cf-ray')
    const challenge = res.headers.get('cf-mitigated') === 'challenge'
    if (res.status !== 200 || challenge) {
      const reason = challenge ? 'Cloudflare challenge' : 'HTTP'
      return {
        path,
        status: res.status,
        error: `${reason} ${res.status}${ray ? ' Ray ID ' + ray : ''}`,
      }
    }
    const html = await res.text()
    if (strict) {
      const lang = /<html\b[^>]*\slang=["']([^"']+)["']/i.exec(html)?.[1]
      if (
        !/^text\/html\b/i.test(res.headers.get('content-type') ?? '') ||
        lang !== locale ||
        !/<title[^>]*>[^<]+<\/title>/i.test(html) ||
        !/<body\b/i.test(html)
      ) {
        return { path, error: `無法核對 ${locale} 的 HTML` }
      }
    }
    return { path, leaks: leakedText(html, LEAK_RULES[locale]) }
  } catch (e) {
    return { path, error: e.message }
  }
}

async function verify() {
  if (!internal) return Promise.all(PAGES.map(check))
  if (BASE !== 'https://preview.nobodyclimb.cc') throw new Error('內部檢查僅允許 Preview')
  const { connectPreview } = await import('../release/preview/bindings.mjs')
  const session = await connectPreview('web')
  try {
    fetchPage = session.fetch
    return await Promise.all(PAGES.map(check))
  } finally {
    await session.dispose()
  }
}
const results = await verify()

// 全部頁面都回 403：網站的防護（例如 Cloudflare 擋資料中心 IP）擋下了這台機器，
// 不是翻譯問題，也看不到內容。給警告但不讓部署失敗；只要有頁面拿到內容就照常檢查。
// 要讓 CI 真的檢查到，需在 Cloudflare 為這個檢查開放存取（見 apps/web/messages/README.md）。
if (!strict && results.every((r) => r.status === 403)) {
  const msg = `所有頁面都回 HTTP 403，${BASE} 的防護擋下了這台機器，這次無法檢查漏翻（${results[0].error}）`
  console.log(process.env.GITHUB_ACTIONS ? `::warning title=i18n smoke check::${msg}` : `⚠️  ${msg}`)
  process.exit(0)
}
let failed = 0
for (const r of results) {
  if (r.error) {
    failed++
    console.error(`❌ ${r.path}：${r.error}`)
  } else if (r.leaks.length) {
    failed++
    console.error(`❌ ${r.path}：疑似漏翻 ${r.leaks.length} 處`)
    for (const [where, t] of r.leaks.slice(0, 10))
      console.error(`     [${where}] ${t.slice(0, 80)}`)
  } else {
    console.log(`✅ ${r.path}`)
  }
}
if (failed) {
  console.error(`\n${failed}/${PAGES.length} 個頁面有問題（${BASE}）`)
  process.exit(strict && results.some((r) => r.error) ? 2 : 1)
}
console.log(
  `\n✅ ${PAGES.length} 個頁面（${Object.keys(LEAK_RULES).join(' / ')}）都沒有漏翻（${BASE}）`
)
