import { describe, expect, it, vi } from 'vitest'
import {
  buildDatasetItemBody,
  buildRunItemBody,
  DatasetRunRecorder,
  datasetItemId,
} from '../lib/langfuse-dataset-run'

const tc = {
  id: 'GT-001',
  query: '龍洞有哪些 5.10 的路線？',
  category: 'simple',
  ci: true,
  expected_tool: 'search_routes',
  expected_answer_keywords: ['龍洞', '5.10'],
  ground_truth_answer: '龍洞有多條 5.10 等級的路線',
}

function okFetch() {
  return vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) => new Response('{}', { status: 200 })
  )
}

function recorder(fetchImpl: typeof fetch, log = vi.fn()) {
  return new DatasetRunRecorder({
    baseUrl: 'https://lf.example/',
    publicKey: 'pk',
    secretKey: 'sk',
    datasetName: 'nobodyclimb-golden',
    runName: 'abc1234-api-preview.nobodyclimb.cc',
    runDescription: 'golden eval',
    runMetadata: {
      api_url: 'https://api-preview.nobodyclimb.cc',
      git_commit: 'abc1234',
      eval_mode: 'ci',
    },
    fetchImpl,
    log,
  })
}

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string)

describe('datasetItemId', () => {
  it('有題目 id 時以 dataset 名稱加題目 id 組成，重跑結果相同', () => {
    expect(datasetItemId('nobodyclimb-golden', tc)).toBe('nobodyclimb-golden:GT-001')
    expect(datasetItemId('nobodyclimb-golden', { ...tc, query: '改過的題目文字' })).toBe(
      'nobodyclimb-golden:GT-001'
    )
  })

  it('沒有題目 id 時改用題目文字 hash，同文字同 id、不同文字不同 id', () => {
    const a = datasetItemId('ds', { query: '龍洞有哪些路線？' })
    expect(a).toMatch(/^ds:q-[0-9a-f]{16}$/)
    expect(datasetItemId('ds', { query: '  龍洞有哪些路線？ ' })).toBe(a)
    expect(datasetItemId('ds', { query: '大砲岩有哪些路線？' })).not.toBe(a)
  })
})

describe('payloads', () => {
  it('dataset item：input 是題目，expectedOutput 帶預期答案，metadata 帶分類', () => {
    expect(buildDatasetItemBody('nobodyclimb-golden', tc)).toEqual({
      datasetName: 'nobodyclimb-golden',
      id: 'nobodyclimb-golden:GT-001',
      input: { query: tc.query },
      expectedOutput: {
        expected_tool: 'search_routes',
        expected_answer_keywords: ['龍洞', '5.10'],
        ground_truth_answer: '龍洞有多條 5.10 等級的路線',
      },
      metadata: { case_id: 'GT-001', category: 'simple', ci: true },
    })
  })

  it('dataset item 帶上 forbidden_answer_keywords，方便在 gatelane 對照', () => {
    const body = buildDatasetItemBody('nobodyclimb-golden', {
      ...tc,
      forbidden_answer_keywords: ['觸口'],
    })
    expect(body.expectedOutput).toMatchObject({ forbidden_answer_keywords: ['觸口'] })
  })

  it('dataset item metadata 帶上 tags，方便在 gatelane 篩出 router holdout 題組', () => {
    const body = buildDatasetItemBody('nobodyclimb-golden', { ...tc, tags: ['router-holdout'] })
    expect(body.metadata).toMatchObject({ tags: ['router-holdout'] })
  })

  it('run item 連結 item id 與 trace id，帶 run 描述與 metadata', () => {
    expect(
      buildRunItemBody(
        { runName: 'r1', runDescription: 'd', runMetadata: { git_commit: 'abc' } },
        'ds:GT-001',
        'trace-1'
      )
    ).toEqual({
      runName: 'r1',
      runDescription: 'd',
      metadata: { git_commit: 'abc' },
      datasetItemId: 'ds:GT-001',
      traceId: 'trace-1',
    })
  })
})

describe('DatasetRunRecorder', () => {
  it('建立 dataset、upsert 題目、連結 run item，打對的 endpoint 並帶 basic auth', async () => {
    const fetchMock = okFetch()
    const r = recorder(fetchMock as unknown as typeof fetch)
    expect(await r.prepare([tc])).toBe(1)
    expect(await r.link(tc, 'trace-1')).toBe(true)

    const urls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(urls).toEqual([
      'https://lf.example/api/public/v2/datasets',
      'https://lf.example/api/public/dataset-items',
      'https://lf.example/api/public/dataset-run-items',
    ])
    expect(bodyOf(fetchMock.mock.calls[0])).toMatchObject({ name: 'nobodyclimb-golden' })
    const headers = (fetchMock.mock.calls[2][1] as RequestInit).headers as Record<string, string>
    expect(headers.Authorization).toBe(`Basic ${Buffer.from('pk:sk').toString('base64')}`)
    expect(bodyOf(fetchMock.mock.calls[2])).toEqual({
      runName: 'abc1234-api-preview.nobodyclimb.cc',
      runDescription: 'golden eval',
      metadata: {
        api_url: 'https://api-preview.nobodyclimb.cc',
        git_commit: 'abc1234',
        eval_mode: 'ci',
      },
      datasetItemId: 'nobodyclimb-golden:GT-001',
      traceId: 'trace-1',
    })
    expect(r.summary()).toMatchObject({ itemsUpserted: 1, linked: 1, failed: 0, skippedNoTrace: 0 })
  })

  it('沒有 trace id 時不呼叫 API，記為略過', async () => {
    const fetchMock = okFetch()
    const r = recorder(fetchMock as unknown as typeof fetch)
    await r.prepare([tc])
    fetchMock.mockClear()
    expect(await r.link(tc, null)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(r.summary().skippedNoTrace).toBe(1)
  })

  it('網路錯誤與 5xx 不丟例外，只記 log 與失敗數', async () => {
    const log = vi.fn()
    const fetchMock = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    const r = recorder(fetchMock as unknown as typeof fetch, log)
    await expect(r.prepare([tc])).resolves.toBe(0)
    await expect(r.link(tc, 'trace-1')).resolves.toBe(false)
    expect(log).toHaveBeenCalled()

    const fetch500 = vi.fn(async () => new Response('boom', { status: 500 }))
    const r2 = recorder(fetch500 as unknown as typeof fetch, vi.fn())
    await expect(r2.prepare([tc])).resolves.toBe(0)
    expect(r.summary()).toMatchObject({ linked: 0, failed: 1 })
  })

  it('upsert 成功但 run item 失敗時記為失敗，不丟例外', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('/dataset-run-items')
        ? new Response('nope', { status: 500 })
        : new Response('{}', { status: 200 })
    )
    const r = recorder(fetchMock as unknown as typeof fetch, vi.fn())
    await r.prepare([tc])
    await expect(r.link(tc, 'trace-1')).resolves.toBe(false)
    expect(r.summary()).toMatchObject({ itemsUpserted: 1, linked: 0, failed: 1 })
  })

  it('401 之後停止呼叫，避免每題都重複失敗', async () => {
    const fetchMock = vi.fn(async () => new Response('unauthorized', { status: 401 }))
    const r = recorder(fetchMock as unknown as typeof fetch, vi.fn())
    await r.prepare([tc, { ...tc, id: 'GT-002' }])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
