import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildAgentBasePrompt } from '../../../utils/ai-prompts'
import { hybridSearch } from '../../tools/hybrid-search'
import { recommendTool } from '../tools/recommend'
import { searchRoutesTool } from '../tools/search-routes'
import type { ToolContext } from '../types'

vi.mock('../../tools/hybrid-search', () => ({
  hybridSearch: vi.fn().mockResolvedValue({
    candidateMatches: [],
    documents: new Map(),
    retrievalScore: 0,
    trace: {},
  }),
}))
vi.mock('../../core/embedding', () => ({
  EmbeddingService: class {
    embed = vi.fn().mockResolvedValue([0.1, 0.2])
  },
}))
vi.mock('../../core/config', () => ({
  loadPipelineConfig: vi.fn().mockResolvedValue({
    bm25_top_k: 10,
    merge_top_k: 10,
    min_rrf_score: 0.005,
    min_rrf_score_filtered: 0.002,
  }),
}))
vi.mock('../tools/route-sources', () => ({
  fetchLatestVideoMap: vi.fn().mockResolvedValue(new Map()),
}))

const mockedHybridSearch = vi.mocked(hybridSearch)

function makeCtx(cragId: string | null = 'crag-longdong'): ToolContext {
  const first = vi.fn().mockResolvedValue(cragId ? { id: cragId } : null)
  const all = vi.fn().mockResolvedValue({ results: [] })
  const db = { prepare: vi.fn(() => ({ bind: vi.fn(() => ({ first, all })) })) }
  return { userId: 'u', env: { DB: db } } as unknown as ToolContext
}

describe('searchRoutesTool vector filter', () => {
  beforeEach(() => {
    mockedHybridSearch.mockClear()
  })

  it('含「路線」「5.」的查詢不可產生 route_type = route（regression：龍洞 5.11 查無結果）', async () => {
    await searchRoutesTool.execute({ query: '5.11 經典路線', crag: '龍洞' }, makeCtx())

    const filter = mockedHybridSearch.mock.calls[0][1].vectorFilter as Record<string, unknown>
    expect(filter.route_type).toBeUndefined()
    expect(filter.type).toEqual({ $eq: 'route' })
    expect(filter.crag_id).toEqual({ $eq: 'crag-longdong' })
    // 5.11 無 a-d 後綴 → 涵蓋 5.11a ~ 5.11d（110 ~ 113）
    expect(filter.grade_numeric).toEqual({ $gte: 110, $lte: 113 })
  })

  it.each([
    ['墾丁12的傳統攀路線', 'trad', 120],
    ['有抱石難關的 5.12 路線', undefined, 120],
    ['有抱石難關的 5.12 運動攀', 'sport', 120],
    ['推薦抱石路線', 'boulder', undefined],
  ])('%s 依路線類型篩選，保留風格偏好', async (query, type, grade) => {
    await searchRoutesTool.execute({ query }, makeCtx(null))
    const filter = mockedHybridSearch.mock.calls[0][1].vectorFilter
    expect(filter?.route_type).toEqual(type ? { $eq: type } : undefined)
    expect(filter?.grade_numeric).toEqual(grade ? { $gte: grade, $lte: grade + 3 } : undefined)
  })

  it('沒有難度字樣時不加 grade filter', async () => {
    await searchRoutesTool.execute({ query: '適合新手' }, makeCtx(null))

    const filter = mockedHybridSearch.mock.calls[0][1].vectorFilter as Record<string, unknown>
    expect(filter).toEqual({ type: { $eq: 'route' } })
  })
})

function mockCandidates(metadata: Record<string, unknown>[], closedId = -1) {
  const documents = new Map(
    metadata.map((meta, i) => [
      String(i),
      {
        id: String(i),
        source_id: String(i),
        type: 'route' as const,
        text:
          i === closedId
            ? '路線名稱：封閉測試\n路線描述：路線封閉'
            : '路線名稱：測試\n描述：旁邊有條 5.12a',
        metadata: JSON.stringify(meta),
        embedding_id: String(i),
        created_at: '',
        updated_at: '',
      },
    ])
  )
  mockedHybridSearch.mockResolvedValueOnce({
    documents,
    candidateMatches: [...documents.keys()].map((id) => ({ id, score: 1 })),
    retrievalScore: 1,
    trace: {} as Awaited<ReturnType<typeof hybridSearch>>['trace'],
  })
}

describe.each([
  { tool: searchRoutesTool, field: 'results', input: { query: '推薦 5.12a 的路線' } },
  { tool: recommendTool, field: 'recommendations', input: { grade: '5.12a' } },
])('$tool.name 必要條件', ({ tool, field, input }) => {
  it('無法解析岩場時不可搜尋其他岩場', async () => {
    expect(await tool.execute({ ...input, crag: '未知' }, makeCtx(null))).toMatchObject({
      count: 0,
      [field]: [],
    })
  })
  it('放寬搜尋後仍須保留岩場及精確難度，且不可從描述猜測', async () => {
    const crag_id = 'crag-longdong'
    mockCandidates([
      { crag_id, grade: '5.12b' },
      { crag_id, grade: '5.12' },
      { crag_id },
      { crag_id: 'other', grade: '5.12a' },
      { crag_id, grade: '5.12a' },
    ])
    expect(await tool.execute({ ...input, crag: '龍洞' }, makeCtx())).toMatchObject({
      count: 1,
      [field]: [{ id: '4' }],
    })
  })
  it('全部不符時回傳空集合', async () => {
    mockCandidates([{ grade: '5.10a' }, {}])
    expect(await tool.execute(input, makeCtx())).toMatchObject({ count: 0, [field]: [] })
  })
})

