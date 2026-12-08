import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../../../types'
import type { LangfuseParent } from '../../../utils/langfuse'
import { generateHyDE, parseQueryWithLLM, runJudge } from '../llm'

// 新一代 Workers AI 模型（deepseek-v4.1-flash、gpt-oss-120b、glm-5.3…）回 OpenAI chat 格式。
// 修正前 extractResponseText 只讀 result.response，這些步驟全部拿到空字串。
function openAIChat(content: string, reasoning = '想一下') {
  return {
    choices: [
      {
        message: { role: 'assistant', content, reasoning_content: reasoning },
        finish_reason: 'stop',
      },
    ],
    usage: {
      prompt_tokens: 120,
      completion_tokens: 40,
      total_tokens: 160,
      completion_tokens_details: { reasoning_tokens: 25 },
    },
  }
}

function fakeEnv(result: unknown): Env {
  return { AI: { run: vi.fn(async () => result) } } as unknown as Env
}

function fakeParent() {
  const score = vi.fn()
  const generation = vi.fn()
  const parent = { traceId: 't', client: { score }, generation } as unknown as LangfuseParent
  return { parent, score, generation }
}

describe('OpenAI chat 格式的模型回應', () => {
  it('tool-selection 讀得到正文，通識問題不再被誤判', async () => {
    const env = fakeEnv(
      openAIChat('{"tool":"general_knowledge","query_type":"general-knowledge","confidence":0.9}')
    )
    const { parent, generation } = fakeParent()
    const { result, usage } = await parseQueryWithLLM(
      env,
      '什麼是先鋒攀登？',
      'model',
      [],
      [],
      [],
      undefined,
      undefined,
      parent
    )
    expect(result?.tool).toBe('general_knowledge')
    expect(result?.query_type).toBe('general-knowledge')
    expect(usage).toEqual({
      prompt_tokens: 120,
      completion_tokens: 40,
      total_tokens: 160,
      estimated: false,
    })
    // Langfuse 記的是正文，不是推理
    expect(generation.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        output: '{"tool":"general_knowledge","query_type":"general-knowledge","confidence":0.9}',
        usage: { promptTokens: 120, completionTokens: 40, totalTokens: 160 },
      })
    )
  })

  it('judge 拿得到分數並送出 score', async () => {
    const env = fakeEnv(openAIChat('{"groundedness": 0.7, "quality": 3, "constraint_ok": true}'))
    const { parent, score } = fakeParent()
    const r = await runJudge(env, 'q', 'ctx', 'ans', { model: 'm' }, parent)
    expect(r.groundedness).toBe(0.7)
    expect(r.quality).toBe(3)
    expect(score).toHaveBeenCalledTimes(3)
  })

  it('HyDE 拿到正文而不是推理', async () => {
    const env = fakeEnv(openAIChat('假設的理想答案', '推理不該出現'))
    const { doc } = await generateHyDE(env, 'q', 'model')
    expect(doc).toBe('假設的理想答案')
  })

  it('推理吃光 max_tokens（正文空、finish_reason=length）時 judge 走空結果路徑、不送 score', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const env = fakeEnv({
      choices: [{ message: { content: '', reasoning_content: '...' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 100, completion_tokens: 60, total_tokens: 160 },
    })
    const { parent, score } = fakeParent()
    const r = await runJudge(env, 'q', 'ctx', 'ans', { model: 'm' }, parent)
    expect(r.groundedness).toBeNull()
    expect(r.quality).toBeNull()
    expect(score).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('step=judge'))
    warn.mockRestore()
  })
})
