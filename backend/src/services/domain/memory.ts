import { D1Database } from '@cloudflare/workers-types'
import { upsertMemory } from '../../repositories/memory'
import type { AI, Env } from '../../types'
import { allowMemoryText, editableMemoryKey, memoryTypes } from '../../utils/ai-privacy'
import { toTraditionalChinese } from '../../utils/opencc'
import { normalizeAIResult, warnIfOutputStarved } from '../core/llm-response'
import { buildThinkingParams } from '../core/model-params'

const LIGHTWEIGHT_MODEL = '@cf/meta/llama-3.1-8b-instruct'

// Task 4.2: 記憶提取 prompt
// 只從用戶問題本身識別用戶資訊，不推斷 AI 回答的內容
const MEMORY_EXTRACTION_PROMPT = `你是一個記憶提取助手。請從以下用戶的問題中，識別出關於這位用戶自身的資訊。

重要規則：
- 只提取用戶明確表達的自身資訊（例如「我是5.11a的程度」、「我偏好台中岩場」）
- 不要推斷或猜測用戶的資訊
- 不要從問題語氣或問法推斷（例如「初學者會問的問題」不算）
- 只使用以下 memory_key（不能使用其他 key）：
  - climbing_level：攀岩程度（如 5.11a、V4 等）
  - preferred_region：偏好地區（如台北、台中等）
  - preferred_style：偏好攀登類型（如運攀、抱石、傳攀）
  - preferred_crag：偏好岩場（如龍洞、小烏來等）
  - preferred_transport：偏好的交通方式
  - dietary_preference：飲食偏好，不含過敏、體重或熱量
  - usual_session_type：平常最常練習的攀登類型
- content 必須逐字摘自使用者本次明確自述，不改寫。
- 不抽取攀岩目標、傷病、心理狀態、個人位置、轉貼內容或他人的陳述
- memory_type 只能是：preference、behavior、fact
- 最多輸出 3 條記憶
- 若沒有符合的資訊，輸出空陣列 []

請輸出 JSON 陣列格式，每項包含：memory_key、memory_type、content
例：[{"memory_key":"climbing_level","memory_type":"fact","content":"5.11a"}]

用戶問題：{query}

輸出（只輸出 JSON，不要其他文字）：`

interface MemoryItem {
  memory_key: string
  memory_type: string
  content: string
}

// 引擎與存檔可能以任意順序完成，同一回合至多啟動一次，失敗或取消不保留待解決的 Promise。
export function memoryTurn(
  env: Env,
  userId: string,
  query: string,
  observedAt: string,
  waitUntil: (task: Promise<void>) => void
) {
  let requested = false
  let messageId: string | null = null
  let started = false
  function start() {
    if (!requested || !messageId || started) return
    started = true
    const options = env.AI_GATEWAY_SLUG ? { gateway: { id: env.AI_GATEWAY_SLUG } } : undefined
    waitUntil(
      extractMemoriesFromQuery(query, userId, env.DB, env.AI, { messageId, observedAt }, options)
    )
  }
  return {
    requestMemoryExtraction() {
      requested = true
      start()
    },
    saved(id: string | null) {
      messageId = id
      start()
    },
  }
}

// Task 4.1: 從用戶問題提取記憶並寫入 DB
export async function extractMemoriesFromQuery(
  query: string,
  userId: string,
  db: D1Database,
  ai: AI,
  origin: { messageId: string; observedAt: string },
  gatewayOptions?: { gateway?: { id: string } }
): Promise<void> {
  if (
    !allowMemoryText(query) ||
    !/(?:我(?!們|们)|\b(?:I|my)\b|私|僕)/i.test(query) ||
    /朋友|同伴|隊友|队友|他|她|轉貼|轉述|說[：:]|「|“|友達|\b(?:friend|they|he|she|said)\b/i.test(
      query
    )
  )
    return
  try {
    // Task 4.1: 只傳入用戶問題，呼叫 llama-3.1-8b 提取結構化記憶
    const prompt = MEMORY_EXTRACTION_PROMPT.replace('{query}', query)
    const result = (await (ai.run as Function)(
      LIGHTWEIGHT_MODEL,
      {
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 300,
        ...buildThinkingParams(LIGHTWEIGHT_MODEL, false),
      },
      gatewayOptions
    )) as { response?: string }

    const resultNorm = normalizeAIResult(result)
    warnIfOutputStarved(resultNorm, 'memory-extraction', LIGHTWEIGHT_MODEL)
    const raw = resultNorm.text
    if (!raw) return

    // Task 4.3: 解析 LLM 回傳 JSON，跳過解析失敗或 content 為空的項目
    let items: MemoryItem[] = []
    try {
      // 嘗試從回應中抽取 JSON 陣列（模型可能在前後加文字）
      const jsonMatch = raw.match(/\[[\s\S]*\]/)
      if (!jsonMatch) return
      items = JSON.parse(jsonMatch[0]) as MemoryItem[]
    } catch {
      return
    }

    if (!Array.isArray(items)) return

    const statement = toTraditionalChinese(query)
    for (const item of items.slice(0, 3)) {
      if (!item || !editableMemoryKey(item.memory_key) || typeof item.content !== 'string') continue
      const content = toTraditionalChinese(item.content.trim())
      if (
        !content ||
        content.length > 100 ||
        /[\r\n]/.test(content) ||
        !statement.includes(content) ||
        !allowMemoryText(content)
      )
        continue
      await upsertMemory(userId, item.memory_key, memoryTypes[item.memory_key], content, db, {
        ...origin,
        query,
      })
    }
  } catch {
    // Task 4.4: 提取失敗不影響主查詢（靜默忽略錯誤）
  }
}
