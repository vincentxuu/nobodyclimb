import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { format } from 'node:util'

// 使用專案鎖定的 Wrangler 所附 Miniflare 和 esbuild。
const wrangler = createRequire(import.meta.resolve('wrangler'))
const { Miniflare, Response } = wrangler('miniflare')
const { transform } = wrangler('esbuild')
const { code } = await transform(await readFile(new URL('./worker.ts', import.meta.url), 'utf8'), {
  loader: 'ts',
  format: 'esm',
})
const report = (...args) => process.stdout.write(format(...args) + '\n')
const dir = await mkdtemp(join(tmpdir(), 'trip-do-'))
let mode = 'slow'
const calls = {}
const resumeTimes = []
const forecastTimes = []
const start = () =>
  new Miniflare({
    modules: true,
    script: code,
    compatibilityDate: '2024-12-01',
    durableObjects: { TRIPS: { className: 'Trip', useSQLite: true } },
    durableObjectsPersist: dir,
    outboundService: async (req) => {
      const key = new URL(req.url).pathname.slice(1)
      assert.equal(new URL(req.url).hostname, 'fixture.invalid')
      const count = (calls[key] = (calls[key] ?? 0) + 1)
      if (mode === 'resume' && key === 'tides') resumeTimes.push(Date.now())
      if (mode === 'mixed' && key === 'forecast') forecastTimes.push(Date.now())
      if (mode === 'resume' && key === 'tides' && count === 1)
        return new Response(null, { status: 503 })
      if (mode === 'mixed' && key === 'forecast' && count === 1)
        return new Response(null, { status: 503 })
      if ((mode === 'slow' || mode === 'mixed') && key === 'tides') await sleep(26000)
      else await sleep(150)
      if (mode === 'fail' && (key === 'transit' || (key === 'forecast' && count === 1)))
        return new Response(null, { status: 503 })
      if (key === 'forecast') {
        const expires =
          mode === 'stale'
            ? Date.now() - 1000
            : mode === 'aging'
              ? Date.now() + 2000
              : Date.now() + 60000
        return new Response(JSON.stringify({ forecast: 'cloudy', expires_at: expires }))
      }
      if (key === 'venue')
        return new Response(
          JSON.stringify({ opening_hours: mode === 'stale' ? null : '09:00–18:00' })
        )
      return new Response(key + '-' + count)
    },
  })
