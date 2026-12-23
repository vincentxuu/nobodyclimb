import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../../types'
import { checkSemanticCache, hashQuery, storeSemanticCache } from '../core/cache-log'
import { QueryService } from '../entry'

const query = '推薦我墾丁可以爬什麼12的路線'
const previousKey = `ai:ask:${hashQuery(query)}`
const current = { answer: '首選 Happy Crimper', sources: [], suggested_questions: [] }

describe('整份回答快取版本', () => {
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
            results: sql.includes('user_ai_memory') ? [{ memory_key: '風格', content: style }] : [],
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
})
