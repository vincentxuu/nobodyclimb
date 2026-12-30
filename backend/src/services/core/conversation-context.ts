/**
 * 多輪對話的追問支援
 *
 * 解決的問題：chat_history 只帶回答文字，沒帶「參考來源」，而檢索又只看當前 query。
 * 使用者問「這些路線中哪一個看得到風景？」時，「這些路線」指的是上一輪列出的來源，
 * 但 embedding 單獨拿這句去搜，撈到的是描述裡有「風景」的其他路線。
 *
 * 做法（對應 quidproquo「Agent Memory 系統」的 context 注入模式）：
 * 1. 偵測追問（含指代詞或上下文依賴詞）
 * 2. 從 ai_query_logs 找回上一輪的 sources（以 user_id + 回答文字比對，不需前端改動）
 * 3. 把這些來源的完整文件塞進 context 前段（pipeline）或摘要塞進 system prompt（agent）
 * 4. 用輕量模型把追問改寫成獨立問題，讓檢索也吃得到脈絡
 */

import type {
  AIChatMessage,
  AIDocument,
  AIDocumentMetadata,
  AISource,
  AiLocale,
  Env,
} from '../../types'
import type { LangfuseParent } from '../../utils/langfuse'
import { logGeneration } from '../../utils/langfuse'
import { toTraditionalChinese } from '../../utils/opencc'
import { withTimeout } from '../../utils/timeout'
import type { TokenUsageInfo } from '../orchestrators/pipeline/types'
import {
  normalizeAIResult,
  toLangfuseUsage,
  toTokenUsageInfo,
  warnIfOutputStarved,
} from './llm-response'
import { callWithModelFallback, type ModelCallMeta } from './model-fallback'
import { buildThinkingParams } from './model-params'
import { isContextDependentQuery } from './nlp'
import type { LLMResponse } from './types'

// 追問常見的指代詞：這些 / 那條 / 其中 / 哪一條 / 上面 / 剛剛 / 它們 / 第二條 ...
// 指代詞要帶對象才算：「哪個岩場適合新手」「這個週末」「5.11 以上」都是獨立問題，不收 bare 的 哪個／這個／以上
const ANAPHORA_PATTERN =
  /這些|那些|這幾|那幾|其中|哪一條|哪一個|哪條|哪幾|哪個比較|哪個最|上面|上述|剛剛|剛才|前面|它們|這條|那條|第[一二三四五六七八九十\d]+[條個]|these|those|which one|among them/i

/** 上一輪來源最多帶幾筆進 context（避免撐爆 token） */
const MAX_CARRY_OVER_SOURCES = 10
/** 回答文字比對長度（去掉標點與連結後只比 CJK 開頭） */
const RESPONSE_MATCH_LENGTH = 30
/** 改寫 LLM 的超時（毫秒）；這段在 pipeline 開始前串行執行，不能太長 */
const REWRITE_TIMEOUT_MS = 2500
/** 改寫遇到暫時性錯誤時的重試等待與最少剩餘時間（毫秒） */
const REWRITE_RETRY_BACKOFF_MS = 200
const REWRITE_RETRY_MIN_REMAINING_MS = 1200
/** 改寫結果長度上限；超過視為模型失控，退回原 query */
const REWRITE_MAX_LENGTH = 160

/** 判斷 query 是否為依賴前文的追問 */
export function isFollowUpQuery(query: string, recentHistory: AIChatMessage[]): boolean {
  if (recentHistory.length === 0) return false
  return ANAPHORA_PATTERN.test(query) || isContextDependentQuery(query)
}

/** 只留 CJK 字元，讓「有無 markdown 連結」「簡繁差異」都不影響比對 */
export function normalizeForMatch(text: string): string {
  // 回傳時可能比查詢紀錄多出系統影片，保留路線名和其他具名連結。
  const body = text.replace(
    /\[(?:觀看影片|观看影片|Watch video|動画を見る|동영상 보기)\]\(https:\/\/(?:(?:www\.|m\.)?youtube\.com\/watch\?v=|youtu\.be\/)[^)\n]+\)/gi,
    ''
  )
  return toTraditionalChinese(body).replace(/[^一-鿿]/g, '')
}

/**
 * 判斷 log 的回答與歷史中的 assistant 內容是否為同一則。
 * 兩邊都可能多出一段：log 端可能被 judge 加上免責前綴，前端端可能保留串流的 SUGGESTIONS 尾段，
 * 所以取任一方的 CJK 開頭片段，看是否包含在另一方裡。
 */
export function isSameResponse(logResponse: string, historyContent: string): boolean {
  const a = normalizeForMatch(logResponse)
  const b = normalizeForMatch(historyContent)
  if (a.length < 8 || b.length < 8) return false
  return (
    a.includes(b.slice(0, RESPONSE_MATCH_LENGTH)) || b.includes(a.slice(0, RESPONSE_MATCH_LENGTH))
  )
}

/** 找出歷史中最後一則 assistant 訊息 */
function lastAssistantMessage(recentHistory: AIChatMessage[]): AIChatMessage | null {
  for (let i = recentHistory.length - 1; i >= 0; i--) {
    if (recentHistory[i].role === 'assistant' && recentHistory[i].content.trim()) {
      return recentHistory[i]
    }
  }
  return null
}

