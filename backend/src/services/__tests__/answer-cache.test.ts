import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../../types'
import {
  ANSWER_CACHE_PREFIX,
  checkSemanticCache,
  hashQuery,
  storeSemanticCache,
} from '../core/cache-log'
import { QueryService } from '../entry'
import { semanticCacheNode } from '../orchestrators/ai-graph/nodes/semantic-cache'
import { semanticCacheStep } from '../orchestrators/pipeline/steps/semantic-cache'

const query = '推薦我墾丁可以爬什麼12的路線'
const previousKey = `ai:ask:${hashQuery(query)}`
const current = { answer: '首選 Happy Crimper', sources: [], suggested_questions: [] }

describe('整份回答快取版本', () => {
  it('升級工具快取後不再讀取 v5 已混入他人資料的整份回答', async () => {
    const get = vi.fn(async (key: string) =>
      JSON.stringify(
        key.startsWith('ai:ask:v5:') ? { ...current, answer: '其他帳號的紀錄' } : current
      )
    )
    const DB = {
      prepare: () => ({
        bind: () => ({
          first: async () => null,
          all: async () => ({ results: [] }),
        }),
      }),
    }
    const service = new QueryService({ DB, CACHE: { get } } as unknown as Env)
    vi.spyOn(service, 'logQuery').mockResolvedValue('log-id')
    expect(await service.ask({ query: '我的完攀紀錄' }, 'bob')).toEqual(current)
    expect(get.mock.calls[0][0]).not.toMatch(/^ai:ask:v5:/)
  })

  it.each(['v5', 'v6'])('語意索引仍指向 %s 時不讀取舊回答', async (version) => {
    const get = vi.fn()
    const indexQuery = vi.fn(async () => ({
      matches: [{ score: 1, metadata: { cache_key: `ai:ask:${version}:${hashQuery(query)}` } }],
    }))
    const env = { CACHE: { get }, VECTOR_INDEX: { query: indexQuery } } as unknown as Env
    expect(await checkSemanticCache(env, [1], 0.95)).toBeNull()
    expect(get).not.toHaveBeenCalled()
  })

  it('舊版 KV 仍在有效期內時，只取新版回答，保留語系和歷史區隔', async () => {
    const get = vi.fn(async (key: string) =>
      JSON.stringify(key === previousKey ? { ...current, answer: '舊版清單' } : current)
    )
    const service = new QueryService({ CACHE: { get } } as unknown as Env)
    vi.spyOn(service, 'logQuery').mockResolvedValue('log-id')
    expect(await service.ask({ query })).toEqual(current)
    await service.ask({ query, locale: 'en' })
    await service.ask({ query, chat_history: [{ role: 'user', content: '墾丁' }] })
    const [base, english, followUp] = get.mock.calls.map(([key]) => key)
    expect(base).toMatch(/^ai:ask:v\d+:/)
    expect(english).toBe(`${base}:len`)
    expect(followUp).toBe(`${base}:h${hashQuery('墾丁')}`)
  })

  it('登入者的回答仍按帳號和個人偏好分隔', async () => {
    let style = '指力'
    const get = vi.fn(async (_key: string) => JSON.stringify(current))
    const DB = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => null,
          all: async () => ({
            results: sql.includes('user_ai_memory')
              ? [{ memory_key: 'preferred_style', content: style }]
              : [],
          }),
        }),
      }),
    }
    const service = new QueryService({ DB, CACHE: { get } } as unknown as Env)
    vi.spyOn(service, 'logQuery').mockResolvedValue('log-id')
    await service.ask({ query }, 'alice')
    await service.ask({ query }, 'bob')
    style = '平衡'
    await service.ask({ query }, 'alice')
    const keys = get.mock.calls.map(([key]) => key)
    expect(keys[0]).toMatch(/^ai:ask:v\d+:alice:/)
    expect(new Set(keys).size).toBe(3)
  })

  it('語意索引傳回舊版鍵時，即使相似度很高也不讀舊答案', async () => {
    const get = vi.fn(async (_key: string) => JSON.stringify(current))
    const indexQuery = vi.fn(async () => ({
      matches: [{ score: 1, metadata: { cache_key: previousKey } }],
    }))
    const env = { CACHE: { get }, VECTOR_INDEX: { query: indexQuery } } as unknown as Env
    expect(await checkSemanticCache(env, [1], 0.95)).toBeNull()
    expect(get).not.toHaveBeenCalled()
  })

  it('語意快取讀寫沿用相同版本篩選，低於門檻仍不命中', async () => {
    const get = vi.fn(async (_key: string) => JSON.stringify(current))
    const indexQuery = vi.fn()
    const upsert = vi.fn()
    const env = { CACHE: { get }, VECTOR_INDEX: { query: indexQuery, upsert } } as unknown as Env
    const service = new QueryService(env)
    vi.spyOn(service, 'logQuery').mockResolvedValue('log-id')
    await service.ask({ query })
    const key = get.mock.calls[0][0]
    await storeSemanticCache(env, 'sc:fixture', [1], key)
    const { metadata } = upsert.mock.calls[0][0][0]
    expect(metadata.cache_key).toBe(key)
    expect(metadata.type).not.toBe('query_cache')
    get.mockClear()
    indexQuery.mockResolvedValueOnce({ matches: [{ score: 0.9, metadata }] })
    expect(await checkSemanticCache(env, [1], 0.95)).toBeNull()
    expect(get).not.toHaveBeenCalled()
    indexQuery.mockResolvedValueOnce({ matches: [{ score: 1, metadata }] })
    expect(await checkSemanticCache(env, [1], 0.95)).toEqual(current)
    expect(indexQuery).toHaveBeenCalledWith(
      [1],
      expect.objectContaining({
        filter: { type: { $eq: metadata.type } },
      })
    )
    expect(get).toHaveBeenCalledWith(key)
  })

  it.each([
    'alice:g0:cards:abc',
    'alice:g0:abc',
    'alice:abc',
    'abc:hdef',
    'abc:p123',
    'abc:lde',
    'abc:lzh',
    'abc:lzh-cn',
    'alice:abc:lko',
    'abc:h123:lzh-CN',
    'abc:len:extra',
  ])('匿名語意索引拒絕非公開單輪鍵 %s，讀寫都不碰私人資料', async (suffix) => {
    const key = ANSWER_CACHE_PREFIX + suffix
    const get = vi.fn(async () => JSON.stringify(current))
    const upsert = vi.fn()
    const env = {
      CACHE: { get },
      VECTOR_INDEX: {
        upsert,
        query: async () => ({ matches: [{ score: 1, metadata: { cache_key: key } }] }),
      },
    } as unknown as Env
    await storeSemanticCache(env, 'sc:abc', [1], key)
    expect(await checkSemanticCache(env, [1], 0.95)).toBeNull()
    expect(get).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
  })

  it('同一句問題的五語系回答分別建索引，異語系指標不讀 KV', async () => {
    const get = vi.fn(async () => JSON.stringify(current))
    const upsert = vi.fn()
    const lookup = vi.fn()
    const env = { CACHE: { get }, VECTOR_INDEX: { query: lookup, upsert } } as unknown as Env
    const service = new QueryService(env)
    const ids = new Set<string>()
    const types = new Set<string>()
    for (const locale of ['zh', 'zh-CN', 'en', 'ja', 'ko'] as const) {
      const key = ANSWER_CACHE_PREFIX + 'abc' + (locale === 'zh' ? '' : ':l' + locale)
      await service.storeSemanticCache('sc:abc', [1], key)
      const { id, metadata } = upsert.mock.calls.at(-1)![0][0]
      ids.add(id)
      types.add(metadata.type)
      lookup.mockResolvedValue({ matches: [{ score: 1, metadata }] })
      get.mockClear()
      expect(await service.checkSemanticCache([1], 0.95, locale === 'zh' ? 'en' : 'zh')).toBeNull()
      expect(get).not.toHaveBeenCalled()
      expect(await service.checkSemanticCache([1], 0.95, locale)).toEqual(current)
      expect(get).toHaveBeenCalledWith(key)
      expect(lookup.mock.calls.at(-1)![1].filter.type.$eq).toEqual(metadata.type)
    }
    expect(ids.size).toBe(5)
    expect(types.size).toBe(5)
  })

  it.each([
    semanticCacheStep.execute,
    semanticCacheNode,
  ])('兩條語意查詢流程只對匿名單輪問題使用指定語系', async (run) => {
    const lookup = vi.fn().mockResolvedValue(null)
    type State = Parameters<typeof semanticCacheStep.execute>[0] &
      Parameters<typeof semanticCacheNode>[0]
    const state = {
      request: { query, locale: 'ja' },
      pipelineConfig: { semantic_cache_enabled: true, semantic_cache_threshold: 0.95 },
      earlyQueryVector: [1],
      queryService: { checkSemanticCache: lookup },
      isAnonymousNoHistory: false,
    }
    await run(state as unknown as State)
    expect(lookup).not.toHaveBeenCalled()
    state.isAnonymousNoHistory = true
    await run(state as unknown as State)
    expect(lookup).toHaveBeenCalledWith([1], 0.95, 'ja')
  })
})
