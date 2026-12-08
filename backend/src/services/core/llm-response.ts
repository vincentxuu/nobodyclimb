/**
 * 統一解析 env.AI.run() 等 LLM 呼叫的回應格式。
 *
 * Workers AI 不同模型回傳的形狀不一樣：
 * - 舊模型（llama-3.x、llama-4-scout）：{ response, tool_calls?, usage? }，response 可能是字串或已解析的物件
 * - 新模型（deepseek-v4.x、gpt-oss、glm-5.x、inkling…）：OpenAI chat 格式
 *   { choices: [{ message: { content, reasoning_content | reasoning, tool_calls }, finish_reason }], usage }
 * - Responses 風格：{ output: [{ content: [{ type: 'output_text', text }] }] }
 *
 * 所有呼叫端都先經過 normalizeAIResult，拿到同一個形狀再往下用。
 * 推理內容（reasoning）與正文分開保存，絕不拿推理當答案：推理吃光 max_tokens 時正文為空，
 * fallback 到推理會把整段思考過程當成回答送出去。
 * usage 的 reasoning_tokens 是 completion_tokens 的子集（OpenAI completion_tokens_details 慣例）。
 */

export interface NormalizedToolCall {
  id?: string
  name: string
  arguments: Record<string, unknown>
}

export interface NormalizedUsage {
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  /** completion_tokens 中用於推理的部分；模型沒回報時為 0 */
  reasoning_tokens: number
}

export interface NormalizedLLMResult {
  text: string
  toolCalls: NormalizedToolCall[]
  usage: NormalizedUsage | undefined
  reasoning?: string
  finishReason?: string
  format: 'workers-ai' | 'openai-chat' | 'responses' | 'unknown'
}

type Rec = Record<string, unknown>

function isRec(v: unknown): v is Rec {
  return v != null && typeof v === 'object' && !Array.isArray(v)
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

const THINK_BLOCK = /<think>[\s\S]*?<\/think>/gi
// 只有開頭沒有結尾：推理被 max_tokens 截斷，整段都是推理
const UNCLOSED_THINK = /<think>[\s\S]*$/i

/** 移除 <think>…</think> 推理區塊，回傳 [正文, 推理] */
function stripThink(text: string): [string, string] {
  if (!/<\/?think>/i.test(text)) return [text, '']
  const parts: string[] = []
  let out = text.replace(THINK_BLOCK, (m) => {
    parts.push(m.replace(/<\/?think>/gi, '').trim())
    return ''
  })
  out = out.replace(UNCLOSED_THINK, (m) => {
    parts.push(m.replace(/<think>/i, '').trim())
    return ''
  })
  // 部分模型只吐結尾標籤（開頭標籤在 chat template 裡）：結尾之前都是推理
  const closeIdx = out.search(/<\/think>/i)
  if (closeIdx !== -1) {
    parts.push(out.slice(0, closeIdx).trim())
    out = out.slice(closeIdx).replace(/<\/think>/i, '')
  }
  return [out, parts.filter(Boolean).join('\n')]
}

/** content 可能是字串、物件（模型已解析 JSON）、或 [{ type: 'text', text }] 片段陣列 */
function contentToText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (
          isRec(part) &&
          (part.type === undefined || part.type === 'text' || part.type === 'output_text')
        ) {
          return typeof part.text === 'string' ? part.text : ''
        }
        return ''
      })
      .join('')
  }
  // llama-4-scout 回 JSON 時 response 已是物件，String() 會變成 "[object Object]"
  if (isRec(content)) return JSON.stringify(content)
  if (content == null) return ''
  return String(content)
}

/** 解析 tool call 參數：物件直接用；字串解析 JSON（容許 markdown 包裹、雙重編碼） */
export function parseToolArguments(raw: unknown): Record<string, unknown> {
  let value: unknown = raw
  for (let i = 0; i < 3 && typeof value === 'string'; i++) {
    const cleaned = value
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
    if (!cleaned) return {}
    try {
      value = JSON.parse(cleaned)
    } catch {
      return {}
    }
  }
  return isRec(value) ? value : {}
}

