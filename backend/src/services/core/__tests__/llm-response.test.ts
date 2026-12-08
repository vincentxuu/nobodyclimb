import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  normalizeAIResult,
  parseToolArguments,
  streamChunkText,
  toTokenUsageInfo,
  warnIfOutputStarved,
} from '../llm-response'

describe('normalizeAIResult — Workers AI 舊格式', () => {
  it('response 為字串：去頭尾空白、帶 usage', () => {
    const n = normalizeAIResult({
      response: '  你好 \n',
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    })
    expect(n.format).toBe('workers-ai')
    expect(n.text).toBe('你好')
    expect(n.usage).toEqual({
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
      reasoning_tokens: 0,
    })
    expect(n.toolCalls).toEqual([])
  })

  it('response 為物件（llama-4-scout 回 JSON）時序列化，不會變成 [object Object]', () => {
    const n = normalizeAIResult({ response: { groundedness: 0.8, quality: 3 } })
    expect(n.text).toBe('{"groundedness":0.8,"quality":3}')
  })

  it('舊格式 tool_calls { name, arguments }', () => {
    const n = normalizeAIResult({
      response: '',
      tool_calls: [{ name: 'search_routes', arguments: { grade: '5.10a' } }],
    })
    expect(n.toolCalls).toEqual([{ name: 'search_routes', arguments: { grade: '5.10a' } }])
  })
})

describe('normalizeAIResult — OpenAI chat 格式', () => {
  it('讀 choices[0].message.content，reasoning_content 另外保存、不當答案', () => {
    const n = normalizeAIResult({
      choices: [
        {
          message: {
            role: 'assistant',
            content: '{"tool":"general_knowledge"}',
            reasoning_content: '先想想…',
          },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 80,
        total_tokens: 180,
        completion_tokens_details: { reasoning_tokens: 60 },
      },
    })
    expect(n.format).toBe('openai-chat')
    expect(n.text).toBe('{"tool":"general_knowledge"}')
    expect(n.reasoning).toBe('先想想…')
    expect(n.finishReason).toBe('stop')
    expect(n.usage).toEqual({
      prompt_tokens: 100,
      completion_tokens: 80,
      total_tokens: 180,
      reasoning_tokens: 60,
    })
  })

  it('message.reasoning（gpt-oss）也只進 reasoning', () => {
    const n = normalizeAIResult({
      choices: [{ message: { content: 'ok', reasoning: 'thinking' } }],
    })
    expect(n.text).toBe('ok')
    expect(n.reasoning).toBe('thinking')
  })

  it('content 為片段陣列時串接 text 片段', () => {
    const n = normalizeAIResult({
      choices: [
        {
          message: {
            content: [
              { type: 'text', text: '第一段' },
              { type: 'image_url', image_url: { url: 'x' } },
              { type: 'text', text: '第二段' },
            ],
          },
        },
      ],
    })
    expect(n.text).toBe('第一段第二段')
  })

  it('移除 <think>…</think> 區塊，推理內容移到 reasoning', () => {
    const n = normalizeAIResult({
      choices: [{ message: { content: '<think>\n分析問題\n</think>\n\n最終答案' } }],
    })
    expect(n.text).toBe('最終答案')
    expect(n.reasoning).toBe('分析問題')
  })

  it('只有 </think> 結尾標籤（開頭在 chat template）也能切掉推理', () => {
    const n = normalizeAIResult({ response: '推理過程</think>答案' })
    expect(n.text).toBe('答案')
    expect(n.reasoning).toBe('推理過程')
  })

  it('沒閉合的 <think>（推理被截斷）整段不當答案', () => {
    const n = normalizeAIResult({ choices: [{ message: { content: '<think>想到一半' } }] })
    expect(n.text).toBe('')
  })

  it('OpenAI tool_calls：function.arguments 為 JSON 字串，含雙重編碼', () => {
    const n = normalizeAIResult({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'search_routes', arguments: '{"grade":"5.11a"}' },
              },
              {
                id: 'call_2',
                type: 'function',
                function: { name: 'search_crags', arguments: JSON.stringify('{"region":"北部"}') },
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    })
    expect(n.text).toBe('')
    expect(n.finishReason).toBe('tool_calls')
    expect(n.toolCalls).toEqual([
      { id: 'call_1', name: 'search_routes', arguments: { grade: '5.11a' } },
      { id: 'call_2', name: 'search_crags', arguments: { region: '北部' } },
    ])
  })

  it('finish_reason length 且正文空：text 為空、不拿 reasoning 頂替', () => {
    const n = normalizeAIResult({
      choices: [
        {
          message: { content: '', reasoning_content: '很長的推理'.repeat(50) },
          finish_reason: 'length',
        },
      ],
      usage: {
        prompt_tokens: 300,
        completion_tokens: 60,
        total_tokens: 360,
        completion_tokens_details: { reasoning_tokens: 60 },
      },
    })
    expect(n.text).toBe('')
    expect(n.finishReason).toBe('length')
    expect(n.usage?.reasoning_tokens).toBe(60)
  })
})

