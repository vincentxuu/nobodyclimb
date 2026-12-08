import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../../../../types'
import { agenticDecisionNode } from '../nodes/agentic-decision'
import { queryRewriteNode } from '../nodes/query-rewrite'
import { retrievalQualityJudgeNode } from '../nodes/retrieval-quality-judge'
import { CloudflareProvider } from '../providers/cloudflare'
import type { GraphState } from '../state'

// ai-graph 的輕量節點經 CloudflareProvider 呼叫 Workers AI，必須傳 thinking: false，
// provider 才會依模型家族加上 enable_thinking=false。
const REASONING_MODEL = '@cf/deepseek-ai/deepseek-v4.1-flash'

function providerWith(response: unknown) {
  const run = vi.fn(async (..._args: unknown[]) => response)
  const provider = new CloudflareProvider({ run } as unknown as Env['AI'])
  return { provider, run }
}

describe('ai-graph 輕量節點關 thinking', () => {
  it('query-rewrite', async () => {
    const { provider, run } = providerWith({ response: '{"rewritten_query":"新問題"}' })
    const state = {
      loopBack: { targetPhase: 'retrieval', reason: 'low-groundedness' },
      request: { query: 'q' },
      pipelineConfig: { lightweight_model: REASONING_MODEL },
      tokenBreakdown: {},
      trace: {},
      llmProvider: provider,
    } as unknown as GraphState
    await queryRewriteNode(state)
    expect(run).toHaveBeenCalledOnce()
    expect(run.mock.calls[0][1]).toMatchObject({ chat_template_kwargs: { enable_thinking: false } })
  })

  it('retrieval-quality-judge', async () => {
    const { provider, run } = providerWith({ response: '{"recall_sufficient":true}' })
    const state = {
      request: { query: 'q' },
      candidateMatches: [{ id: 'd1', score: 0.5 }],
      documents: new Map([['d1', { id: 'd1', text: '路線描述' }]]),
      pipelineConfig: { lightweight_model: REASONING_MODEL },
      queryService: { extractTitle: () => '路線' },
      tokenBreakdown: {},
      trace: {},
      llmProvider: provider,
    } as unknown as GraphState
    await retrievalQualityJudgeNode(state)
    expect(run).toHaveBeenCalledOnce()
    expect(run.mock.calls[0][1]).toMatchObject({ chat_template_kwargs: { enable_thinking: false } })
  })

  it('agentic-decision', async () => {
    const { provider, run } = providerWith({ response: '{"action":"ANSWER"}' })
    const state = {
      request: { query: 'q' },
      candidateMatches: [],
      loopCount: 0,
      pipelineConfig: {
        lightweight_model: REASONING_MODEL,
        agentic_max_steps: 3,
        agentic_min_docs_to_answer: 3,
      },
      tokenBreakdown: {},
      trace: {},
      llmProvider: provider,
    } as unknown as GraphState
    await agenticDecisionNode(state)
    expect(run).toHaveBeenCalledOnce()
    expect(run.mock.calls[0][1]).toMatchObject({ chat_template_kwargs: { enable_thinking: false } })
  })
})