function normalizeToolCalls(raw: unknown): NormalizedToolCall[] {
  if (!Array.isArray(raw)) return []
  const out: NormalizedToolCall[] = []
  for (const tc of raw) {
    if (!isRec(tc)) continue
    const fn = isRec(tc.function) ? tc.function : undefined
    const nameRaw = (typeof tc.name === 'string' ? tc.name : undefined) ?? fn?.name
    const name = typeof nameRaw === 'string' ? nameRaw.trim() : ''
    if (!name) continue
    const args = parseToolArguments(tc.arguments ?? tc.input ?? fn?.arguments)
    out.push({ ...(tc.id != null ? { id: String(tc.id) } : {}), name, arguments: args })
  }
  return out
}

function normalizeUsage(raw: unknown): NormalizedUsage | undefined {
  if (!isRec(raw)) return undefined
  const prompt = num(raw.prompt_tokens) ?? num(raw.input_tokens)
  const completion = num(raw.completion_tokens) ?? num(raw.output_tokens)
  if (prompt === undefined && completion === undefined) return undefined
  const details = isRec(raw.completion_tokens_details)
    ? raw.completion_tokens_details
    : isRec(raw.output_tokens_details)
      ? raw.output_tokens_details
      : undefined
  const p = prompt ?? 0
  const c = completion ?? 0
  return {
    prompt_tokens: p,
    completion_tokens: c,
    total_tokens: num(raw.total_tokens) ?? p + c,
    reasoning_tokens: num(details?.reasoning_tokens) ?? 0,
  }
}

function finalize(
  format: NormalizedLLMResult['format'],
  rawText: string,
  toolCalls: NormalizedToolCall[],
  usage: NormalizedUsage | undefined,
  reasoningField: string,
  finishReason: string | undefined
): NormalizedLLMResult {
  const [text, thinkReasoning] = stripThink(rawText)
  const reasoning = [reasoningField, thinkReasoning].filter(Boolean).join('\n')
  return {
    text: text.trim(),
    toolCalls,
    usage,
    ...(reasoning ? { reasoning } : {}),
    ...(finishReason ? { finishReason } : {}),
    format,
  }
}

export function normalizeAIResult(result: unknown): NormalizedLLMResult {
  if (!isRec(result)) {
    // 少數呼叫端直接拿到字串
    if (typeof result === 'string') return finalize('unknown', result, [], undefined, '', undefined)
    return { text: '', toolCalls: [], usage: undefined, format: 'unknown' }
  }
  const usage = normalizeUsage(result.usage)

  // OpenAI chat completions
  if (Array.isArray(result.choices)) {
    const choice = isRec(result.choices[0]) ? result.choices[0] : undefined
    const message = isRec(choice?.message) ? choice.message : undefined
    const reasoningRaw = message?.reasoning_content ?? message?.reasoning
    const reasoning = typeof reasoningRaw === 'string' ? reasoningRaw : ''
    // 有些 gateway 同時帶舊格式 tool_calls 在頂層
    const msgCalls = normalizeToolCalls(message?.tool_calls)
    const toolCalls = msgCalls.length ? msgCalls : normalizeToolCalls(result.tool_calls)
    const finishReason =
      typeof choice?.finish_reason === 'string' ? choice.finish_reason : undefined
    return finalize(
      'openai-chat',
      contentToText(message?.content ?? choice?.text),
      toolCalls,
      usage,
      reasoning,
      finishReason
    )
  }

  // Responses API 風格
  if (Array.isArray(result.output)) {
    let text = ''
    let reasoning = ''
    const calls: unknown[] = []
    for (const item of result.output) {
      if (!isRec(item)) continue
      if (item.type === 'reasoning') {
        const summary = Array.isArray(item.summary) ? item.summary : item.content
        reasoning += contentToText(summary)
        continue
      }
      if (item.type === 'function_call') {
        calls.push(item)
        continue
      }
      if (Array.isArray(item.content)) {
        for (const part of item.content) {
          if (isRec(part) && part.type === 'output_text' && typeof part.text === 'string') {
            text += part.text
          }
        }
      }
    }
    const status = typeof result.status === 'string' ? result.status : undefined
    const incomplete = isRec(result.incomplete_details)
      ? result.incomplete_details.reason
      : undefined
    const finishReason =
      incomplete === 'max_output_tokens' ? 'length' : status === 'completed' ? 'stop' : status
    return finalize('responses', text, normalizeToolCalls(calls), usage, reasoning, finishReason)
  }

  // Workers AI 舊格式
  if ('response' in result || 'tool_calls' in result || 'toolCalls' in result) {
    const topCalls = normalizeToolCalls(result.tool_calls)
    const toolCalls = topCalls.length ? topCalls : normalizeToolCalls(result.toolCalls)
    const finishReason = typeof result.finish_reason === 'string' ? result.finish_reason : undefined
    return finalize(
      'workers-ai',
      contentToText(result.response),
      toolCalls,
      usage,
      '',
      finishReason
    )
  }

  return { text: '', toolCalls: [], usage, format: 'unknown' }
}

