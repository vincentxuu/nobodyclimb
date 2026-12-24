import { describe, expect, it, vi } from 'vitest'
import {
  aggregateJudgeScores,
  summarizeServerJudge,
  collectJudgeScores,
  fetchTraceJudgeScores,
  scoreValue,
  type ScoresByTrace,
} from '../lib/judge-scores'

const cfg = { baseUrl: 'https://gatelane.example/api/public', publicKey: 'pk', secretKey: 'sk' }

type Score = { name: string; value?: unknown; stringValue?: string | null }

/** 模擬 gatelane GET /v1/scores?traceId=：scoresFor(traceId, 第幾次查這個 trace) 決定回傳 */
function mockGatelane(scoresFor: (traceId: string, call: number) => Score[] | 'error') {
  const calls = new Map<string, number>()
  const fetchImpl = vi.fn(async (url: string | URL | Request) => {
    const u = new URL(String(url))
    const traceId = u.searchParams.get('traceId') ?? ''
    const n = (calls.get(traceId) ?? 0) + 1
    calls.set(traceId, n)
    const scores = scoresFor(traceId, n)
    if (scores === 'error') return new Response('boom', { status: 500 })
    return new Response(JSON.stringify({ scores }), { status: 200 })
  })
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls, mock: fetchImpl }
}

const judged = (g: number, q: number, ok = 1): Score[] => [
  { name: 'judge.groundedness', value: g },
  { name: 'judge.quality', value: q },
  { name: 'judge.constraint_ok', value: ok, stringValue: ok ? 'True' : 'False' },
]

/** 假時鐘：sleep 推進時間，不真的等 */
function fakeClock() {
  let t = 0
  return { now: () => t, sleep: async (ms: number) => void (t += ms) }
}

describe('scoreValue', () => {
  it('數值、布林與 BOOLEAN 的 stringValue', () => {
    expect(scoreValue({ value: 0.8 })).toBe(0.8)
    expect(scoreValue({ value: null, stringValue: 'True' })).toBe(1)
    expect(scoreValue({ value: null, stringValue: 'False' })).toBe(0)
    expect(scoreValue({ value: true })).toBe(1)
    expect(scoreValue({ value: 'pass' })).toBeNull()
  })
})

