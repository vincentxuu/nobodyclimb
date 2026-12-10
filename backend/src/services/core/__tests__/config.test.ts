import { describe, expect, it } from 'vitest'
import { loadPipelineConfig, RAG_STRATEGIES } from '../config'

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
