import { describe, expect, it } from 'vitest'
import { type ParsedQueryResult, parseQuery } from '../parse-query'
import { detectUnknownPlace } from '../unknown-place-guard'

// 模擬 D1 預載清單（tool-selection 從 crags / areas 表讀出）
const CRAGS = ['龍洞', '壽山', '關子嶺', '德芙蘭', '墾丁', '北投', '南雅']
const AREAS = ['大砲岩', '校門口', '音樂廳']
const REGIONS = ['北部', '南部', '東部']
const KNOWN = [...CRAGS, ...AREAS, ...REGIONS]

const CONFIG = {
  lightweight_model: 'light',
  simple_model: 'simple',
  rag_strategy: 'baseline',
  tool_confidence_threshold: 0.7,
}

function run(query: string, llmResult: ParsedQueryResult | null) {
  return parseQuery(
    { parseQueryWithLLM: async () => ({ result: llmResult }) },
    {
      query,
      llmModel: 'main',
      cragNames: CRAGS,
      areaNames: AREAS,
      regionNames: REGIONS,
      gatewayOptions: undefined,
      toolSelectionPromptTemplate: '{tools}',
      config: CONFIG,
    }
  )
}

describe('detectUnknownPlace', () => {
  it.each([
    ['阿里山攀岩場有什麼路線可以爬？', '阿里山'],
    ['太魯閣有 5.15a 的路線嗎？', '太魯閣'],
    ['台北101攀岩場有什麼路線？', '台北101'],
    ['火星攀岩場在哪裡？', '火星'],
    ['請問阿里山的路線難嗎？', '阿里山'],
  ])('%s → %s', (query, place) => {
    expect(detectUnknownPlace(query, KNOWN)).toBe(place)
  })

  it.each([
    '什麼是 redpoint？和 onsight 有什麼不同？',
    '攀岩新手需要準備什麼裝備？',
    '什麼是 YDS 難度系統？5.10a 和 5.10d 差多少？',
    'Sport climbing 和 trad climbing 有什麼不同？',
    '確保器有哪些種類？GriGri 和 ATC 有什麼差別？',
    '室內岩館和戶外岩場有什麼不同？',
    '台灣南部有哪些岩場？',
    '各岩場 5.11 以上的路線數量統計',
    '推薦適合新手的 5.8 到 5.10 路線',
    '龍洞有哪些 5.10 的路線？',
    '壽山岩場在哪裡？怎麼去？',
    '關子嶺岩場的特色是什麼？',
    '大砲岩有幾條路線？',
  ])('不視為未知地點：%s', (query) => {
    expect(detectUnknownPlace(query, KNOWN)).toBeNull()
  })
})

describe('parseQuery 未知地點防護', () => {
  it('GT-056：低信心 fallback 到 GK 時改走 search_crags', async () => {
    const out = await run('阿里山攀岩場有什麼路線可以爬？', {
      tool: 'search_routes',
      confidence: 0.4,
      alternative: 'search_crags',
      query_type: 'clarification-needed',
      params: {},
    })
    expect(out.queryType).not.toBe('general-knowledge')
    expect(out.parsedQuery?.tool).toBe('search_crags')
    expect(out.parsedQuery?.params).toEqual({ crag_name: '阿里山' })
    expect(out.trace.query_parsing.unknown_place_guard).toMatchObject({ place: '阿里山' })
  })

  it('GT-057：LLM 直接選 general_knowledge 也改走 search_crags', async () => {
    const out = await run('太魯閣有 5.15a 的路線嗎？', {
      tool: 'general_knowledge',
      confidence: 0.3,
      alternative: 'search_routes',
      query_type: 'general-knowledge',
      params: {},
    })
    expect(out.queryType).not.toBe('general-knowledge')
    expect(out.parsedQuery?.tool).toBe('search_crags')
  })

  it('台北101：空結果備援工具若是 GK 也要關掉', async () => {
    const out = await run('台北101攀岩場有什麼路線？', {
      tool: 'search_routes',
      confidence: 0.75,
      alternative: 'general_knowledge',
      query_type: 'simple',
      params: {},
    })
    expect(out.queryType).not.toBe('general-knowledge')
    expect(out.alternativeTool).toBeUndefined()
    expect(out.fallbackEnabled).toBe(false)
  })

  it.each([
    '什麼是 redpoint？和 onsight 有什麼不同？',
    '攀岩新手需要準備什麼裝備？',
    '什麼是 YDS 難度系統？5.10a 和 5.10d 差多少？',
  ])('真正的 GK 問題維持 general-knowledge：%s', async (query) => {
    const out = await run(query, {
      tool: 'general_knowledge',
      confidence: 0.95,
      query_type: 'general-knowledge',
      params: {},
    })
    expect(out.queryType).toBe('general-knowledge')
    expect(out.parsedQuery?.tool).toBe('general_knowledge')
    expect(out.trace.query_parsing.unknown_place_guard).toBeUndefined()
  })

  it('低信心的 GK 問題（無地點）仍照原本 fallback 到 GK', async () => {
    const out = await run('攀岩新手需要準備什麼裝備？', {
      tool: 'search_routes',
      confidence: 0.4,
      query_type: 'complex',
      params: {},
    })
    expect(out.queryType).toBe('general-knowledge')
  })

  it('已知岩場不受影響', async () => {
    const out = await run('龍洞有哪些 5.10 的路線？', {
      tool: 'search_routes',
      confidence: 0.9,
      alternative: 'general_knowledge',
      query_type: 'simple',
      params: { crag_name: '龍洞' },
    })
    expect(out.alternativeTool).toBe('general_knowledge')
    expect(out.trace.query_parsing.unknown_place_guard).toBeUndefined()
  })

  it('LLM 判成缺岩場反問，但問題已指名未知地點 → 不反問，改走 search_crags', async () => {
    const out = await run('柴山猴岩大概有幾條路線？', {
      tool: 'search_sql',
      confidence: 0.9,
      query_type: 'clarification-needed',
      clarification_type: 'missing-crag',
      template: 'COUNT_ROUTES_AT_CRAG',
      params: {},
    })
    expect(out.queryType).toBe('simple')
    expect(out.clarificationType).toBeUndefined()
    expect(out.sqlTemplate).toBeUndefined()
    expect(out.parsedQuery?.tool).toBe('search_crags')
    expect(out.trace.query_parsing.unknown_place_guard).toMatchObject({
      rerouted_from: 'clarification-needed',
    })
  })

  it('真的沒講岩場的缺岩場反問、意圖反問不受影響', async () => {
    const missing = await run('列出 5.11 以上的運攀路線', {
      tool: 'search_sql',
      confidence: 0.9,
      query_type: 'clarification-needed',
      clarification_type: 'missing-crag',
      params: {},
    })
    expect(missing.queryType).toBe('clarification-needed')
    expect(missing.clarificationType).toBe('missing-crag')
    const intent = await run('太魯閣有哪些路線，還是推薦我？', {
      tool: 'search_sql',
      confidence: 0.9,
      query_type: 'clarification-needed',
      clarification_type: 'intent',
      params: {},
    })
    expect(intent.queryType).toBe('clarification-needed')
    expect(intent.clarificationType).toBe('intent')
  })
})
