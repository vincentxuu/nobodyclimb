import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../../../types'
// 從 provider 路徑 import：確認 re-export 後既有 import 路徑仍可用
import { buildThinkingParams } from '../../orchestrators/ai-graph/providers/cloudflare'
import { rewriteFollowUpQuery } from '../conversation-context'
import { generateHyDE, generateMultipleQueries, parseQueryWithLLM, runJudge } from '../llm'
import { agenticRetrieve } from '../retrieval'

// 新推理模型（deepseek-v4.1-flash、qwen3.8）enable_thinking 預設開啟，
// 60~200 token 的輕量步驟會被推理吃光、正文為空。所有非生成呼叫都必須關 thinking。
const REASONING_MODEL = '@cf/deepseek-ai/deepseek-v4.1-flash'
const PLAIN_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct'
const THINKING_OFF = { chat_template_kwargs: { enable_thinking: false } }

function fakeEnv(response: unknown) {
  const run = vi.fn(async (..._args: unknown[]) => response)
  const env = {
    AI: { run },
    // agenticRetrieve 的初始搜尋：向量 / BM25 都回空，直接進入 agentic 決策
    VECTOR_INDEX: { query: vi.fn(async () => ({ matches: [] })) },
    DB: {
      prepare: () => {
        throw new Error('no db')
      },
    },
  } as unknown as Env
  return { env, run }
}

function inputsOf(run: ReturnType<typeof fakeEnv>['run'], call = 0): Record<string, unknown> {
  return run.mock.calls[call][1] as Record<string, unknown>
}

const JUDGE_JSON = '{"groundedness": 0.2, "quality": 1, "constraint_ok": true}'

type CallPath = {
  name: string
  response: unknown
  invoke: (env: Env, model: string) => Promise<unknown>
}

const CALL_PATHS: CallPath[] = [
  {
    name: 'judge',
    response: { response: JUDGE_JSON },
    invoke: (env, model) => runJudge(env, 'q', 'ctx', 'ans', { model }),
  },
  {
    name: 'tool-selection',
    response: { response: '{"tool":"general_knowledge"}' },
    invoke: (env, model) => parseQueryWithLLM(env, 'q', model, [], [], []),
  },
  {
    name: 'HyDE',
    response: { response: '假設答案' },
    invoke: (env, model) => generateHyDE(env, 'q', model),
  },
  {
    name: 'multi-query',
    response: { response: 'a\nb' },
    invoke: (env, model) => generateMultipleQueries(env, 'q', 2, model),
  },
  {
    name: 'follow-up rewrite',
    response: { response: '龍洞有哪些 5.10 路線？' },
    invoke: (env, model) =>
      rewriteFollowUpQuery({
        env,
        query: '那這些呢？',
        recentHistory: [
          { role: 'user', content: '龍洞有什麼路線' },
          { role: 'assistant', content: '有很多' },
        ],
        previousSources: [],
        model,
      }),
  },
  {
    name: 'agentic-decision',
    response: { response: '{"action":"ANSWER"}' },
    invoke: (env, model) =>
      agenticRetrieve(
        { env, embeddingService: { embed: vi.fn(async () => [0.1]) } as never },
        'q',
        {},
        {
          lightweight_model: model,
          merge_top_k: 5,
          bm25_top_k: 5,
          min_rrf_score: 0,
          min_rrf_score_filtered: 0,
          agentic_max_steps: 1,
          agentic_min_docs_to_answer: 3,
          agentic_min_quality_score: 0,
        } as never,
        []
      ),
  },
]

describe('buildThinkingParams', () => {
  it('deepseek-v4 / qwen3.8：enable_thinking=false', () => {
    expect(buildThinkingParams(REASONING_MODEL, false)).toEqual(THINKING_OFF)
    expect(buildThinkingParams('@cf/qwen/qwen3.8-27b', false)).toEqual(THINKING_OFF)
  })

  it('gpt-oss：無法關閉推理，改用 reasoning_effort=low', () => {
    expect(buildThinkingParams('@cf/openai/gpt-oss-120b', false)).toEqual({
      reasoning_effort: 'low',
    })
  })

  it('其他 qwen3 維持 budget_tokens: 0', () => {
    expect(buildThinkingParams('@cf/qwen/qwen3-30b-a3b-fp8', false)).toEqual({ budget_tokens: 0 })
  })

  it('llama 不加任何參數；thinking 未指定或為 true 時沿用模型預設', () => {
    expect(buildThinkingParams(PLAIN_MODEL, false)).toEqual({})
    expect(buildThinkingParams(REASONING_MODEL)).toEqual({})
    expect(buildThinkingParams(REASONING_MODEL, true)).toEqual({})
    expect(buildThinkingParams('@cf/openai/gpt-oss-120b', true)).toEqual({})
  })
})

describe('非生成的模型呼叫一律關 thinking', () => {
  for (const path of CALL_PATHS) {
    it(`${path.name}：推理模型帶 enable_thinking=false`, async () => {
      const { env, run } = fakeEnv(path.response)
      await path.invoke(env, REASONING_MODEL)
      expect(run).toHaveBeenCalled()
      expect(run.mock.calls[0][0]).toBe(REASONING_MODEL)
      expect(inputsOf(run)).toMatchObject(THINKING_OFF)
    })

    it(`${path.name}：llama-4-scout 不帶額外參數`, async () => {
      const { env, run } = fakeEnv(path.response)
      await path.invoke(env, PLAIN_MODEL)
      expect(run).toHaveBeenCalled()
      const inputs = inputsOf(run)
      expect(inputs).not.toHaveProperty('chat_template_kwargs')
      expect(inputs).not.toHaveProperty('budget_tokens')
      expect(inputs).not.toHaveProperty('reasoning_effort')
    })
  }

  it('judge 的 max_tokens 維持 60', async () => {
    const { env, run } = fakeEnv({ response: JUDGE_JSON })
    await runJudge(env, 'q', 'ctx', 'ans', { model: REASONING_MODEL })
    expect(inputsOf(run).max_tokens).toBe(60)
  })

  // 不設 max_tokens 會套 Workers AI 預設 256：multi_tool 的 steps JSON 被截斷（llama），
  // gpt-oss 的推理（無法關閉）也會把正文擠掉
  it('tool-selection 明確設定 max_tokens 512', async () => {
    for (const model of [REASONING_MODEL, PLAIN_MODEL, '@cf/openai/gpt-oss-20b']) {
      const { env, run } = fakeEnv({ response: '{"tool":"general_knowledge"}' })
      await parseQueryWithLLM(env, 'q', model, [], [], [])
      expect(inputsOf(run).max_tokens, model).toBe(512)
    }
  })
})
