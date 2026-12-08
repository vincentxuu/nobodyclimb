import { describe, expect, it, vi } from 'vitest'
import { selfReflectionStep } from '../steps/self-reflection'
import { textToSqlStep } from '../steps/text-to-sql'
import type { PipelineContext } from '../types'

// pipeline 的 self-reflection 重生成與 text-to-sql 組答案都直接呼叫 env.AI.run，
// 推理模型（deepseek-v4.1-flash）沒關 thinking 時正文會被推理吃光。

vi.mock('../../../domain/text-to-sql', () => {
  class SqlExecutionError extends Error {}
  class TextToSqlService {
    static isPersonalTemplate() {
      return false
    }
    static isSupported() {
      return true
    }
    static requiresRouteValidation() {
      return false
    }
    async execute() {
      return { rows: [{ id: 'r1', crag_id: 'c1', name: '磨繩子', grade: '5.11b' }] }
    }
  }
  return { SqlExecutionError, TextToSqlService }
})

vi.mock('../../../agent/tools/route-sources', () => ({
  fetchLatestVideoMap: vi.fn(async () => new Map()),
}))

const REASONING_MODEL = '@cf/deepseek-ai/deepseek-v4.1-flash'
const PLAIN_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct'

function textToSqlCtx(model: string) {
  const run = vi.fn(async (..._args: unknown[]) => ({ response: '組好的答案' }))
  const ctx = {
    env: { DB: {}, AI: { run }, CACHE: { put: vi.fn(async () => {}) } },
    request: { query: '龍洞有哪些 5.11 路線' },
    pipelineConfig: {
      lightweight_model: model,
      generation_timeout_ms: 1000,
      list_response_limit: 10,
    },
    gatewayOptions: {},
    trace: {},
    tokenBreakdown: {},
    prompts: {},
    queryService: {
      logQuery: vi.fn(async () => 'q1'),
      extractLocationFilter: vi.fn(() => null),
    },
    queryType: 'sql',
    sqlTemplate: 'LIST_ROUTES_BY_CRITERIA',
    sqlParams: {},
    startTime: Date.now(),
    cacheKey: 'k',
    cacheTtl: 60,
  } as unknown as PipelineContext
  return { ctx, run }
}

function selfReflectionCtx(model: string) {
  const run = vi.fn(async (..._args: unknown[]) => ({ response: '重生成的回答' }))
  const runJudge = vi.fn(async () => ({
    groundedness: 0.6,
    quality: 2,
    constraint_ok: true,
    rawResponse: '{}',
    contextChars: 3,
    contextTruncated: false,
  }))
  const ctx = {
    env: { AI: { run } },
    request: { query: 'q' },
    effectiveLlmModel: model,
    pipelineConfig: {
      llm_model: model,
      lightweight_model: model,
      max_tokens_generation: 1024,
      judge_regen_quality_max: 2,
      self_reflection_min_length: 1,
      groundedness_disclaimer_low: 0.3,
      groundedness_disclaimer_mid: 0.5,
      judge_timeout_ms: 1000,
      judge_context_truncate: 2000,
      max_output_length: 5000,
      system_prompt_leakage_patterns: [],
    },
    prompts: {},
    gatewayOptions: {},
    tokenBreakdown: {},
    trace: {},
    streamingMode: false,
    quality: 1,
    groundedness: 0.55,
    loopCount: 0,
    queryType: 'complex',
    cannotAnswer: false,
    parsedAnswer: '原本的回答',
    context: 'ctx',
    llmMessages: [{ role: 'user', content: 'q' }],
    queryService: { runJudge, injectRouteLinks: (a: string) => a },
  } as unknown as PipelineContext
  return { ctx, run }
}

const STEPS = [
  { name: 'text-to-sql 組答案', make: textToSqlCtx, step: textToSqlStep },
  { name: 'self-reflection 重生成', make: selfReflectionCtx, step: selfReflectionStep },
]

describe('pipeline steps 關 thinking', () => {
  for (const { name, make, step } of STEPS) {
    it(`${name}：推理模型帶 enable_thinking=false`, async () => {
      const { ctx, run } = make(REASONING_MODEL)
      await step.execute(ctx)
      expect(run).toHaveBeenCalledOnce()
      expect(run.mock.calls[0][0]).toBe(REASONING_MODEL)
      expect(run.mock.calls[0][1]).toMatchObject({
        chat_template_kwargs: { enable_thinking: false },
      })
    })

    it(`${name}：llama-4-scout 不帶額外參數`, async () => {
      const { ctx, run } = make(PLAIN_MODEL)
      await step.execute(ctx)
      expect(run).toHaveBeenCalledOnce()
      const inputs = run.mock.calls[0][1] as Record<string, unknown>
      expect(inputs).not.toHaveProperty('chat_template_kwargs')
      expect(inputs).not.toHaveProperty('budget_tokens')
    })
  }
})