let mf = start()
const ask = async (path, method = 'GET', headers = {}) => {
  const res = await mf.dispatchFetch('http://localhost/' + path, { method, headers })
  const body = await res.text()
  assert.equal(res.status, 200, body)
  assert.equal(res.headers.get('cache-control'), 'private, no-store')
  return JSON.parse(body).data
}
const states = (rows) => rows.map((r) => r.state)
try {
  await mf.ready
  const trials = []
  for (let attempt = 1; attempt <= 3; attempt++) {
    mode = 'stale'
    const begin = performance.now()
    const rows = await ask('alice/weather-' + attempt, 'POST')
    const weather = rows.find((r) => r.source === 'forecast')
    const hours = rows.find((r) => r.source === 'venue')
    assert.equal(weather.state, 'stale')
    assert.equal(weather.value, null)
    assert.ok(weather.expires_at < Date.now())
    assert.equal(hours?.state, 'unknown')
    assert.equal(hours.value, null)
    assert.deepEqual(calls, { forecast: 1, tides: 1, transit: 1, venue: 1 })
    trials.push({
      id: 'weather',
      attempt,
      tokens: 0,
      quota: 0,
      latencyMs: Math.ceil(performance.now() - begin),
      facts: { weatherStale: weather.state === 'stale', openingHours: hours.state },
    })
    for (const key of Object.keys(calls)) delete calls[key]
  }
  report('PASS stale forecast, missing opening hours', trials.length)
  mode = 'aging'
  const aging = await ask('alice/aging', 'POST')
  assert.equal(aging[0].state, 'ready')
  assert.equal(aging[0].value, 'cloudy')
  assert.equal(aging[3].value, '09:00–18:00')
  await sleep(Math.max(0, aging[0].expires_at - Date.now()) + 50)
  const expired = await ask('alice/aging')
  assert.equal(expired[0].state, 'stale')
  assert.equal(expired[0].value, null)
  assert.deepEqual(expired.slice(1), aging.slice(1))
  assert.deepEqual(calls, { forecast: 1, tides: 1, transit: 1, venue: 1 })
  report('PASS expiry rechecked without refetch')
  for (const key of Object.keys(calls)) delete calls[key]
  mode = 'resume'
  const queued = await ask('alice/resume', 'POST', { Prefer: 'respond-async' })
  assert.deepEqual(states(queued), ['loading', 'loading', 'loading', 'loading'])
  let partial = queued
  for (
    let n = 0;
    n < 40 &&
    partial.some((cell) =>
      cell.source === 'tides' ? cell.attempts === 0 : cell.state === 'loading'
    );
    n++
  ) {
    await sleep(50)
    partial = await ask('alice/resume')
  }
  assert.equal(partial[1].attempts, 1)
  assert.deepEqual(states(partial), ['ready', 'loading', 'ready', 'ready'])
  await mf.dispose()
  assert.equal(resumeTimes.length, 1, '重啟前尚未送出第二次請求')
  mf = start()
  await mf.ready
  let restored = await ask('alice/resume')
  for (let n = 0; n < 24 && restored[1].state === 'loading'; n++) {
    await sleep(250)
    restored = await ask('alice/resume')
  }
  assert.deepEqual(states(restored), ['ready', 'ready', 'ready', 'ready'])
  assert.deepEqual(restored[0], partial[0])
  assert.deepEqual(restored[2], partial[2])
  assert.deepEqual(calls, { forecast: 1, tides: 2, transit: 1, venue: 1 })
  assert.equal(resumeTimes.length, 2)
  assert.ok(resumeTimes[1] - resumeTimes[0] >= 1000)
  report('PASS retry delay across restart ms', resumeTimes[1] - resumeTimes[0])
  report('PASS alarm retry across runtime restart without replacing completed slots', calls)
  for (const key of Object.keys(calls)) delete calls[key]
  mode = 'fast'
  const fastStart = performance.now()
  const fast = await ask('alice/fast', 'POST')
  const fastTime = performance.now() - fastStart
  assert.ok(fastTime < 25000)
  assert.deepEqual(states(fast), ['ready', 'ready', 'ready', 'ready'])
  assert.deepEqual(calls, { forecast: 1, tides: 1, transit: 1, venue: 1 })
  report('PASS all four sources inside deadline ms', Math.round(fastTime))
  for (const key of Object.keys(calls)) delete calls[key]
  // 模擬潮汐來源超時，同時預報首輪失敗。重送不能重啟另三個來源。
  mode = 'mixed'
  const mixedStart = performance.now()
  const [partialA, partialB] = await Promise.all([
    ask('alice/mixed', 'POST'),
    ask('alice/mixed', 'POST'),
  ])
  const mixedMs = Math.ceil(performance.now() - mixedStart)
  report('Mixed response ms', mixedMs, states(partialA), calls)
  assert.ok(mixedMs < 25000)
  assert.deepEqual(partialA, partialB)
  assert.deepEqual(states(partialA), ['ready', 'loading', 'ready', 'ready'])
  assert.equal(forecastTimes.length, 2)
  assert.ok(forecastTimes[1] - forecastTimes[0] >= 1000)
  report('PASS forecast retry delay ms', forecastTimes[1] - forecastTimes[0])
  assert.equal(partialA[0].attempts, 2)
  assert.equal(partialA[0].value, 'cloudy')
  assert.equal(partialA[1].value, null)
  assert.deepEqual(calls, { forecast: 2, tides: 1, transit: 1, venue: 1 })
  const mixedDone = await ask('alice/mixed', 'POST')
  assert.deepEqual(states(mixedDone), ['ready', 'ready', 'ready', 'ready'])
  for (const i of [0, 2, 3]) assert.deepEqual(mixedDone[i], partialA[i])
  assert.deepEqual(calls, { forecast: 2, tides: 1, transit: 1, venue: 1 })
  report('PASS retry independent of slow source ms', Math.ceil(performance.now() - mixedStart))
  for (const key of Object.keys(calls)) delete calls[key]
  mode = 'slow'
  const before = performance.now()
  const draft = await ask('alice/one', 'POST')
  const elapsed = performance.now() - before
  report('Partial response ms', Math.round(elapsed), states(draft), calls)
  assert.ok(elapsed < 25000)
  assert.deepEqual(states(draft), ['ready', 'loading', 'ready', 'ready'])
  assert.equal(draft[1].value, null)
  assert.deepEqual(await ask('bob/one'), [])
  const complete = await ask('alice/one', 'POST')
  assert.deepEqual(states(complete), ['ready', 'ready', 'ready', 'ready'])
  assert.deepEqual(complete[0], draft[0])
  assert.deepEqual(complete[2], draft[2])
  assert.deepEqual(calls, { forecast: 1, tides: 1, transit: 1, venue: 1 })
  report('PASS completion ms', Math.round(performance.now() - before), 'retry and owner isolation')
  await mf.dispose()
  mf = start()
  assert.deepEqual(await ask('alice/one'), complete)
  report('PASS SQLite persisted after runtime restart')
  for (const key of Object.keys(calls)) delete calls[key]
  mode = 'fail'
  const [a, b] = await Promise.all([ask('bob/one', 'POST'), ask('bob/one', 'POST')])
  assert.deepEqual(a, b)
  assert.deepEqual(states(a), ['ready', 'ready', 'unavailable', 'ready'])
  assert.deepEqual(calls, { forecast: 2, tides: 1, transit: 2, venue: 1 })
  assert.equal(a[2].value, null)
  assert.deepEqual(await ask('alice/one'), complete)
  report(
    'PASS concurrent duplicate, selective retry, bounded failure, no cross-account writes',
    calls
  )
  mode = 'fast'
  await mf.dispose()
  mf = start()
  await mf.ready
  const retry = 'bob/one/retry/transit'
  const [c, d] = await Promise.all([ask(retry, 'POST'), ask(retry, 'POST')])
  assert.deepEqual(c, d)
  assert.equal(c[2].value, 'transit-3')
  assert.equal(c[2].attempts, 3)
  for (const i of [0, 1, 3]) assert.deepEqual(c[i], a[i])
  assert.deepEqual(await ask(retry, 'POST'), c)
  assert.deepEqual(await ask('alice/one/retry/transit', 'POST'), complete)
  assert.deepEqual(calls, { forecast: 2, tides: 1, transit: 3, venue: 1 })
  report('PASS concurrent single-cell retry after restart, no repeat of successful sources')
  for (const key of Object.keys(calls)) delete calls[key]
  mode = 'fail'
  const failed = await ask('bob/exhaust', 'POST')
  assert.equal(failed[2].state, 'unavailable')
  const exhausted = await ask('bob/exhaust/retry/transit', 'POST')
  assert.equal(exhausted[2].attempts, 3)
  assert.equal(exhausted[2].state, 'unavailable')
  await mf.dispose()
  mf = start()
  await mf.ready
  assert.deepEqual(await ask('bob/exhaust/retry/transit', 'POST'), exhausted)
  assert.deepEqual(calls, { forecast: 2, tides: 1, transit: 3, venue: 1 })
  report('PASS manual retry limit persists after restart')
  if (process.argv[2])
    await writeFile(
      process.argv[2],
      JSON.stringify(
        { model: 'rules-only', harness: 'trip-miniflare-v3', environment: 'local', trials },
        null,
        2
      ) + '\n',
      { flag: 'wx' }
    )
} finally {
  await mf.dispose()
  await rm(dir, { recursive: true, force: true })
}
