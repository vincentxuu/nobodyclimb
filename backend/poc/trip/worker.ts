// 僅由本機 Miniflare 載入。沒有部署設定、外部憑證或正式行程寫入。
import { DurableObject } from 'cloudflare:workers'

interface Env {
  TRIPS: DurableObjectNamespace<Trip>
}
const sources = ['forecast', 'transit', 'tides', 'venue'] as const
type Cell = {
  source: (typeof sources)[number]
  state: 'loading' | 'ready' | 'unavailable' | 'unknown' | 'stale'
  attempts: number
  value: string | null
  fetched_at: number | null
}

// 合成來源以毫秒表示預報的有效期限。過期後保留時間，不再送出舊預報。
function forecast(value: string) {
  const item = JSON.parse(value)
  if (
    typeof item?.forecast !== 'string' ||
    !item.forecast.trim() ||
    !Number.isSafeInteger(item.expires_at) ||
    item.expires_at <= 0
  )
    throw new Error('invalid forecast')
  return item as { forecast: string; expires_at: number }
}

function display(cell: Cell) {
  if (cell.source !== 'forecast' || cell.state !== 'ready') return cell
  try {
    const item = forecast(cell.value ?? '')
    if (item.expires_at <= Date.now())
      return { ...cell, state: 'stale', expires_at: item.expires_at, value: null }
    return { ...cell, expires_at: item.expires_at, value: item.forecast }
  } catch {
    return { ...cell, state: 'unknown', value: null }
  }
}

