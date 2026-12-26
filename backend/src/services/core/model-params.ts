/**
 * Workers AI 模型呼叫參數的共用工具（core 與 ai-graph provider 共用，避免 core 反向依賴 ai-graph）。
 */

/**
 * Workers AI 官方 input schema（<model>/sync-input.json）宣告 `chat_template_kwargs.enable_thinking`
 * 的模型家族，2026-09-19 逐一查證 admin 頁可選的模型：
 * GLM 4.7 / 5.2 / 5.3(-flash)、DeepSeek v4、Kimi k2.x、Qwen3.8、Nemotron 3、Gemma 4 都有；
 * gpt-oss / Llama / Mistral / qwen3-30b-a3b 沒有（舊版 schema，只有 max_tokens 等基本參數）。
 * 這些模型 enable_thinking 預設 true，1024 max_tokens 會被推理吃光讓正文為空。
 */
const ENABLE_THINKING_MODEL_FAMILIES = [
  'glm-',
  'deepseek-v4',
  'kimi-',
  'qwen3.8',
  'nemotron-3',
  'gemma-4',
]

/**
 * 依模型家族產生「關閉 thinking」的 Workers AI 參數。
 * - 上述家族：chat_template_kwargs.enable_thinking=false
 * - 其他 Qwen3（qwen3-4b / qwen3-30b）：沿用 pipeline（llm-generation.ts）的 budget_tokens: 0 慣例
 * - gpt-oss：無法完全關閉推理，改用 reasoning_effort: 'low' 壓低推理量（生成可用；
 *   60 token 的 judge 預算即使 low 仍不夠，judge 請勿選 gpt-oss）
 * thinking 為 undefined / true 時不加任何參數，沿用模型預設。
 * 注意：只比對 'glm-4' 曾漏掉 glm-5.3-flash（admin 預設 orchestrator），thinking 沒關導致
 * 收尾回答為空、output_guard 退回 fallback 訊息。
 */
export function buildThinkingParams(model: string, thinking?: boolean): Record<string, unknown> {
  if (thinking !== false) return {}
  const m = model.toLowerCase()
  if (ENABLE_THINKING_MODEL_FAMILIES.some((family) => m.includes(family))) {
    return { chat_template_kwargs: { enable_thinking: false } }
  }
  if (m.includes('qwen3')) {
    return { budget_tokens: 0 }
  }
  if (m.includes('gpt-oss')) {
    return { reasoning_effort: 'low' }
  }
  return {}
}
