import { describe, expect, it } from 'vitest'
import {
  buildAgentBasePrompt,
  buildGeneralKnowledgePrompt,
  GENERAL_KNOWLEDGE_SYSTEM_PROMPT,
  OMIT_MISSING_FIELDS_RULE,
  SQL_RESULT_ASSEMBLY_PROMPT,
} from '../../../utils/ai-prompts'
import { loadPipelineConfig, loadPrompts, RAG_STRATEGIES } from '../config'

// 以最小 D1 stub 模擬 ai_config 表
function fakeDb(rows: Record<string, string>): D1Database {
  return {
    prepare: () => ({
      all: async () => ({
        results: Object.entries(rows).map(([key, value]) => ({ key, value })),
      }),
    }),
  } as unknown as D1Database
}

describe('loadPipelineConfig rag_strategy 白名單', () => {
  it.each(RAG_STRATEGIES)('後台可設定的策略 %s 應原樣保留', async (strategy) => {
    const cfg = await loadPipelineConfig(fakeDb({ rag_strategy: strategy }))
    expect(cfg.rag_strategy).toBe(strategy)
  })

  it('未知策略降回 baseline', async () => {
    const cfg = await loadPipelineConfig(fakeDb({ rag_strategy: 'nope' }))
    expect(cfg.rag_strategy).toBe('baseline')
  })

  it('未設定時預設 baseline', async () => {
    const cfg = await loadPipelineConfig(fakeDb({}))
    expect(cfg.rag_strategy).toBe('baseline')
  })
})

describe('loadPipelineConfig router_model / judge_shadow_model', () => {
  it('未設定時：router_model=llm、judge_shadow_model 關閉（空字串）', async () => {
    const cfg = await loadPipelineConfig(fakeDb({}))
    expect(cfg.router_model).toBe('llm')
    expect(cfg.judge_shadow_model).toBe('')
  })

  it.each(['clef', 'clef-flash'])('router_model / judge_shadow_model 接受 %s', async (m) => {
    const cfg = await loadPipelineConfig(fakeDb({ router_model: m, judge_shadow_model: m }))
    expect(cfg.router_model).toBe(m)
    expect(cfg.judge_shadow_model).toBe(m)
  })

  it('未知值降回預設', async () => {
    const cfg = await loadPipelineConfig(
      fakeDb({ router_model: 'gpt', judge_shadow_model: 'llama' })
    )
    expect(cfg.router_model).toBe('llm')
    expect(cfg.judge_shadow_model).toBe('')
  })
})

describe('loadPipelineConfig followup_model', () => {
  it('未設定時為 regex', async () => {
    expect((await loadPipelineConfig(fakeDb({}))).followup_model).toBe('regex')
  })
  it.each(['clef', 'clef-flash'])('接受 %s', async (m) => {
    expect((await loadPipelineConfig(fakeDb({ followup_model: m }))).followup_model).toBe(m)
  })
  it('未知值降回 regex', async () => {
    expect((await loadPipelineConfig(fakeDb({ followup_model: 'llama' }))).followup_model).toBe(
      'regex'
    )
  })
})

it.each([undefined, '', '自訂通識提示'])('通識回答保留提示且限制操作教學 %s', (base) => {
  const prompt = buildGeneralKnowledgePrompt(base)
  expect(prompt.startsWith(base || GENERAL_KNOWLEDGE_SYSTEM_PROMPT)).toBe(true)
  expect(prompt).toContain('無序清單')
  expect(prompt).toContain('正文與建議問題都不得提供或邀請繩索、確保或救援的操作教學')
  expect(prompt).toContain('不得保證個別器材安全')
})

it('組裝舊版 D1 格式和 SQL 提示時移除描述占位句，保留自訂規則', async () => {
  const results = [
    {
      name: 'format_rules',
      content:
        '自訂規則「⛰ 路線名稱，路線長度：22m。路線描述或比較說明。」\n不可寫「無」，也不可照抄範例裡的「描述」「路線描述或比較說明」字樣',
    },
    {
      name: 'sql_result_assembly_prompt',
      content: '「⛰ 路線名稱，路線長度：22m。描述。」{results}',
    },
    { name: 'other', content: '保留。描述。」' },
  ]
  const db = { prepare: () => ({ all: async () => ({ results }) }) } as unknown as D1Database
  const prompts = await loadPrompts(db)
  const agent = buildAgentBasePrompt('search_routes', undefined, prompts.format_rules)
  expect(agent).toContain('自訂規則')
  expect(agent).toContain('首選 1 條後最多再列 2 條')
  expect(prompts.sql_result_assembly_prompt).toContain('{results}')
  expect(prompts.other).toBe(results[2].content)
  for (const content of [agent, prompts.sql_result_assembly_prompt, SQL_RESULT_ASSEMBLY_PROMPT]) {
    expect(content).toContain(OMIT_MISSING_FIELDS_RULE)
    expect(content).not.toMatch(/路線描述或比較說明|。描述。/)
  }
})