/**
 * 從 ai_query_logs 找回上一輪回答的 sources。
 *
 * 匿名使用者無法可靠對應 log（user_id 為 NULL），回傳空陣列。
 * 為避免多分頁或舊對話誤配，會用 log 的 response 與歷史中最後一則 assistant 內容比對開頭。
 */
export async function findPreviousTurnSources(
  db: D1Database,
  userId: string | null | undefined,
  recentHistory: AIChatMessage[]
): Promise<AISource[]> {
  if (!userId) return []
  const lastAssistant = lastAssistantMessage(recentHistory)
  if (!lastAssistant) return []
  if (normalizeForMatch(lastAssistant.content).length < 8) return []

  try {
    const rows = await db
      .prepare(
        `SELECT response, sources FROM ai_query_logs
         WHERE user_id = ? AND sources IS NOT NULL AND sources != '[]'
         ORDER BY created_at DESC LIMIT 5`
      )
      .bind(userId)
      .all<{ response: string; sources: string }>()

    for (const row of rows.results ?? []) {
      if (!isSameResponse(row.response ?? '', lastAssistant.content)) continue
      const parsed = JSON.parse(row.sources) as AISource[]
      if (!Array.isArray(parsed)) return []
      return parsed
        .filter((s) => s && typeof s.id === 'string' && (s.type === 'route' || s.type === 'crag'))
        .slice(0, MAX_CARRY_OVER_SOURCES)
    }
  } catch {
    /* 查不到就當沒有，不影響主流程 */
  }
  return []
}

/** 依 sources 取回完整文件（依 sources 順序排列） */
export async function loadCarryOverDocuments(
  db: D1Database,
  sources: AISource[]
): Promise<AIDocument[]> {
  const ids = sources.map((s) => s.id).filter(Boolean)
  if (ids.length === 0) return []
  const placeholders = ids.map(() => '?').join(', ')
  try {
    const rows = await db
      .prepare(
        `SELECT * FROM ai_documents
         WHERE source_id IN (${placeholders}) AND type IN ('route', 'crag')`
      )
      .bind(...ids)
      .all<AIDocument>()
    const bySourceId = new Map<string, AIDocument>()
    for (const doc of rows.results ?? []) bySourceId.set(doc.source_id, doc)
    return ids.map((id) => bySourceId.get(id)).filter((d): d is AIDocument => !!d)
  } catch {
    return []
  }
}

/**
 * Pipeline 用：完整文件區塊，會放在檢索結果前面。
 * 格式與 popularity-rerank 組出的 context 一致（含路線連結），讓 prompt 規則直接適用。
 */
export function buildCarryOverContext(docs: AIDocument[]): string | null {
  if (docs.length === 0) return null
  const body = docs
    .map((d) => {
      let text = d.text
      if (d.type === 'route' && d.metadata) {
        try {
          const meta = JSON.parse(d.metadata) as AIDocumentMetadata
          if (meta.crag_id) text += `\n路線連結：/crag/${meta.crag_id}/route/${d.source_id}`
        } catch {
          /* ignore */
        }
      }
      return text
    })
    .join('\n\n---\n\n')
  return `【上一輪回答提及的路線／岩場】使用者若用「這些」「其中」「哪一條」等指代，指的是以下資料：\n\n${body}`
}

/**
 * Agent 用：精簡清單（名稱 + 摘要），放進 system prompt。
 * 不放完整文件，維持「工具結果才是唯一事實來源」的規則，模型需要細節時自行呼叫工具。
 */
export function buildCarryOverSummary(sources: AISource[]): string | null {
  if (sources.length === 0) return null
  const lines = sources.map((s) => `- ${s.title}${s.excerpt ? `（${s.excerpt}）` : ''}`)
  return [
    '【上一輪回答提及的路線／岩場】',
    '使用者若用「這些」「其中」「哪一條」等指代，指的是以下清單。追問時請針對這些名稱呼叫工具取得細節，不要重新搜尋不相關的路線：',
    ...lines,
  ].join('\n')
}

const REWRITE_PROMPT = `你是攀岩問答系統的查詢改寫助手。使用者的追問依賴前文，請把它改寫成一句不需要對話脈絡也能理解的獨立問題，供檢索使用。

規則：
- 把「這些」「其中」「那條」等指代詞換成具體的路線名稱或岩場名稱
- 保留使用者原本的意圖與條件（難度、地點、類型），不要加入新的條件
- 只輸出改寫後的問題本身，一行，使用{language}，不要解釋、不要加引號

對話歷史：
{history}
{previous_sources}
使用者追問：{query}

改寫後的問題：`

export interface RewriteFollowUpParams {
  env: Env
  query: string
  recentHistory: AIChatMessage[]
  previousSources: AISource[]
  model: string
  /** ai_config fallback_model（已正規化）：主模型容量不足時的備援 */
  fallbackModel?: string
  gatewayOptions?: { gateway: { id: string } }
  langfuseParent?: LangfuseParent | null
  /** assistant 訊息帶入 prompt 的截斷長度 */
  assistantTruncate?: number
  /** 使用者介面語言，決定改寫輸出語言；預設 zh */
  locale?: AiLocale
}