describe('normalizeAIResult — Responses 風格', () => {
  it('讀 output[].content[] 的 output_text', () => {
    const n = normalizeAIResult({
      output: [
        { type: 'reasoning', summary: [{ type: 'summary_text', text: 'r' }] },
        { type: 'message', content: [{ type: 'output_text', text: 'hello' }] },
      ],
      usage: { input_tokens: 5, output_tokens: 7, output_tokens_details: { reasoning_tokens: 3 } },
    })
    expect(n.format).toBe('responses')
    expect(n.text).toBe('hello')
    expect(n.usage).toEqual({
      prompt_tokens: 5,
      completion_tokens: 7,
      total_tokens: 12,
      reasoning_tokens: 3,
    })
  })
})

describe('normalizeAIResult — 其他', () => {
  it('undefined / 不認得的形狀回空字串', () => {
    expect(normalizeAIResult(undefined).text).toBe('')
    expect(normalizeAIResult({ foo: 1 }).format).toBe('unknown')
  })

  it('parseToolArguments 容許 markdown 包裹，壞掉的 JSON 回 {}', () => {
    expect(parseToolArguments('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(parseToolArguments('{not json')).toEqual({})
    expect(parseToolArguments(undefined)).toEqual({})
  })

  it('toTokenUsageInfo：有 usage 用實際值，沒有時估算', () => {
    expect(
      toTokenUsageInfo(
        normalizeAIResult({
          response: 'x',
          usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
        }),
        'prompt'
      )
    ).toEqual({ prompt_tokens: 1, completion_tokens: 2, total_tokens: 3, estimated: false })
    expect(toTokenUsageInfo(normalizeAIResult({ response: 'abcd' }), 'abcdef')).toEqual({
      prompt_tokens: 3,
      completion_tokens: 2,
      total_tokens: 5,
      estimated: true,
    })
  })
})

describe('warnIfOutputStarved', () => {
  afterEach(() => vi.restoreAllMocks())

  it('正文空且 finish_reason=length 時記 warning（含步驟名稱）並回 true', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const n = normalizeAIResult({
      choices: [{ message: { content: '' }, finish_reason: 'length' }],
    })
    expect(warnIfOutputStarved(n, 'judge', 'm')).toBe(true)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('step=judge'))
  })

  it('有正文或不是 length 時不記', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(warnIfOutputStarved(normalizeAIResult({ response: 'ok' }), 'x')).toBe(false)
    expect(
      warnIfOutputStarved(
        normalizeAIResult({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] }),
        'x'
      )
    ).toBe(false)
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('streamChunkText', () => {
  it('讀舊格式 response 與 OpenAI delta.content，推理 delta 不算正文', () => {
    expect(streamChunkText({ response: 'a' })).toBe('a')
    expect(streamChunkText({ choices: [{ delta: { content: 'b' } }] })).toBe('b')
    expect(streamChunkText({ choices: [{ delta: { reasoning_content: 'r' } }] })).toBe('')
  })
})
