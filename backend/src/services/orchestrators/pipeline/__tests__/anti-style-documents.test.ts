import { expect, it, vi } from 'vitest'
import { hybridSearchStep } from '../steps/hybrid-search'
import type { PipelineContext } from '../types'

function setup(ids: string[]) {
  const load = vi.fn((...keys: string[]) => ({
    results: keys
      .filter((id) => id !== 'missing')
      .map((id) => ({
        embedding_id: id,
        source_id: id,
        type: 'route',
        metadata: JSON.stringify({ crag_id: 'kt', grade: id === 'wrong' ? '5.10a' : '5.12c' }),
      })),
  }))
  const DB = {
    prepare: (sql: string) => ({
      bind: (...args: string[]) => ({
        all: async () =>
          sql.includes('ai_documents_fts')
            ? { results: ids.map((doc_id) => ({ doc_id, bm25_score: -1 })) }
            : load(...args),
      }),
    }),
  }
  const ctx = {
    env: { DB, VECTOR_INDEX: { query: async () => ({ matches: [{ id: 'base', score: 1 }] }) } },
    queryVector: [1],
    retrievalMethod: 'vector',
    request: { query: '墾丁12的路線' },
    vectorFilter: { crag_id: { $eq: 'kt' }, grade_numeric: { $gte: 120, $lte: 123 } },
    personalityType: 'P',
    trace: {},
    excludeRouteId: 'excluded',
    pipelineConfig: {
      rag_strategy: 'baseline',
      merge_top_k: 10,
      min_rrf_score_filtered: 0,
      personality_anti_retrieve_count: 5,
    },
  } as unknown as PipelineContext
  return { ctx, load }
}

it('反風格 BM25 只批次補取缺少的文件，保留符合條件者並排除缺失、錯級與來源路線', async () => {
  const { ctx, load } = setup(['base', 'extra', 'wrong', 'missing', 'excluded'])
  const result = await hybridSearchStep.execute(ctx)
  expect(load.mock.calls).toEqual([['base'], ['extra', 'wrong', 'missing', 'excluded']])
  expect(result.candidateMatches?.map((m) => m.id)).toEqual(['base', 'extra'])
  expect([...result.documents!.keys()]).toEqual(['base', 'extra'])
})
it('反風格候選都已載入時不重查', async () => {
  const { ctx, load } = setup(['base'])
  await hybridSearchStep.execute(ctx)
  expect(load.mock.calls).toEqual([['base']])
})