const REWRITE_LANGUAGE: Record<AiLocale, string> = {
  zh: '繁體中文',
  'zh-CN': '简体中文',
  ko: '한국어',
  en: 'English',
  ja: '日本語',
}

export interface RewriteFollowUpResult {
  rewritten: string
  usage: TokenUsageInfo
  /** 實際改寫的模型與是否改用備援 */
  modelMeta: ModelCallMeta
}

/** 從模型輸出取出一行乾淨的問題；不合格回傳 null */
export function sanitizeRewrittenQuery(raw: string, original: string): string | null {
  const firstLine = raw
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0)
  if (!firstLine) return null
  const cleaned = firstLine
    .replace(/^改寫後的問題[:：]\s*/, '')
    .replace(/^[「"'『]+|[」"'』]+$/g, '')
    .trim()
  if (cleaned.length < 2 || cleaned.length > REWRITE_MAX_LENGTH) return null
  if (cleaned === original.trim()) return null
  return cleaned
}

/**
 * 用輕量模型把追問改寫成獨立問題。失敗、超時或輸出不合格時回傳 null，呼叫端沿用原 query。
 */
export async function rewriteFollowUpQuery(
  params: RewriteFollowUpParams
): Promise<RewriteFollowUpResult | null> {
  const { env, query, recentHistory, previousSources, model, gatewayOptions } = params
  const truncate = params.assistantTruncate ?? 600

  const historyText = recentHistory
    .slice(-4)
    .map((m) => {
      const content = m.role === 'assistant' ? m.content.slice(0, truncate) : m.content
      return `${m.role === 'user' ? '使用者' : '助理'}：${content}`
    })
    .join('\n')
  const sourcesText =
    previousSources.length > 0
      ? `\n上一輪回答的參考路線：${previousSources.map((s) => s.title).join('、')}\n`
      : ''
  // 用函式形式替換，避免內容含 $& / $' 等樣式被 String.replace 展開
  const prompt = REWRITE_PROMPT.replace('{history}', () => historyText)
    .replace('{previous_sources}', () => sourcesText)
    .replace('{language}', () => REWRITE_LANGUAGE[params.locale ?? 'zh'])
    .replace('{query}', () => query)

  try {
    // model 為執行期字串，繞過 Workers AI 的 model 字面型別。
    // 必須以 env.AI.run(...) 呼叫：把 run 取成獨立變數再呼叫會遺失 this，
    // Workers AI binding 會立刻丟 TypeError（Cannot set properties of undefined (setting '#options')），
    // 被下方 catch 吞掉後改寫永遠是 null，追問就失去上下文。
    const ai = env.AI as unknown as {
      run: (
        model: string,
        inputs: Record<string, unknown>,
        options?: Record<string, unknown>
      ) => Promise<LLMResponse>
    }
    const rewriteStartedAt = new Date()
    // 容量不足（3040）等暫時性錯誤：主模型帶 rejectIfBusy 會立刻回來，時間還夠就再打一次，
    // 仍失敗改用備援模型；改寫失敗追問會失去上下文
    const rewriteDeadline = Date.now() + REWRITE_TIMEOUT_MS
    const { result, meta } = await withTimeout(
      callWithModelFallback(
        (m, runOptions) =>
          ai.run(
            m,
            {
              messages: [{ role: 'user', content: prompt }],
              max_tokens: 120,
              ...buildThinkingParams(m, false),
            },
            runOptions
          ),
        {
          primaryModel: model,
          fallbackModel: params.fallbackModel,
          runOptions: gatewayOptions,
          deadlineAt: rewriteDeadline,
          backoffMs: REWRITE_RETRY_BACKOFF_MS,
          minRemainingMs: REWRITE_RETRY_MIN_REMAINING_MS,
          fallbackMinRemainingMs: REWRITE_RETRY_MIN_REMAINING_MS,
        }
      ),
      REWRITE_TIMEOUT_MS,
      'followup-rewrite'
    )
    const resultNorm = normalizeAIResult(result)
    warnIfOutputStarved(resultNorm, 'followup-rewrite', meta.model_used)
    const raw = resultNorm.text
    const rewritten = sanitizeRewrittenQuery(raw, query)
    logGeneration(params.langfuseParent ?? null, {
      name: 'followup-rewrite',
      startTime: rewriteStartedAt,
      model: meta.model_used,
      metadata: { ...meta },
      input: [{ role: 'user', content: prompt }],
      output: raw,
      usage: toLangfuseUsage(resultNorm.usage),
    })
    if (!rewritten) return null
    const usage: TokenUsageInfo = toTokenUsageInfo(resultNorm, prompt)
    return { rewritten, usage, modelMeta: meta }
  } catch (err) {
    // 失敗時沿用原 query，但要留下紀錄：之前靜默吞錯讓改寫壞掉近三個月都沒被發現
    console.warn(`[followup-rewrite] failed model=${model}: ${String(err)}`)
    return null
  }
}