describe('fetchTraceJudgeScores', () => {
  it('打 /v1/scores（去掉 /api/public）、帶 Basic auth、只留 judge 系列分數', async () => {
    const { fetchImpl, mock } = mockGatelane(() => [
      ...judged(0.9, 3),
      { name: 'judge_shadow.groundedness', value: 0.7 },
      { name: 'user_feedback', value: 1 },
    ])
    const s = await fetchTraceJudgeScores({ ...cfg, fetchImpl }, 'tr-1')
    expect(s).toEqual({
      'judge.groundedness': 0.9,
      'judge.quality': 3,
      'judge.constraint_ok': 1,
      'judge_shadow.groundedness': 0.7,
    })
    const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://gatelane.example/v1/scores?traceId=tr-1&limit=1000')
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('pk:sk').toString('base64')}`
    )
  })

  it('同名分數取第一筆（最新）；HTTP 錯誤回 null', async () => {
    const { fetchImpl } = mockGatelane((id) =>
      id === 'bad'
        ? 'error'
        : [
            { name: 'judge.quality', value: 4 },
            { name: 'judge.quality', value: 1 },
          ]
    )
    const log = vi.fn()
    expect(await fetchTraceJudgeScores({ ...cfg, fetchImpl, log }, 'ok')).toEqual({ 'judge.quality': 4 })
    expect(await fetchTraceJudgeScores({ ...cfg, fetchImpl, log }, 'bad')).toBeNull()
    expect(log).toHaveBeenCalled()
  })
})

describe('collectJudgeScores', () => {
  it('分數延遲到達：輪詢直到全部有主 judge 分數', async () => {
    // tr-a 立刻有；tr-b 第 3 次查才有
    const { fetchImpl, calls } = mockGatelane((id, n) =>
      id === 'tr-a' || n >= 3 ? judged(0.9, 3) : []
    )
    const clock = fakeClock()
    const { scores, waitedMs } = await collectJudgeScores({ ...cfg, fetchImpl }, ['tr-a', 'tr-b'], {
      maxWaitMs: 60_000,
      pollIntervalMs: 10_000,
      stableRounds: 5,
      ...clock,
    })
    expect(scores.get('tr-b')?.['judge.groundedness']).toBe(0.9)
    expect(waitedMs).toBe(20_000)
    // tr-a 只在第一輪與最後補查時查
    expect(calls.get('tr-a')).toBe(2)
  })

  it('沒跑 judge 的 trace 永遠沒分數：coverage 不再變就提早結束，不等滿', async () => {
    const { fetchImpl } = mockGatelane((id) => (id === 'tr-judged' ? judged(0.8, 2) : []))
    const clock = fakeClock()
    const { scores, waitedMs } = await collectJudgeScores(
      { ...cfg, fetchImpl },
      ['tr-judged', 'tr-sql'],
      { maxWaitMs: 600_000, pollIntervalMs: 15_000, stableRounds: 2, ...clock }
    )
    expect(waitedMs).toBe(30_000)
    expect(scores.get('tr-sql')).toEqual({})
  })

  it('有上限的等待：分數一直沒到就在 maxWait 停', async () => {
    const { fetchImpl } = mockGatelane(() => [])
    const clock = fakeClock()
    const { waitedMs } = await collectJudgeScores({ ...cfg, fetchImpl }, ['tr-x'], {
      maxWaitMs: 25_000,
      pollIntervalMs: 10_000,
      stableRounds: 100,
      ...clock,
    })
    expect(waitedMs).toBe(25_000)
  })

  it('maxWait 0 只查一次；查詢失敗記成 null，之後成功會覆蓋', async () => {
    const once = mockGatelane(() => [])
    await collectJudgeScores({ ...cfg, fetchImpl: once.fetchImpl }, ['t1', 't1'], {
      maxWaitMs: 0,
      ...fakeClock(),
    })
    expect(once.mock).toHaveBeenCalledTimes(1)

    const flaky = mockGatelane((_, n) => (n === 1 ? 'error' : judged(0.5, 2)))
    const { scores } = await collectJudgeScores(
      { ...cfg, fetchImpl: flaky.fetchImpl, log: () => {} },
      ['t2'],
      { maxWaitMs: 30_000, pollIntervalMs: 10_000, ...fakeClock() }
    )
    expect(scores.get('t2')?.['judge.quality']).toBe(2)
  })
})

describe('aggregateJudgeScores', () => {
  const scores: ScoresByTrace = new Map<string, Record<string, number> | null>([
    ['t1', { 'judge.groundedness': 1, 'judge.quality': 4, 'judge.constraint_ok': 1 }],
    ['t2', { 'judge.groundedness': 0.5, 'judge.quality': 2, 'judge.constraint_ok': 0, 'judge_shadow.groundedness': 0.6 }],
    ['t3', {}],
    ['t4', null],
  ])
  const items = [
    { id: 'GT-1', traceId: 't1', category: 'simple', path: 'search_routes' },
    { id: 'GT-2', traceId: 't2', category: 'complex', path: 'search_routes' },
    { id: 'GT-3', traceId: 't3', category: 'simple', path: 'search_sql' },
    { id: 'GT-4', traceId: 't4', category: 'general-knowledge', path: 'general_knowledge' },
    { id: 'GT-5', traceId: null, category: 'simple', path: 'search_routes' },
  ]

  it('平均只算有分數的題目，缺分數不當 0；coverage 與查詢失敗分開計', () => {
    const r = aggregateJudgeScores(items, scores, 1234)
    expect(r.scores['judge.groundedness']).toEqual({ avg: 0.75, count: 2 })
    expect(r.scores['judge.quality']).toEqual({ avg: 3, count: 2 })
    expect(r.scores['judge.constraint_ok']).toEqual({ avg: 0.5, count: 2 })
    expect(r.scores['judge_shadow.groundedness']).toEqual({ avg: 0.6, count: 1 })
    // 沒有 trace id 的 GT-5 不計入分母
    expect(r.traced).toBe(4)
    expect(r.judged).toBe(2)
    expect(r.coverage).toBe(0.5)
    expect(r.fetch_errors).toBe(1)
    expect(r.waited_ms).toBe(1234)
    expect(r.items.map((i) => i.id)).toEqual(['GT-1', 'GT-2', 'GT-3', 'GT-4'])
  })

  it('依路徑與分類分組回報 coverage', () => {
    const r = aggregateJudgeScores(items, scores)
    expect(r.by_path.search_routes).toMatchObject({ traced: 2, judged: 2, coverage: 1 })
    expect(r.by_path.search_sql).toMatchObject({ traced: 1, judged: 0, coverage: 0, scores: {} })
    expect(r.by_path.general_knowledge).toMatchObject({ traced: 1, judged: 0 })
    expect(r.by_category.simple).toMatchObject({ traced: 2, judged: 1, coverage: 0.5 })
    expect(r.by_category.simple.scores['judge.groundedness']).toEqual({ avg: 1, count: 1 })
  })
})

it('後端評分只計入應評且兩項分數完整的答案，零分仍屬完整', () => {
  expect(summarizeServerJudge([
    { judge_expected: true, groundedness_score: 0, auto_score: 0 },
    { judge_expected: true, groundedness_score: null, auto_score: 1 },
    { judge_expected: true, groundedness_score: 1 },
    { judge_expected: false },
    {},
  ])).toEqual({ expected: 3, complete: 1, skipped: 1, unknown: 1 })
})
