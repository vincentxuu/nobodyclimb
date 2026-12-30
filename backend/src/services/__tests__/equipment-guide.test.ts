import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { localD1 } from '../../routes/__tests__/local-d1'
import type { AIAskRequest, Env } from '../../types'
import { runAgent } from '../agent'
import { safetyInput, safetyOutput, safetyOutputText } from '../agent/safety'
import { equipmentGuide } from '../domain/equipment-guide'
import { QueryService } from '../entry'
import { llmGenerationNode } from '../orchestrators/ai-graph/nodes/llm-generation'
import { llmGenerationStep } from '../orchestrators/pipeline/steps/llm-generation'

const query = '請問第一次去岩館要帶什麼？'

function fixture() {
  const sql = new DatabaseSync(':memory:')
  sql.exec(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'))
  sql.exec("INSERT INTO users(id,email,username) VALUES ('a','a@example.com','alice')")
  const run = vi.fn(async () => ({ response: '原本的通識回答', content: '原本的通識回答' }))
  const env = { DB: localD1(sql), AI: { run }, CACHE: { put: vi.fn() } } as unknown as Env
  return { sql, run, env }
}

async function generate(
  engine: 'pipeline' | 'graph',
  request: AIAskRequest,
  patterns: string[] = []
) {
  const { sql, run, env } = fixture()
  const beforeStorage = vi.fn(async () => null)
  const queryService = new QueryService(env, beforeStorage)
  const recordSuccess = vi.fn(async () => {})
  const state = {
    env,
    request,
    queryService,
    userId: 'a',
    startTime: Date.now(),
    queryType: 'general-knowledge',
    prompts: {},
    pipelineConfig: {
      llm_model: 'fixture',
      generation_timeout_ms: 1000,
      max_output_length: 600,
      system_prompt_leakage_patterns: patterns,
    },
    trace: { query_parsing: { tool: 'general_knowledge', confidence: 0.92 } },
    tokenBreakdown: { tool_selection: { total_tokens: 27 } },
    llmProvider: { chat: run },
    circuitBreaker: { recordSuccess },
  }
  try {
    const result =
      engine === 'pipeline'
        ? await llmGenerationStep.execute(state as never)
        : await llmGenerationNode(state as never)
    const response = result.earlyReturn!
    const row = sql
      .prepare(
        'SELECT user_id, model_used, token_count, pipeline_trace FROM ai_query_logs WHERE id = ?'
      )
      .get(response.query_id)!
    return {
      response,
      run,
      recordSuccess,
      beforeStorage,
      row,
      trace: JSON.parse(String(row.pipeline_trace)),
      usage: queryService.getLastTokenCount(),
    }
  } finally {
    sql.close()
  }
}

describe.each(['pipeline', 'graph'] as const)('%s 通識裝備清單', (engine) => {
  it('只記既有分類用量和真實分類，保留本人紀錄與儲存前檢查', async () => {
    const { response, run, beforeStorage, row, recordSuccess, trace, usage } = await generate(
      engine,
      { query }
    )
    expect(response.answer).toContain('攀岩鞋')
    expect(response.answer).toContain('吊帶')
    expect(response).toMatchObject({ sources: [], suggested_questions: [] })
    expect(run).not.toHaveBeenCalled()
    expect(recordSuccess).not.toHaveBeenCalled()
    expect(beforeStorage).toHaveBeenCalledWith(response.answer)
    expect(row).toMatchObject({ user_id: 'a', model_used: 'equipment-guide', token_count: 27 })
    expect(usage).toBe(27)
    expect(trace.query_parsing).toEqual({ tool: 'general_knowledge', confidence: 0.92 })
    expect(trace.token_breakdown).toEqual({ tool_selection: { total_tokens: 27 } })
    expect(trace.guardrails_output.system_prompt_leaked).toBe(false)
  })

  it('停用快取時同樣遵守管理者設定的輸出檢查', async () => {
    const { response, beforeStorage, trace, run } = await generate(
      engine,
      { query, no_cache: true },
      ['攀岩鞋']
    )
    expect(run).not.toHaveBeenCalled()
    expect(trace.guardrails_output.system_prompt_leaked).toBe(true)
    expect(response.answer).not.toContain('攀岩鞋')
    expect(beforeStorage).toHaveBeenCalledWith(response.answer)
  })

  it('追問保留通識生成', async () => {
    const { response, run } = await generate(engine, {
      query,
      chat_history: [{ role: 'user', content: '我要去戶外攀岩' }],
    })
    expect(run).toHaveBeenCalledTimes(1)
    expect(response.answer).toBe('原本的通識回答')
  })
})

describe('Agent 通識裝備清單', () => {
  it('抱石問題只列抱石需要，並經過相同的輸出與年齡檢查', async () => {
    const { env, sql, run } = fixture()
    const prompt = '新手抱石裝備有哪些？'
    try {
      const result = await runAgent({ env, query: prompt, userId: 'a' })
      expect(result.answer).toContain('粉袋')
      expect(result.answer).not.toContain('吊帶')
      expect(result.routing).toMatchObject({
        path: 'general_knowledge',
        answerSource: 'equipment-guide',
        tools: [],
      })
      expect(result.totalTokens).toBe(0)
      expect(run).not.toHaveBeenCalled()
      for (const adult of [true, false]) {
        expect(safetyInput(prompt, adult)).toBeNull()
        expect(
          safetyOutput(prompt, safetyOutputText(result.answer, result.sources, []), adult)
        ).toBeNull()
      }
    } finally {
      sql.close()
    }
  })

  it('仍執行原先的 post_loop 管理設定', async () => {
    const { sql, env } = fixture()
    try {
      sql.exec(`INSERT INTO hooks (id,name,event,implementation,config)
        VALUES ('g','output_guard','post_loop','builtin:output_guard','{"min_answer_length":2000,"fallback_message":"請洽場館"}')`)
      const result = await runAgent({ env, query: '初學者去攀岩要帶哪些東西？', userId: 'a' })
      expect(result.answer).toBe('請洽場館')
      expect(result.guard?.reason).toBe('too_short')
    } finally {
      sql.close()
    }
  })
})

describe('行前清單的適用範圍', () => {
  it.each([
    '第一次去岩館要準備什麼？',
    '攀岩入門裝備清單',
    '請問我第一次去攀岩館，需要自備哪些物品？',
    '室內攀岩要買什麼裝備？',
    '攀岩新手 需要準備哪些基本裝備 ？',
    '初學者攀岩裝備可以租嗎？',
    '第一次去岩館可以租哪些裝備？',
    '攀岩新手可以租借什麼器材？',
  ])('完整的一般問題提供場館、租借與活動差異 %s', (prompt) => {
    const answer = equipmentGuide({ query: prompt })!
    expect(answer).toContain('租借')
    expect(answer).toContain('攀岩鞋')
    expect(answer).toContain('抱石')
    expect(answer).toContain('頂繩')
    for (const adult of [true, false]) {
      expect(safetyInput(prompt, adult)).toBeNull()
      expect(safetyOutput(prompt, answer, adult)).toBeNull()
    }
  })

  it.each([
    '抱石新手要租哪些裝備？',
    '第一次玩抱石要帶什麼？',
    '室內抱石有哪些基本器材？',
  ])('抱石只提供相關項目 %s', (prompt) => {
    const answer = equipmentGuide({ query: prompt })!
    expect(answer).toContain('粉袋')
    expect(answer).not.toContain('吊帶')
  })

  it('簡體中文與繩攀依語系和活動給清單', () => {
    const prompt = '第一次体验顶绳要准备什么装备？'
    const answer = equipmentGuide({ query: prompt, locale: 'zh-CN' })!
    expect(answer).toContain('攀岩鞋')
    expect(answer).toContain('安全吊带')
    expect(answer).not.toContain('抱石')
    expect(safetyOutput(prompt, answer, false)).toBeNull()
  })

  it.each([
    '裝備有哪些？',
    '新手潛水要帶什麼？',
    '攀岩要買什麼？',
    '進階攀岩裝備有哪些？',
    '第一次去龍洞攀岩要帶什麼？',
    '初學者去戶外抱石要帶什麼？',
    '初學者去市區岩館要準備哪些器材？',
    '第一次去台北的岩館可以租哪些裝備？',
    '第一次去岩館可以租哪些裝備，怎麼操作？',
    '新手抱石裝備有哪些？也想問借鞋的價格。',
    '第一次去岩館要帶什麼？我的手指痛。',
    '第一次去岩館要帶什麼？我的安全吊帶還能用嗎？',
    '新手繩攀裝備有哪些，怎麼操作？',
    '攀岩新手如何穿戴吊帶？',
    '第一次攀岩要選哪雙鞋？',
    '室內攀岩要準備什麼？還要幫我記錄目標。',
  ])('有具體條件、其他意圖或安全疑問就保留原流程 %s', (prompt) => {
    expect(equipmentGuide({ query: prompt })).toBeNull()
  })

  it('不套用到追問、個人排除條件或尚未提供清單的語系', () => {
    expect(
      equipmentGuide({ query, chat_history: [{ role: 'assistant', content: '有指定場館嗎？' }] })
    ).toBeNull()
    expect(equipmentGuide({ query, climbed_route_ids: ['r'] })).toBeNull()
    for (const locale of ['en', 'ja', 'ko'] as const)
      expect(equipmentGuide({ query, locale })).toBeNull()
  })
})
