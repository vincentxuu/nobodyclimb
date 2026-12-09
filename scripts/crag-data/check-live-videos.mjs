/**
 * 檢查岩場頁的 YouTube 即時影像是否還在直播。
 *
 * 直播頻道重開直播時會換新的影片 ID，舊 ID 會變成「已結束的錄影」、「錄影無法播放」或私人影片，
 * 網站上的即時影像區塊就會壞掉。這支腳本讀線上 API 的 live_video_id，逐一檢查狀態。
 *
 * 判斷方式（抓 YouTube 觀看頁內嵌的 playabilityStatus / isLiveNow）：
 *  - 可播放且正在直播 → 正常
 *  - 可播放但沒在直播 → 直播已結束（播的是錄影）
 *  - 不可播放（私人、已刪除、錄影不提供） → 失效
 *  - YouTube 要求驗證「不是機器人」 → 無法判斷，只給警告（CI 的資料中心 IP 偶爾會被擋）
 *
 * 另外比對 repo 的 apps/web/src/data/crags/*.json，提醒 JSON 與資料庫不一致的地方
 * （網站讀的是資料庫，改 JSON 不會生效）。
 *
 * 用法：
 *   node scripts/crag-data/check-live-videos.mjs
 *   node scripts/crag-data/check-live-videos.mjs https://api-preview.nobodyclimb.cc/api/v1
 * 有失效的直播時以非 0 退出碼結束。
 */

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const API = (process.argv[2] ?? 'https://api.nobodyclimb.cc/api/v1').replace(/\/$/, '')
const CRAG_JSON_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../apps/web/src/data/crags')
const TIMEOUT_MS = 20_000
const isCI = !!process.env.GITHUB_ACTIONS

async function fetchCrags() {
  const res = await fetch(`${API}/crags`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) throw new Error(`GET ${API}/crags → HTTP ${res.status}`)
  const body = await res.json()
  return body.data ?? []
}

async function checkVideo(videoId) {
  const res = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'user-agent': 'Mozilla/5.0', 'accept-language': 'en' },
  })
  const html = await res.text()
  const status = html.match(/"playabilityStatus":\{"status":"([A-Z_]+)"/)?.[1]
  const reason = html.match(/"playabilityStatus":\{"status":"[A-Z_]+","reason":"([^"]*)"/)?.[1]
  const liveNow = html.match(/"isLiveNow":(true|false)/)?.[1]

  if (!status) return { state: 'unknown', detail: `抓不到播放狀態（HTTP ${res.status}）` }
  if (reason && /not a bot/i.test(reason)) return { state: 'unknown', detail: reason }
  if (status !== 'OK') return { state: 'broken', detail: `${status}${reason ? `：${reason}` : ''}` }
  if (liveNow !== 'true') return { state: 'ended', detail: '直播已結束，目前播的是錄影' }
  return { state: 'live', detail: '直播中' }
}

function readRepoLiveIds() {
  const ids = new Map()
  for (const file of readdirSync(CRAG_JSON_DIR).filter((f) => f.endsWith('.json'))) {
    const json = JSON.parse(readFileSync(join(CRAG_JSON_DIR, file), 'utf8'))
    const crag = json.crag ?? json
    if (crag.id) ids.set(crag.id, crag.liveVideoId ?? null)
  }
  return ids
}

const crags = await fetchCrags()
const repoIds = readRepoLiveIds()
const targets = crags.filter((c) => c.live_video_id)

const results = await Promise.all(
  targets.map(async (c) => {
    try {
      return { crag: c, ...(await checkVideo(c.live_video_id)) }
    } catch (e) {
      return { crag: c, state: 'unknown', detail: e.message }
    }
  })
)

const ICON = { live: '✅', ended: '❌', broken: '❌', unknown: '⚠️ ' }
const lines = [`即時影像檢查（${API}）`]
for (const r of results) {
  lines.push(`${ICON[r.state]} ${r.crag.name}（${r.crag.id}）${r.crag.live_video_id}：${r.detail}`)
}

const drift = crags
  .filter((c) => repoIds.has(c.id) && (repoIds.get(c.id) ?? null) !== (c.live_video_id ?? null))
  .map(
    (c) =>
      `${c.id}：資料庫 ${c.live_video_id ?? '（無）'}，repo JSON ${repoIds.get(c.id) ?? '（無）'}`
  )
if (drift.length) {
  lines.push(
    '',
    '⚠️  資料庫與 repo JSON 的 liveVideoId 不一致（網站讀資料庫）：',
    ...drift.map((d) => `   ${d}`)
  )
}

const failed = results.filter((r) => r.state === 'ended' || r.state === 'broken')
if (failed.length) {
  lines.push(
    '',
    `${failed.length} 個即時影像失效。到該頻道的「直播」分頁找現在的直播 ID，更新資料庫的 crags.live_video_id 與 repo JSON。`
  )
}

console.log(lines.join('\n'))

if (isCI) {
  for (const r of results.filter((x) => x.state === 'unknown'))
    console.log(
      `::warning title=即時影像無法判斷::${r.crag.id} ${r.crag.live_video_id}：${r.detail}`
    )
  for (const d of drift) console.log(`::warning title=liveVideoId 不一致::${d}`)
  for (const r of failed)
    console.log(`::error title=即時影像失效::${r.crag.id} ${r.crag.live_video_id}：${r.detail}`)
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import('node:fs')
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\`\`\`\n${lines.join('\n')}\n\`\`\`\n`)
  }
}

process.exit(failed.length ? 1 : 0)