/**
 * 串流 SSE 單一 chunk 的正文 delta：Workers AI 舊格式 { response } 或 OpenAI { choices: [{ delta: { content } }] }。
 * delta.reasoning_content / reasoning 不算正文，不回傳。
 */
export function streamChunkText(chunk: unknown): string {
  if (!isRec(chunk)) return ''
  if (typeof chunk.response === 'string' && chunk.response) return chunk.response
  if (Array.isArray(chunk.choices)) {
    const choice = isRec(chunk.choices[0]) ? chunk.choices[0] : undefined
    const delta = isRec(choice?.delta) ? choice.delta : undefined
    if (typeof delta?.content === 'string') return delta.content
  }
  return ''
}

// ---------------------------------------------------------------------------
// 呼叫端共用的小工具
// ---------------------------------------------------------------------------

/** 給 logGeneration 的 usage 形狀；模型沒回報時為 undefined */
export function toLangfuseUsage(
  usage: NormalizedUsage | undefined
): { promptTokens: number; completionTokens: number; totalTokens: number } | undefined {
  if (!usage) return undefined
  return {
    promptTokens: usage.prompt_tokens,
    completionTokens: usage.completion_tokens,
    totalTokens: usage.total_tokens,
  }
}

/** 有實際 usage 用實際值，否則從文字長度估算（中文約 2 字元 / token） */
export function toTokenUsageInfo(
  normalized: NormalizedLLMResult,
  inputText: string
): { prompt_tokens: number; completion_tokens: number; total_tokens: number; estimated: boolean } {
  const u = normalized.usage
  if (u) {
    return {
      prompt_tokens: u.prompt_tokens,
      completion_tokens: u.completion_tokens,
      total_tokens: u.total_tokens,
      estimated: false,
    }
  }
  const prompt_tokens = Math.max(1, Math.ceil(inputText.length / 2))
  const completion_tokens = Math.max(1, Math.ceil(normalized.text.length / 2))
  return {
    prompt_tokens,
    completion_tokens,
    total_tokens: prompt_tokens + completion_tokens,
    estimated: true,
  }
}

/**
 * 正文為空且 finish_reason 為 length：推理把 max_tokens 用完了。
 * 記 warning 讓 log 能追查是哪一步、哪個模型；呼叫端照原本「空回應 / 失敗」路徑處理。
 * 回傳 true 表示是這種情況。
 */
export function warnIfOutputStarved(
  normalized: NormalizedLLMResult,
  step: string,
  model?: string
): boolean {
  if (normalized.text || normalized.toolCalls.length > 0) return false
  if (normalized.finishReason !== 'length') return false
  console.warn(
    `[llm] EMPTY_OUTPUT_LENGTH step=${step}${model ? ` model=${model}` : ''} ` +
      `reasoning_chars=${normalized.reasoning?.length ?? 0} ` +
      `reasoning_tokens=${normalized.usage?.reasoning_tokens ?? 0}`
  )
  return true
}