export class Trip extends DurableObject<Env> {
  private get sql() {
    return this.ctx.storage.sql
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS cells (
   source TEXT PRIMARY KEY, state TEXT NOT NULL DEFAULT 'loading',
   attempts INTEGER NOT NULL DEFAULT 0, value TEXT, fetched_at INTEGER
  )`)
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS backoff (source TEXT PRIMARY KEY, retry_at INTEGER NOT NULL)'
    )
    this.sql.exec('CREATE TABLE IF NOT EXISTS manual_retry (source TEXT PRIMARY KEY)')
  }

  private active = false
  private readonly manual = new Map<string, Promise<void>>()
  private rows() {
    return this.sql.exec<Cell>('SELECT * FROM cells ORDER BY source').toArray()
  }

  async read() {
    const rows = this.rows()
    // Miniflare 重啟後，SQLite 有待補資料但舊 alarm 可能不再喚醒。
    // 只在冷啟動後第一次讀取時恢復，避免輪詢重設正在執行的工作。
    if (!this.active && rows.some((cell) => cell.state === 'loading')) {
      this.active = true
      const due = await this.ctx.storage.getAlarm()
      // 寫回完全相同的時間不會重新排程。保留退避期限，再往後移一個 tick。
      await this.ctx.storage.setAlarm(Math.max(Date.now(), due ?? 0) + 10)
    }
    return rows.map(display)
  }

  async start() {
    const existing = this.rows()
    if (existing.length) return this.read()
    this.active = true
    // 同一個物件只初始化一次。一次排程負責所有格子。
    for (const source of sources) this.sql.exec('INSERT INTO cells (source) VALUES (?)', source)
    await this.ctx.storage.setAlarm(Date.now() + 10)
    return this.rows()
  }

  // 每格最多兩次自動嘗試。兩次都失敗才開放一次手動重試。
  async retry(source: string) {
    const allowed = this.sql
      .exec(
        `INSERT OR IGNORE INTO manual_retry(source)
      SELECT source FROM cells WHERE source=? AND state='unavailable' AND attempts=2
      RETURNING source`,
        source
      )
      .toArray()
    if (allowed.length) {
      const [cell] = this.sql
        .exec<Cell>("UPDATE cells SET state='loading' WHERE source=? RETURNING *", source)
        .toArray()
      this.active = true
      // 既有 alarm 可能還在等其他來源。立即重試這一格，讓下一次 alarm 共用同一個工作。
      const task = this.load(cell).finally(() => this.manual.delete(source))
      this.manual.set(source, task)
      this.ctx.waitUntil(task)
      await this.ctx.storage.setAlarm(Date.now() + 10)
    }
    return this.read()
  }

  // 各來源獨立退避，避免較慢的請求拖住其他格子的第二次嘗試。
  private async load({ source, attempts }: Cell) {
    const limit = this.sql.exec('SELECT source FROM manual_retry WHERE source=?', source).toArray()
      .length
      ? 3
      : 2
    const retryAt = this.sql
      .exec<{ retry_at: number }>('SELECT retry_at FROM backoff WHERE source=?', source)
      .toArray()[0]?.retry_at
    if (retryAt) await this.waitUntilRetry(retryAt)
    while (attempts < limit) {
      // 送出前就扣除嘗試次數，重啟後不補回已送出的請求。
      const claimed = this.sql
        .exec(
          "UPDATE cells SET attempts=attempts+1 WHERE source=? AND state='loading' AND attempts=? RETURNING source",
          source,
          attempts
        )
        .toArray()
      if (!claimed.length) return
      attempts++
      try {
        const res = await fetch('https://fixture.invalid/' + source, {
          signal: AbortSignal.timeout(30000),
        })
        if (!res.ok) throw new Error('source unavailable')
        const value = await res.text()
        if (!value.trim()) throw new Error('empty result')
        if (source === 'forecast') forecast(value)
        const hours = source === 'venue' ? JSON.parse(value)?.opening_hours : value
        const result = typeof hours === 'string' && hours.trim() ? hours : null
        this.sql.exec(
          "UPDATE cells SET state=?,value=?,fetched_at=? WHERE source=? AND state='loading'",
          result === null ? 'unknown' : 'ready',
          result,
          Date.now(),
          source
        )
        return
      } catch {
        if (attempts >= limit) break
        const next = Date.now() + 1000
        this.sql.exec('INSERT OR REPLACE INTO backoff (source,retry_at) VALUES (?,?)', source, next)
        await this.waitUntilRetry(next)
      }
    }
    this.sql.exec(
      "UPDATE cells SET state='unavailable' WHERE source=? AND state='loading' AND attempts=?",
      source,
      attempts
    )
  }

  private async waitUntilRetry(due: number) {
    const delay = due - Date.now()
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
  }

  async alarm() {
    this.active = true
    const pending = this.rows().filter((cell) => cell.state === 'loading')
    await Promise.all(pending.map((cell) => this.manual.get(cell.source) ?? this.load(cell)))
    if (this.rows().some((cell) => cell.state === 'loading'))
      await this.ctx.storage.setAlarm(Date.now() + 10)
  }
}

export default {
  async fetch(req: Request, env: Env) {
    // 模擬兩位已驗證的測試使用者，不能用於正式身分認證。
    const match = /^\/(alice|bob)\/([a-z0-9-]+)(?:\/retry\/([a-z]+))?$/.exec(
      new URL(req.url).pathname
    )
    if (
      !match ||
      !['POST', 'GET'].includes(req.method) ||
      (match[3] && (req.method !== 'POST' || !sources.some((s) => s === match[3])))
    )
      return Response.json({ success: false, error: 'Invalid fixture' }, { status: 400 })
    const deadline = Date.now() + 22000
    const trip = env.TRIPS.getByName(match[1] + ':' + match[2])
    const retrySource = match[3]
    let data = retrySource
      ? await trip.retry(retrySource)
      : req.method === 'POST'
        ? await trip.start()
        : await trip.read()
    while (
      req.method === 'POST' &&
      req.headers.get('Prefer') !== 'respond-async' &&
      // 重新起草等待所有格，單格重試只等待該來源。
      data.some(
        (cell) => cell.state === 'loading' && (!retrySource || cell.source === retrySource)
      ) &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(750, deadline - Date.now())))
      data = await trip.read()
    }
    return Response.json(
      { success: true, data },
      { headers: { 'Cache-Control': 'private, no-store' } }
    )
  },
} satisfies ExportedHandler<Env>
