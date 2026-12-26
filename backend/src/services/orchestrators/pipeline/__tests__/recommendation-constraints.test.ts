import { expect, it, vi } from 'vitest'
import type { Env } from '../../../../types'
import { TextToSqlService } from '../../../domain/text-to-sql'
import { hybridSearch } from '../../../tools/hybrid-search'
import { recommendationCandidates } from '../../recommendation-candidates'
import type { PipelineContext } from '../types'

it.each([
  true,
  false,
])('空候選與 SQL 失敗有不同訊息，均不改走無條件搜尋，失敗=%s', async (failed) => {
  const sql = new TextToSqlService({} as D1Database)
  const query = vi.spyOn(sql, 'queryCandidates')
  if (failed) query.mockRejectedValue(new Error('db failure'))
  else query.mockResolvedValue([])
  const ctx = {
    request: { query: '推薦墾丁 12 的路線' },
    sqlParams: { crag_name: '墾丁', grade: '5.12' },
    queryService: { logQuery: vi.fn(async () => 'log') },
    startTime: Date.now(),
  } as unknown as PipelineContext
  const result = await recommendationCandidates(ctx, sql)
  expect(result.earlyReturn?.answer).toContain(failed ? '無法完成' : '沒有找到')
  expect(result.earlyReturn?.sources).toEqual([])
  expect(result.earlyReturn?.query_id).toBe('log')
})

it('主向量、HyDE、擴展查詢不撤銷級數，混入其他難度的文件也會被排除', async () => {
  const query = vi.fn(async () => ({ matches: [{ id: 'wrong', score: 1 }] }))
  const vectorFilter = { crag_id: { $eq: 'kt' }, grade_numeric: { $gte: 120, $lte: 123 } }
  const results = [
    { id: 'wrong', type: 'route', metadata: JSON.stringify({ crag_id: 'kt', grade: '5.10a' }) },
  ]
  const env = {
    VECTOR_INDEX: { query },
    DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results }) }) }) },
  } as unknown as Env
  const input = {
    query: '墾丁12的路線',
    queryVector: [0],
    hydeVector: [1],
    expandedVectors: [[2]],
    vectorFilter,
    retrievalMethod: 'vector' as const,
    config: { bm25_top_k: 10, merge_top_k: 10, min_rrf_score: 0, min_rrf_score_filtered: 0 },
  }
  const result = await hybridSearch(env, input)
  expect(result.candidateMatches).toEqual([])
  expect(result.documents.size).toBe(0)
  expect(query).toHaveBeenCalledTimes(3)
  for (const vec of [[0], [1], [2]])
    expect(query).toHaveBeenCalledWith(vec, expect.objectContaining({ filter: vectorFilter }))
  query.mockClear().mockResolvedValue({ matches: [] })
  expect((await hybridSearch(env, input)).candidateMatches).toEqual([])
  expect(query).toHaveBeenCalledTimes(3)
})
