import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '../../types'
import {
  createLangfuseClient,
  createTrace,
  endSpan,
  flushLangfuse,
  logGeneration,
  logJudgeScores,
  startSpan,
} from '../langfuse'

type IngestionEvent = { type: string; body: { name?: string } }

/**
 * 模擬 Workers 的行為：ingestion 回應時間隨批次事件數增加（gatelane 逐筆寫入），
 * 只有在 flushLangfuse resolve 前已完成的請求才算送達——
 * waitUntil 結束後，沒被等待的 fetch 會被 runtime 取消。
 */
function stubIngestion() {
  const delivered: IngestionEvent[] = []
  let inFlight = 0
  const fetchMock = vi.fn(async (_url: string, init?: { body?: string }) => {
    const batch = (JSON.parse(init?.body ?? '{}').batch ?? []) as IngestionEvent[]
    inFlight++
    await new Promise((r) => setTimeout(r, 2 * batch.length))
    inFlight--
    delivered.push(...batch)
    return new Response(JSON.stringify({ successes: [], errors: [] }), {
      status: 207,
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { delivered, fetchMock, inFlight: () => inFlight }
}

const env = {
  LANGFUSE_PUBLIC_KEY: 'pk-test',
  LANGFUSE_SECRET_KEY: 'sk-test',
  LANGFUSE_BASEURL: 'https://gatelane.test',
} as unknown as Env

const JUDGE_RESULT = {
  groundedness: 0.9,
  quality: 3,
  constraint_ok: true,
  rawResponse: '{"groundedness": 0.9, "quality": 3, "constraint_ok": true}',
}

describe('flushLangfuse', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'debug').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('一個 pipeline 請求的事件（含最後的 judge score）在 flush resolve 時全部送達', async () => {
    const ingestion = stubIngestion()
    const langfuse = createLangfuseClient(env)
    const trace = createTrace(langfuse, {
      name: 'ai-ask',
      input: { query: 'q' },
    })!

    // 前面的 pipeline steps：每個 step 一個 span + 一次 LLM generation
    for (const step of ['classify', 'rewrite', 'retrieval', 'rerank', 'generation', 'judge']) {
      const span = startSpan(trace, step)
      logGeneration(span, {
        name: step,
        model: 'm',
        input: 'in',
        output: 'out',
      })
      if (step === 'judge') {
        logJudgeScores(span, JUDGE_RESULT, { model: 'judge-model' })
      }
      endSpan(span, { output: { ok: true } })
    }
    const reflection = startSpan(trace, 'self-reflection')
    endSpan(reflection)
    trace.update({ output: 'answer' })

    await flushLangfuse(langfuse)

    // trace 1 + update 1 + 7 個 span 各 create/update + 6 個 generation + 3 個 score
    expect(ingestion.delivered.map((e) => `${e.type}:${e.body.name ?? ''}`)).toHaveLength(
      2 + 7 * 2 + 6 + 3
    )
    const scoreNames = ingestion.delivered
      .filter((e) => e.type === 'score-create')
      .map((e) => e.body.name)
      .sort()
    expect(scoreNames).toEqual(['judge.constraint_ok', 'judge.groundedness', 'judge.quality'])
    expect(ingestion.inFlight()).toBe(0)
  })

  it('事件多到觸發多次自動 flush 時，每一批都在 flush resolve 前送達', async () => {
    const ingestion = stubIngestion()
    const langfuse = createLangfuseClient(env)
    const trace = createTrace(langfuse, {
      name: 'ai-ask',
      input: { query: 'q' },
    })!
    for (let i = 0; i < 95; i++) {
      logGeneration(trace, {
        name: `g${i}`,
        model: 'm',
        input: 'in',
        output: 'out',
      })
    }
    logJudgeScores(trace, JUDGE_RESULT, { model: 'judge-model' })

    await flushLangfuse(langfuse)

    expect(ingestion.inFlight()).toBe(0)
    expect(ingestion.delivered).toHaveLength(1 + 95 + 3)
    expect(ingestion.fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('沒有 keys 時不建立 client，flush 直接返回', async () => {
    const ingestion = stubIngestion()
    const langfuse = createLangfuseClient({} as Env)
    expect(langfuse).toBeNull()
    await flushLangfuse(langfuse)
    expect(ingestion.fetchMock).not.toHaveBeenCalled()
  })
})