it('只有查詢文字時也保留岩場與類型，先篩選再限制筆數', async () => {
  const valid = { crag_id: 'kenting', grade: '5.12c', route_type: 'sport' }
  mockCandidates([
    ...Array(10).fill({ ...valid, route_type: 'trad' }),
    { ...valid, crag_id: 'longdong' },
    valid,
  ])
  expect(
    await searchRoutesTool.execute({ query: '墾丁 5.12 運動攀' }, makeCtx('kenting'))
  ).toMatchObject({ count: 1, results: [{ id: '11' }] })
})

it('墾丁整級推薦在截斷前取各子級代表，其餘沿用相關性順序', async () => {
  const ctx = makeCtx('kenting')
  const grades = ['5.12', ...Array(9).fill('5.12c'), '5.12d', '5.12b', '5.12a', '5.12a']
  mockCandidates(
    grades.map((grade) => ({ grade, crag_id: 'kenting' })),
    12
  )
  const raw = await searchRoutesTool.execute({ query: '推薦我墾丁可以爬什麼12的路線' }, ctx)
  expect(mockedHybridSearch.mock.calls.at(-1)?.[1].config.merge_top_k).toBeGreaterThanOrEqual(20)
  const result = searchRoutesTool.formatResult(raw)
  expect(result.metadata?.sources).toMatchObject(
    ['13', '11', '1', '10', '0', '2', '3', '4', '5', '6'].map((id) => ({ id }))
  )
  const [representatives, others] = result.content.split('【其他候選】')
  expect(representatives).toContain('【各子級代表】')
  expect(representatives.match(/⛰/g)).toHaveLength(4)
  expect(others.match(/⛰/g)).toHaveLength(6)
  expect(result.content).not.toContain('依路線描述')
  const prompt = buildAgentBasePrompt('search_routes', undefined, '自訂格式')
  expect(prompt).toContain('依路線描述')
  expect(prompt.indexOf('【路線推薦專用格式】')).toBeGreaterThan(prompt.indexOf('自訂格式'))
  expect(prompt).toContain('首選')
  expect(prompt).toContain('挑戰')
})

it('指定子級或範圍不套用整級推薦策略', async () => {
  for (const query of ['5.12c', '5.12b 到 5.12d']) {
    mockCandidates(['5.12d', '5.12c', '5.12b'].map((grade) => ({ grade, crag_id: 'kenting' })))
    const raw = await searchRoutesTool.execute({ query }, makeCtx(null))
    expect(mockedHybridSearch.mock.calls.at(-1)?.[1].config.merge_top_k).toBe(10)
    const result = searchRoutesTool.formatResult(raw)
    const ids = query === '5.12c' ? ['1'] : ['0', '1', '2']
    expect(result.metadata?.sources).toMatchObject(ids.map((id) => ({ id })))
    expect(result.content).not.toContain('【各子級代表】')
    expect(result.content).not.toContain('【其他候選】')
  }
})

it('整級推薦從明確難度中選擇子級齊全的類型，排除不確定的難度', async () => {
  const crag_id = 'longdong'
  mockCandidates([
    { crag_id, grade: '5.11?', route_type: 'sport' },
    { crag_id, grade: '5.11a', route_type: 'trad' },
    ...['a', 'b', 'c', 'd'].map((s) => ({ crag_id, grade: '5.11' + s, route_type: 'sport' })),
  ])
  const result = await searchRoutesTool.execute({ query: '推薦龍洞 5.11 路線' }, makeCtx(crag_id))
  expect(result).toMatchObject({ count: 4, results: ['2', '3', '4', '5'].map((id) => ({ id })) })
})

it('recommend_agent 只帶 query 時仍從問題解析岩場與難度，不混入其他岩場（regression：墾丁 5.10 推出壽山 5.9）', async () => {
  mockCandidates([
    { crag_id: 'shoushan', grade: '5.9' },
    { crag_id: 'kenting', grade: '5.9' },
    { crag_id: 'kenting', grade: '5.10b' },
    { crag_id: 'shoushan', grade: '5.10a' },
    { crag_id: 'kenting', grade: '5.11a' },
  ])
  const result = await recommendTool.execute({ query: '推薦墾丁5.10的路線' }, makeCtx('kenting'))
  const filter = mockedHybridSearch.mock.calls.at(-1)?.[1].vectorFilter
  expect(filter?.crag_id).toEqual({ $eq: 'kenting' })
  expect(filter?.grade_numeric).toEqual({ $gte: 100, $lte: 103 })
  expect(result).toMatchObject({ count: 1, recommendations: [{ id: '2' }] })
})
