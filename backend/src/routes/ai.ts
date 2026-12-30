import type { GoalDraftCard } from '@nobodyclimb/schemas'
import { AI_LOCALES } from '@nobodyclimb/types'
import { Hono, type MiddlewareHandler } from 'hono'
import { streamSSE } from 'hono/streaming'
import { describeRoute, validator } from 'hono-openapi'
import { z } from 'zod'
import { canAccessAccount, requireActiveAccount } from '../middleware/active-account'
import { adminMiddleware, authMiddleware } from '../middleware/auth'
import { checkAiRateLimit } from '../middleware/rateLimit'
import {
  type AssistantMessageInput,
  isSessionOwnedBy,
  listSessionMessages,
  saveTurn,
} from '../repositories/chat'
import {
  correctMemory,
  deleteMemory,
  getMemorySource,
  getUserMemories,
} from '../repositories/memory'
import {
  checkTrainingBeforeDelivery,
  isAdult,
  isCampusBoard,
  recordSafety,
  restrictTraining,
  type SafetyRule,
  safetyInput,
  safetyNotice,
  safetyOutput,
} from '../services/agent/safety'
import { type ClefGuardrailTrace, runClefInputGuardrail } from '../services/core/clef-guardrail'
import { EmbeddingService } from '../services/core/embedding'
import { enrichStoredRoutes } from '../services/core/route-details'
import { goalCardResponse } from '../services/domain/goal-card-response'
import { discardGoalDraft, enableGoalDraftRecovery } from '../services/domain/goal-drafts'
import { memoryTurn } from '../services/domain/memory'
import { RecommendationService, readRecommendation } from '../services/domain/recommendation'
import { currentTrainingAccess } from '../services/domain/training'
import { QueryService } from '../services/entry'
import { IndexingService } from '../services/indexing'
import {
  addTokenUsage,
  deductQuotaAndToken,
  getUserQuotaStatus,
  getUserRank,
  initUserRank,
  resetDailyUsage,
} from '../services/rank'
import { Env } from '../types'
import { privateTurn } from '../utils/ai-privacy'
import { SYSTEM_PROMPT } from '../utils/ai-prompts'
import {
  checkInput,
  checkOutput,
  GuardrailError,
  type GuardrailsInputTrace,
} from '../utils/guardrails'
import { TimeoutError } from '../utils/timeout'

const RANK_DISPLAY: Record<string, string> = {
  foothill: '麓',
  wall: '壁',
  ridge: '稜',
  summit: '巔',
}

export const aiRoutes = new Hono<{ Bindings: Env }>()

// =============================================
// Request Schemas
// =============================================

const chatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
})

const askSchema = z.object({
  // 相容舊客戶端。登入身分仍以驗證通過的 JWT 為準。
  expected_user_id: z.string().min(1).max(128).optional(),
  supports_preview: z.boolean().optional(),
  query: z.string().min(2, '問題至少需要 2 個字元').max(500, '問題不能超過 500 個字元'),
  limit: z.number().int().min(1).max(20).optional().default(5),
  include_sources: z.boolean().optional().default(true),
  no_cache: z.boolean().optional().default(false),
  chat_history: z.array(chatMessageSchema).max(20).optional(),
  eval_mode: z.enum(['agent', 'pipeline']).optional(),
  locale: z.enum(AI_LOCALES).optional(),
  // 帶了就由後端把 user / assistant 訊息寫入該 session（前端不需再呼叫 POST /sessions/:id/messages）
  session_id: z.string().min(1).max(64).optional(),
  // 重新生成：不新增 user 訊息，新回答取代該 session 最後一則 assistant 訊息
  regenerate: z.boolean().optional().default(false),
  // 前端每次送出產生；同一次送出重試時沿用，草稿依此判斷是否為同一操作
  client_request_id: z
    .string()
    .trim()
    .min(8)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
})

const sessionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
})

/** SSE heartbeat 間隔：工具執行較久時避免中間 proxy 因閒置切斷連線 */
const SSE_HEARTBEAT_MS = 15000

/** 退還一次問答的次數與 token 預扣量 */
async function refundQuota(db: Env['DB'], userId: string, estimatedTokens: number) {
  await db
    .prepare(
      `UPDATE user_ranks SET daily_ai_used = MAX(0, daily_ai_used - 1), daily_token_used = MAX(0, daily_token_used - ?), updated_at = datetime('now') WHERE user_id = ?`
    )
    .bind(estimatedTokens, userId)
    .run()
}

const searchSchema = z.object({
  q: z.string().min(2, '搜尋關鍵字至少需要 2 個字元'),
  type: z.enum(['route', 'crag', 'video']).optional(),
  limit: z.string().optional(),
  region: z.string().optional(),
  grade_min: z.string().optional(),
  grade_max: z.string().optional(),
  route_type: z.string().optional(),
  crag_id: z.string().optional(),
})

const feedbackSchema = z.object({
  query_id: z.string().min(1, 'query_id 為必填'),
  score: z.number().int().min(1).max(5, '評分需在 1-5 之間'),
  text: z.string().max(500).optional(),
})

const indexSchema = z.object({
  type: z.enum(['route', 'crag', 'all']).default('all'),
  reindex: z.boolean().optional().default(false),
  offset: z.number().int().min(0).optional().default(0),
  limit: z.number().int().min(10).max(150).optional().default(100),
})

// =============================================
// POST /ask - RAG 問答
// =============================================

aiRoutes.post(
  '/ask',
  describeRoute({
    tags: ['AI'],
    summary: 'RAG 問答',
    description:
      '使用自然語言詢問攀岩相關問題，系統根據平台資料生成回答（需登入，受等級配額限制）。加上 `?stream=true` 可啟用 SSE 串流回應（Content-Type: text/event-stream），整輪通過輸出檢查後分段推送 `{"type":"token","token":"..."}` 事件，工具執行時推送 `{"type":"progress","id":"...","tool":"...","status":"executing"|"done","input"?:...,"output"?:"...","is_error"?:boolean,"duration_ms"?:number}` 事件（即時提供狀態，通過輸出檢查後以相同 id 補上工具參數與截斷結果。目標變更不回傳參數，成功狀態在卡片送出後才傳送），請求帶 supports_preview=true 時，既有目標的變更以 {"type":"preview","preview":{...}} 傳送，非串流則在 data.drafts 內附加 preview 欄位。新增目標或未宣告支援時，目標變更草稿另以 {"type":"draft","draft":{...}} 傳送，安全分流送出 {"type":"safety","safety":{...}} 後只送 done。草稿須由本人確認後生效。結束時推送 `{"type":"done",...}` 事件。`{"type":"token_reset"}` 表示先前推送的 token 作廢（agent 該輪改為呼叫工具或 LLM 重試），client 應清空已累積的文字；失敗時推送 `{"type":"error","code":"timeout"|"circuit_open"|"internal","message":"..."}`；以 `:` 開頭的行為 heartbeat。client 中斷連線時後端會停止生成：尚未輸出正文則退還配額，已輸出則把部分內容以 `status: "stopped"` 存入 session。帶 `session_id` 時由後端寫入 user / assistant 訊息（`regenerate: true` 則以新回答取代最後一則 assistant 訊息）。',
    responses: {
      200: {
        description: '問答成功，回傳 AI 回答與來源及剩餘配額（非串流）；或 SSE 串流（stream=true）',
      },
      400: { description: '請求格式錯誤' },
      401: { description: '未登入' },
      403: { description: '帳號已切換或權限已失效' },
      404: { description: 'session_id 不存在或無權限' },
      429: { description: '今日配額已用盡' },
      500: { description: 'AI 服務錯誤' },
    },
  }),
  // 串流建立時會改寫 Cache-Control。等 CORS 的回應標頭合併後再設定，涵蓋安全提醒與一般對話。
  async (c, next) => {
    await next()
    c.header('Cache-Control', 'private, no-store')
  },
  authMiddleware,
  requireActiveAccount,
  validator('json', askSchema),
  async (c) => {
    const observedAt = new Date().toISOString()
    const body = c.req.valid('json')
    const userId = c.get('userId') as string
    if (body.expected_user_id !== undefined && body.expected_user_id !== userId) {
      return c.json(
        { success: false, error: 'Account Changed', message: '登入帳號已變更，請重新載入' },
        403
      )
    }
    const isAdmin = c.get('user')?.role === 'admin'
    const db = c.env.DB

    // IP 速率限制（在配額扣除前，超限不扣配額）
    if (!isAdmin) {
      const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'unknown'
      const rateCheck = await checkAiRateLimit(c.env.CACHE, ip, 20)
      if (!rateCheck.allowed) {
        c.header('Retry-After', String(rateCheck.retryAfter ?? 60))
        return c.json(
          {
            success: false,
            error: 'rate_limited',
            message: `請求過於頻繁，請在 ${rateCheck.retryAfter} 秒後再試。`,
          },
          429
        )
      }
    }

    // session 歸屬驗證（在配額扣除前，失敗不扣配額）
    const sessionId = body.session_id
    if (sessionId && !(await isSessionOwnedBy(sessionId, userId, db))) {
      return c.json({ success: false, error: 'session_not_found', message: 'Session 不存在' }, 404)
    }

    const streamMode = c.req.query('stream') === 'true'
    // 驗證擁有者後先在本機分流。不送 Clef、模型或工具，不扣配額或保存原句。
    const adult =
      !restrictTraining(body.query) &&
      !body.chat_history?.some((m) => m.role === 'user' && restrictTraining(m.content)) &&
      (await isAdult(db, userId))
    const inputRule = safetyInput(body.query, adult)
    if (inputRule) {
      const safety = safetyNotice(inputRule, body.locale)
      await recordSafety(db, inputRule, safety)
      const result = {
        answer: safety.message,
        safety,
        query_id: '',
        sources: [],
        suggested_questions: [],
      }
      if (!streamMode) return c.json({ success: true, data: { ...result, quota: null } })
      return streamSSE(c, async (stream) => {
        await stream.writeSSE({ data: JSON.stringify({ type: 'safety', safety }) })
        await stream.writeSSE({
          data: JSON.stringify({ type: 'done', ...result, quota_remaining: -1 }),
        })
      })
    }

    // 舊客戶端可能仍會回傳安全輪次。捨棄該提問與對應答覆，以免二次送給外部生成模型。
    if (body.chat_history) {
      const history = body.chat_history
      body.chat_history = history.filter((message, index) => {
        if (safetyInput(message.content, adult)) return false
        const previous = history[index - 1]
        return !(
          message.role === 'assistant' &&
          previous?.role === 'user' &&
          safetyInput(previous.content, adult)
        )
      })
    }

    // Task 4.1: 輸入層防護（在配額扣除前執行，驗證失敗不扣配額）
    // Clef 輸入防護（ai_config guardrail_model，預設關）與規則並行啟動；規則先判斷，
    // Clef 只能多攔（enforce）或只記錄（shadow），失敗／逾時一律放行
    const clefGuardPromise: Promise<ClefGuardrailTrace | null> = runClefInputGuardrail(
      c.env,
      db,
      body.query
    ).catch(() => null)
    let guardrailsInputTrace: GuardrailsInputTrace | null = null
    try {
      guardrailsInputTrace = await checkInput(body.query, db)
    } catch (err) {
      if (err instanceof GuardrailError) {
        // 記錄被攔截的請求（不計入配額，但需要知道攻擊來源）
        const guardErr = err as GuardrailError
        const blockedTrace = JSON.stringify({
          guardrails_input: {
            passed: false,
            triggered_check: guardErr.reason,
            matched_pattern: null,
            query_length: body.query.length,
          },
        })
        c.executionCtx.waitUntil(
          db
            .prepare(
              `INSERT INTO ai_query_logs (id, user_id, query, response, sources, latency_ms, token_count, query_type, model_used, retrieval_score, self_reflection_triggered, is_high_consumption, cache_hit, hyde_triggered, pipeline_trace)
             VALUES (?, ?, ?, '', '[]', 0, 0, 'guardrails_blocked', '', 0, 0, 0, 0, 0, ?)`
            )
            .bind(crypto.randomUUID(), userId, '[redacted]', blockedTrace)
            .run()
            .catch(() => {})
        )
        return c.json({ success: false, error: 'InvalidInput', message: guardErr.message }, 400)
      }
      throw err
    }

    const clefGuard = await clefGuardPromise
    if (clefGuard?.blocked) {
      const blockedTrace = JSON.stringify({
        guardrails_input: {
          passed: false,
          triggered_check: 'clef_injection',
          matched_pattern: null,
          query_length: body.query.length,
        },
        guardrails_clef: clefGuard,
      })
      c.executionCtx.waitUntil(
        db
          .prepare(
            `INSERT INTO ai_query_logs (id, user_id, query, response, sources, latency_ms, token_count, query_type, model_used, retrieval_score, self_reflection_triggered, is_high_consumption, cache_hit, hyde_triggered, pipeline_trace)
           VALUES (?, ?, ?, '', '[]', 0, 0, 'guardrails_blocked', '', 0, 0, 0, 0, 0, ?)`
          )
          .bind(crypto.randomUUID(), userId, '[redacted]', blockedTrace)
          .run()
          .catch(() => {})
      )
      return c.json(
        { success: false, error: 'InvalidInput', message: '輸入內容不符合使用規範' },
        400
      )
    }

    // Task 4.2: 預估 token 數（供原子扣除使用）
    // estimatedContextLength = 2000（保守估算：約 5 篇文件 × 400 字）
    const ESTIMATED_CONTEXT_LENGTH = 2000
    const estimatedTokens = Math.ceil(
      (SYSTEM_PROMPT.length + ESTIMATED_CONTEXT_LENGTH + body.query.length) / 2
    )

    // 組裝 extraTrace（guardrails_input 已通過，此處無論 admin 都記錄）
    const startTime = Date.now()
    const extraTrace: Record<string, unknown> = {
      guardrails_input: guardrailsInputTrace,
      ...(clefGuard ? { guardrails_clef: clefGuard } : {}),
      startTime,
    }

    // 管理員不受配額限制
    if (!isAdmin) {
      const today = new Date().toISOString().slice(0, 10)

      // 初始化等級記錄（首次使用）
      await initUserRank(userId, db)

      // 取得等級記錄，並執行 lazy reset（若 last_reset_date 非今日）
      let rank = await getUserRank(userId, db)
      if (rank && rank.last_reset_date !== today) {
        await resetDailyUsage(db)
        rank = await getUserRank(userId, db)
      }

      // Task 4.2: 原子扣除次數與 token 配額（兩個條件同時成立才成功）
      const quotaChanges = await deductQuotaAndToken(userId, estimatedTokens, db)

      if (quotaChanges === 0) {
        // Task 4.3: 判斷是次數耗盡還是 token 耗盡
        const quotaStatus = await getUserQuotaStatus(userId, estimatedTokens, db)
        const resets_at = new Date()
        resets_at.setUTCHours(16, 0, 0, 0)
        if (resets_at <= new Date()) resets_at.setDate(resets_at.getDate() + 1)
        const baseData = {
          tier: rank?.rank_id ?? 'foothill',
          tier_display: RANK_DISPLAY[rank?.rank_id ?? 'foothill'],
          daily_limit: rank?.daily_ai_limit ?? 2,
          daily_used: rank?.daily_ai_used ?? 0,
          resets_at: resets_at.toISOString(),
        }
        if (quotaStatus.tokenExceeded) {
          return c.json(
            {
              success: false,
              error: 'token_quota_exceeded',
              message:
                '今日 Token 配額已用盡，明日台灣時間 00:00 重置。充實攀岩日誌可提升等級獲得更多配額。',
              data: baseData,
            },
            429
          )
        }
        return c.json(
          {
            success: false,
            error: 'quota_exceeded',
            message:
              '今日 AI 使用次數已用完，明日台灣時間 00:00 重置。充實攀岩日誌可提升等級獲得更多次數。',
            data: baseData,
          },
          429
        )
      }

      // 記錄配額資訊到 trace
      extraTrace.quota_check = {
        rank: rank?.rank_id ?? 'foothill',
        daily_ai_used: rank?.daily_ai_used ?? 0,
        daily_ai_limit: rank?.daily_ai_limit ?? 2,
        estimated_tokens: estimatedTokens,
        result: 'passed',
      }
    } else {
      extraTrace.quota_check = {
        rank: 'admin',
        daily_ai_used: 0,
        daily_ai_limit: -1,
        estimated_tokens: estimatedTokens,
        result: 'admin_bypass',
      }
    }

    // Eval mode override（需 X-Eval-Mode header，供 eval 腳本 A/B 測試用）
    const evalHeader = c.req.header('X-Eval-Mode')
    if (evalHeader === 'true' && body.eval_mode) {
      extraTrace.eval_mode_override = body.eval_mode
    }

    // 訊息持久化：一回合結束才把 user + assistant 一起寫入（失敗 / 無正文中斷的回合不落地，
    // 重送也不會產生重複的 user 訊息）；寫入失敗不中斷問答
    const memory =
      sessionId &&
      !body.regenerate &&
      evalHeader !== 'true' &&
      !privateTurn(body.query, body.chat_history)
        ? memoryTurn(c.env, userId, body.query, observedAt, (task) =>
            c.executionCtx.waitUntil(task)
          )
        : null
    const askEnv = memory
      ? { ...c.env, requestMemoryExtraction: memory.requestMemoryExtraction }
      : c.env
    // 每輪共用同一個輸出判斷。寫日誌及快取前先檢查，送出前再核對當下年齡與完整回應。
    // 已經攔截的輪次不得因後續模型回應或使用者設定變更而放行。
    const drafts: GoalDraftCard[] = []
    let blocked: SafetyRule | null = null
    const beforeStorage = async (output: string) => {
      if (blocked) return blocked
      const rule = await checkTrainingBeforeDelivery(
        db,
        userId,
        body.query,
        [output, ...drafts.map((card) => JSON.stringify(card))].join('\n'),
        adult
      )
      blocked ??= rule
      return blocked
    }
    const withholdDrafts = async () => {
      for (const card of drafts) {
        try {
          await discardGoalDraft(db, userId, card.id, card.approval_token, 'safety')
        } catch {
          // 已經換票或失效時不動新版本，也不讓清理錯誤阻止安全提示。
          console.warn('[goals] blocked draft cleanup unavailable')
        }
      }
    }
    // 只在正式回答送出卡片時開啟續編。失敗不得洩漏票證，也不應讓已完成的問答被重送。
    const allowResume = async (card: unknown, queryId: string) => {
      if (evalHeader === 'true') return
      try {
        await enableGoalDraftRecovery(db, userId, card, queryId)
      } catch {
        console.warn('[goals] draft recovery unavailable')
      }
    }
    const saveTurnMessages = (assistant: AssistantMessageInput) =>
      sessionId
        ? saveTurn(
            sessionId,
            { userContent: body.query, regenerate: body.regenerate, assistant },
            db
          )
            .then(({ userMessageId }) => {
              if (assistant.status !== 'stopped') memory?.saved(userMessageId)
            })
            .catch(() => console.error('AI ask: save turn failed'))
        : Promise.resolve()

    // SSE 串流模式
    if (streamMode) {
      let streamedText = ''
      const response = streamSSE(c, async (stream) => {
        // 先註冊一個 waitUntil 撐住 invocation：2026-09-21 以 wrangler dev 實測，沒有它的話 client 一斷線
        // runtime 就直接取消整個 handler，onAbort 與收尾（退配額、存部分回答）都不會執行
        let releaseInvocation: () => void = () => {}
        c.executionCtx.waitUntil(
          new Promise<void>((resolve) => {
            releaseInvocation = resolve
          })
        )
        const heartbeat = setInterval(() => {
          stream.write(': ping\n\n').catch(() => {})
        }, SSE_HEARTBEAT_MS)
        // 原始模型片段可能在重試時被撤回，也可能與最後的去識別化答案不同。
        // 僅在與核准正文完全一致時沿用分段，永不直接轉送模型事件。
        const tokens: string[] = []
        let bufferedChars = 0
        const tools = new Map<string, import('../services/agent/types').ProgressEvent>()
        // 可執行卡片一旦交付就不能靠 token_reset 收回。等整輪通過檢查再送出。
        const pendingCards: string[] = []
        // 工具只負責排入草稿。整輪可能被安全規則擋下或中止，卡片送出後才通知成功。
        const draftCompletions = new Map<string, string>()
        // 收尾只能做一次：正常完成、client 中斷、串流失敗三者互斥
        let settled = false
        const queryService = new QueryService(askEnv, beforeStorage)

        // client 中斷（按停止、關頁面）：立刻中止 LLM / 工具並做收尾，不等 ask() unwind——
        // 工具執行與 Workers AI 的 AI.run 無法即時取消，等它們結束可能超過斷線後 waitUntil 的寬限期。
        // 還沒看到任何正文（思考 / 工具階段就按停止）→ 全額退還、不落地；
        // 已經看到部分回答 → 次數照扣（避免「快結束才按停止」白嫖），存下部分內容。
        const abortController = new AbortController()
        stream.onAbort(() => {
          abortController.abort()
          if (settled) return
          settled = true
          const partial = blocked ? '' : streamedText.trim()
          c.executionCtx.waitUntil(
            (async () => {
              // 被中斷的請求也要留紀錄：LLM / 工具已實際消耗，且「無正文就中斷」會退還配額，
              // 沒有 log 就無從察覺反覆停止的濫用
              await db
                .prepare(
                  `INSERT INTO ai_query_logs (id, user_id, query, response, sources, latency_ms, token_count, query_type, model_used, retrieval_score, self_reflection_triggered, is_high_consumption, cache_hit, hyde_triggered, pipeline_trace)
                   VALUES (?, ?, ?, ?, '[]', ?, 0, 'client_aborted', '', 0, 0, 0, 0, 0, ?)`
                )
                .bind(
                  crypto.randomUUID(),
                  userId,
                  '[redacted]',
                  '[redacted]',
                  Date.now() - ((extraTrace.startTime as number) || Date.now()),
                  JSON.stringify({
                    client_aborted: {
                      had_partial: partial.length > 0,
                      streamed_chars: partial.length,
                      quota_refunded: !partial && !isAdmin,
                    },
                    ...(extraTrace.guardrails_input
                      ? { guardrails_input: extraTrace.guardrails_input }
                      : {}),
                  })
                )
                .run()
                .catch((err) => console.error('AI ask: client_aborted log failed:', err))
              if (!partial) {
                if (!isAdmin) await refundQuota(db, userId, estimatedTokens)
                return
              }
              // 串流中按「清除」會先刪 session，此時不要再把 stopped 訊息寫回去
              if (sessionId && !(await isSessionOwnedBy(sessionId, userId, db))) return
              await saveTurnMessages({ content: checkOutput(partial).output, status: 'stopped' })
            })().catch((err) => console.error('AI ask stream abort cleanup failed:', err))
          )
        })

        // 反向代理可能仍在讀取 response。請求先取消時也要觸發相同的中止收尾。
        const requestSignal = c.req.raw.signal
        const cancelStream = () => stream.abort()
        requestSignal.addEventListener('abort', cancelStream, { once: true })
        try {
          if (requestSignal.aborted) {
            cancelStream()
            return
          }
          const result = await queryService.askStream(
            body,
            userId,
            async (data) => {
              if (settled) return
              const event = JSON.parse(data) as {
                type: string
                token?: string
                draft?: GoalDraftCard
                preview?: GoalDraftCard
              }
              const card =
                event.type === 'draft'
                  ? event.draft
                  : event.type === 'preview'
                    ? event.preview
                    : undefined
              if (card) drafts.push(card)
              // askStream 的錯誤訊息來自固定範本。生成失敗時仍須通知用戶端結束。
              if (event.type === 'error') {
                await stream.writeSSE({ data })
                return
              }
              if (blocked) return
              if (event.type === 'token' && event.token) {
                // 超出分段預算時只傳最終正文，避免持有無界的原始輸出。
                bufferedChars += event.token.length
                if (bufferedChars <= 4096) tokens.push(event.token)
              } else if (event.type === 'token_reset') {
                tokens.length = 0
                bufferedChars = 0
              } else if (event.type === 'draft' || event.type === 'preview') {
                blocked = safetyOutput(body.query, data, adult)
                if (!blocked) pendingCards.push(data)
              }
            },
            c.executionCtx,
            extraTrace,
            async (event) => {
              if (settled || blocked) return
              blocked = safetyOutput(body.query, JSON.stringify(event), adult)
              if (blocked) return
              const previous = tools.get(event.id)
              const id = previous?.id ?? crypto.randomUUID()
              const { type, tool, status, is_error, duration_ms } = event
              tools.set(event.id, { ...event, id, input: event.input ?? previous?.input })
              if (tool === 'draft_goal_change' && status === 'done' && !is_error) {
                draftCompletions.set(
                  id,
                  JSON.stringify({ type, id, tool, status, is_error: false, duration_ms })
                )
                return
              }
              // 不傳送模型提供的呼叫 ID、工具參數或查詢結果。
              await stream.writeSSE({
                data: JSON.stringify({ type, id, tool, status, is_error, duration_ms }),
              })
            },
            abortController.signal
          )
          if (settled) return
          const { output: answer } = checkOutput(result.answer)
          const rule =
            blocked ??
            (await checkTrainingBeforeDelivery(
              db,
              userId,
              body.query,
              [
                result.answer,
                ...(result.suggested_questions ?? []),
                JSON.stringify(result.sources),
                ...pendingCards,
                ...Array.from(tools.values(), (event) => JSON.stringify(event)),
              ].join('\n'),
              adult
            ))
          if (settled) return
          if (!rule) {
            for (const event of tools.values()) {
              if (settled) return
              if (
                event.status !== 'done' ||
                (event.input === undefined && event.output === undefined)
              )
                continue
              // 若工具明細包含個資、票證或提示詞，不回傳整份明細，保留既有狀態。
              // id 是伺服器產生且已送出的 UUID，數字前綴可能誤中電話規則。
              // 僅排除頂層識別碼，工具輸入與結果中的識別碼仍須檢查。
              const details = JSON.stringify({ ...event, id: undefined })
              if (
                /approval_token|undo_token/i.test(details) ||
                checkOutput(details).output !== details
              )
                continue
              if (draftCompletions.has(event.id)) {
                draftCompletions.set(event.id, JSON.stringify({ ...event, input: undefined }))
                continue
              }
              await stream.writeSSE({ data: JSON.stringify(event) })
            }
            if (!pendingCards.length && bufferedChars && answer) {
              const chunks =
                bufferedChars === answer.length && tokens.join('') === answer ? tokens : [answer]
              for (const token of chunks) {
                if (settled) return
                await stream.writeSSE({ data: JSON.stringify({ type: 'token', token }) })
              }
            }
          }
          if (settled) return
          settled = true
          // Task 4.4: 更新實際 token 消耗（修正預估與實際差額）
          if (!isAdmin) {
            await addTokenUsage(
              userId,
              queryService.getLastTokenCount() ?? estimatedTokens,
              estimatedTokens,
              db
            )
          }

          if (rule) {
            await withholdDrafts()
            const safety = safetyNotice(rule, body.locale)
            await recordSafety(db, rule, safety)
            await stream.writeSSE({ data: JSON.stringify({ type: 'safety', safety }) })
            await stream.writeSSE({
              data: JSON.stringify({
                type: 'done',
                answer: safety.message,
                safety,
                query_id: '',
                sources: [],
                suggested_questions: [],
                quota_remaining: -1,
              }),
            })
            return
          }
          await saveTurnMessages({
            content: answer,
            sources: result.sources,
            suggestedQuestions: result.suggested_questions,
            queryId: result.query_id,
          })

          // 取得最新配額（供 done 事件）；查不到就回 -1，不能因此走到退款
          let quotaRemaining = -1
          if (!isAdmin) {
            const updatedRank = await getUserRank(userId, db).catch(() => null)
            if (updatedRank) {
              quotaRemaining = Math.max(0, updatedRank.daily_ai_limit - updatedRank.daily_ai_used)
            }
          }

          for (const data of pendingCards) {
            if (abortController.signal.aborted) return
            const event = JSON.parse(data)
            await allowResume(event.preview ?? event.draft, result.query_id)
            if (abortController.signal.aborted) return
            await stream.writeSSE({ data })
          }
          for (const [id, data] of draftCompletions) {
            if (abortController.signal.aborted) return
            // 交付數量不符時無法可靠配對，不向用戶宣告成功。
            await stream.writeSSE({
              data:
                draftCompletions.size === pendingCards.length
                  ? data
                  : JSON.stringify({
                      type: 'progress',
                      id,
                      tool: 'draft_goal_change',
                      status: 'done',
                      is_error: true,
                    }),
            })
          }
          // 卡片到達前不提示使用者核對。正文已通過整輪檢查，合併成一次事件。
          if (abortController.signal.aborted) return
          if (pendingCards.length && bufferedChars && answer) {
            await stream.writeSSE({ data: JSON.stringify({ type: 'token', token: answer }) })
          }
          await stream.writeSSE({
            data: JSON.stringify({
              type: 'done',
              query_id: result.query_id,
              answer,
              sources: result.sources,
              suggested_questions: result.suggested_questions,
              quota_remaining: quotaRemaining,
            }),
          })
        } catch {
          // client 中斷的收尾已在 onAbort 做完
          if (settled) return
          settled = true
          // Task 4.5: 串流失敗時退還次數與 token 預扣量
          if (!isAdmin) await refundQuota(db, userId, estimatedTokens)
          console.error('AI ask stream failed')
          // askStream 已寫入 error 事件，此處確保串流結束
        } finally {
          requestSignal.removeEventListener('abort', cancelStream)
          clearInterval(heartbeat)
          releaseInvocation()
        }
      })
      // Hono 的 writeSSE 可能在讀取端收到事件之前或之後才完成。
      // 在回應實際被讀取時才計入中止存檔，不預讀下一段正文。
      const reader = response.body!.getReader()
      const decoder = new TextDecoder()
      const bodyStream = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            const { done, value } = await reader.read()
            if (done) return controller.close()
            const frame = decoder.decode(value)
            if (frame.startsWith('data: {"type":"token","token":')) {
              streamedText += JSON.parse(frame.slice(6)).token
            }
            controller.enqueue(value)
          },
          cancel: (reason) => reader.cancel(reason),
        },
        { highWaterMark: 0 }
      )
      return new Response(bodyStream, response)
    }

    // 非串流模式
    try {
      const queryService = new QueryService(askEnv, beforeStorage)
      // 非串流同樣能操作草稿，票證只在這次 HTTP 回應中傳送。
      const aiResult = await queryService.ask(
        body,
        userId,
        c.executionCtx,
        undefined,
        extraTrace,
        undefined,
        {
          onDraft: async (draft) => {
            drafts.push(goalCardResponse(draft, body.supports_preview))
          },
        }
      )

      // Task 4.4: 更新實際 token 消耗（修正預估與實際差額）
      if (!isAdmin) {
        await addTokenUsage(
          userId,
          queryService.getLastTokenCount() ?? estimatedTokens,
          estimatedTokens,
          db
        )
      }

      // Task 4.6: 輸出層防護（路由層二次保護，query.ts 已做過一次）
      const { output: filteredAnswer } = checkOutput(aiResult.answer)

      const rule =
        blocked ??
        (await checkTrainingBeforeDelivery(
          db,
          userId,
          body.query,
          [
            filteredAnswer,
            ...(aiResult.suggested_questions ?? []),
            JSON.stringify(aiResult.sources),
            JSON.stringify(drafts),
          ].join('\n'),
          adult
        ))
      if (rule) {
        await withholdDrafts()
        const safety = safetyNotice(rule, body.locale)
        await recordSafety(db, rule, safety)
        c.header('Cache-Control', 'private, no-store')
        return c.json({
          success: true,
          data: {
            answer: safety.message,
            safety,
            query_id: '',
            sources: [],
            suggested_questions: [],
            quota: null,
          },
        })
      }

      await saveTurnMessages({
        content: filteredAnswer,
        sources: aiResult.sources,
        suggestedQuestions: aiResult.suggested_questions,
        queryId: aiResult.query_id,
      })

      // 管理員不回傳配額資訊；一般用戶取得最新狀態
      let quota = null
      if (!isAdmin) {
        const updatedRank = await getUserRank(userId, db)
        quota = updatedRank
          ? {
              tier: updatedRank.rank_id,
              tier_display: RANK_DISPLAY[updatedRank.rank_id] ?? updatedRank.rank_id,
              daily_limit: updatedRank.daily_ai_limit,
              daily_used: updatedRank.daily_ai_used,
              remaining: Math.max(0, updatedRank.daily_ai_limit - updatedRank.daily_ai_used),
            }
          : null
      }

      // Langfuse trace id 不是機密，回給呼叫端方便對照 trace（eval 腳本用來建 dataset run item）
      const traceId = queryService.getLastTraceId()
      if (traceId) c.header('X-Trace-Id', traceId)

      if (drafts.length) {
        c.header('Cache-Control', 'private, no-store')
        await Promise.all(drafts.map((card) => allowResume(card, aiResult.query_id)))
      }
      return c.json({
        success: true,
        data: { ...aiResult, answer: filteredAnswer, quota, ...(drafts.length ? { drafts } : {}) },
      })
    } catch (error) {
      // 所有錯誤都退還配額（408 超時、503 熔斷、500 內部錯誤）
      if (!isAdmin) await refundQuota(db, userId, estimatedTokens)

      // 記錄超時/熔斷事件到 ai_query_logs（不計配額但需追蹤）
      const errorType =
        error instanceof TimeoutError
          ? 'pipeline_timeout'
          : (error as any)?.code === 'CIRCUIT_BREAKER_OPEN'
            ? 'circuit_breaker_rejected'
            : 'internal_error'
      // 上游錯誤可能帶有完整請求或工具參數。只記錄本地產生的分類和數值。
      console.error('AI ask failed', errorType)
      const errorTrace: Record<string, unknown> = {
        error: errorType,
        ...(error instanceof TimeoutError ? { timeout_ms: error.timeoutMs } : {}),
        ...(errorType === 'circuit_breaker_rejected' ? { state: 'open', action: 'rejected' } : {}),
        query_length: body.query.length,
      }
      c.executionCtx.waitUntil(
        db
          .prepare(
            `INSERT INTO ai_query_logs (id, user_id, query, response, sources, latency_ms, token_count, query_type, model_used, retrieval_score, self_reflection_triggered, is_high_consumption, cache_hit, hyde_triggered, pipeline_trace)
           VALUES (?, ?, ?, '', '[]', ?, 0, ?, '', 0, 0, 0, 0, 0, ?)`
          )
          .bind(
            crypto.randomUUID(),
            userId,
            '[redacted]',
            Date.now() - ((extraTrace?.startTime as number) || Date.now()),
            errorType,
            JSON.stringify(errorTrace)
          )
          .run()
          .catch(() => {})
      )

      // TimeoutError → 408
      if (error instanceof TimeoutError) {
        return c.json(
          { success: false, error: 'pipeline_timeout', message: '查詢處理超時，請稍後再試。' },
          408
        )
      }
      // Circuit Breaker → 503
      if ((error as any)?.code === 'CIRCUIT_BREAKER_OPEN') {
        return c.json(
          {
            success: false,
            error: 'service_unavailable',
            message: 'AI 服務暫時不可用，請稍後再試。',
          },
          503
        )
      }
      return c.json(
        { success: false, error: 'AIError', message: '抱歉，AI 服務暫時無法使用，請稍後再試。' },
        500
      )
    }
  }
)

// 切換帳號後，HTTP 重試可能使用新 JWT。畫面提供的身分只用來拒絕錯配，不能授權。
// 保留尚未送出此欄位的舊客戶端，拒絕空值或多個版本的參數。
const checkScreenOwner: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const expected = c.req.queries('expected_user_id')
  if (expected && (expected.length !== 1 || expected[0] !== c.get('userId'))) {
    return c.json(
      { success: false, error: 'Account Changed', message: '登入帳號已變更，請重新載入' },
      403
    )
  }
  await next()
}

// =============================================
// GET /quota/me - 查詢當前用戶配額
// =============================================

aiRoutes.get(
  '/quota/me',
  describeRoute({
    tags: ['AI'],
    summary: '查詢我的 AI 配額',
    description: '取得當前用戶的等級、積分與今日 AI 使用配額狀態',
    responses: {
      200: { description: '配額資訊' },
      401: { description: '未登入' },
      403: { description: '畫面帳號不符、帳號或權限已失效' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  checkScreenOwner,
  async (c) => {
    const userId = c.get('userId') as string
    const isAdmin = c.get('user')?.role === 'admin'
    const db = c.env.DB

    // 管理員不受配額限制，直接回傳無限制狀態
    if (isAdmin) {
      return c.json({
        success: true,
        data: {
          tier: 'admin',
          tier_display: '管理員',
          daily_limit: -1,
          daily_used: 0,
          remaining: -1,
          score: 0,
          resets_at: null,
          token_limit: -1,
          token_used: 0,
          token_remaining: -1,
        },
      })
    }

    const today = new Date().toISOString().slice(0, 10)

    await initUserRank(userId, db)
    let rank = await getUserRank(userId, db)

    if (rank && rank.last_reset_date !== today) {
      await resetDailyUsage(db)
      rank = await getUserRank(userId, db)
    }

    if (!rank) return c.json({ success: false, error: 'NotFound' }, 404)

    const resets_at = new Date()
    resets_at.setUTCHours(16, 0, 0, 0)
    if (resets_at <= new Date()) resets_at.setDate(resets_at.getDate() + 1)

    return c.json({
      success: true,
      data: {
        tier: rank.rank_id,
        tier_display: RANK_DISPLAY[rank.rank_id] ?? rank.rank_id,
        daily_limit: rank.daily_ai_limit,
        daily_used: rank.daily_ai_used,
        remaining: Math.max(0, rank.daily_ai_limit - rank.daily_ai_used),
        score: rank.score,
        resets_at: resets_at.toISOString(),
        token_limit: rank.daily_token_limit,
        token_used: rank.daily_token_used,
        token_remaining: Math.max(0, rank.daily_token_limit - rank.daily_token_used),
      },
    })
  }
)

// =============================================
// GET /search - 語義搜尋
// =============================================

aiRoutes.get(
  '/search',
  describeRoute({
    tags: ['AI'],
    summary: '語義搜尋',
    description: '使用向量相似度搜尋路線、岩場、影片，不呼叫 LLM',
    responses: {
      200: { description: '搜尋成功' },
      400: { description: '請求格式錯誤' },
    },
  }),
  validator('query', searchSchema),
  async (c) => {
    const {
      q,
      type,
      limit: limitStr,
      region,
      grade_min,
      grade_max,
      route_type,
      crag_id,
    } = c.req.valid('query')

    const limit = limitStr ? Math.min(parseInt(limitStr, 10) || 10, 50) : 10

    try {
      const queryService = new QueryService(c.env)
      const result = await queryService.search({
        query: q,
        type,
        limit,
        filters: {
          region,
          grade_min: grade_min ? parseInt(grade_min, 10) : undefined,
          grade_max: grade_max ? parseInt(grade_max, 10) : undefined,
          route_type,
          crag_id,
        },
      })
      return c.json({ success: true, data: result })
    } catch (error) {
      console.error('AI search error:', error)
      return c.json(
        { success: false, error: 'AIError', message: '搜尋服務暫時無法使用，請稍後再試。' },
        500
      )
    }
  }
)

// =============================================
// POST /feedback - 使用者回饋
// =============================================

aiRoutes.post(
  '/feedback',
  describeRoute({
    tags: ['AI'],
    summary: '提交回饋',
    description: '對 AI 回答評分（1-5 分）',
    responses: {
      200: { description: '回饋提交成功' },
      400: { description: '請求格式錯誤或 query_id 不存在' },
    },
  }),
  validator('json', feedbackSchema),
  async (c) => {
    const { query_id, score, text } = c.req.valid('json')

    try {
      const result = await c.env.DB.prepare(
        `UPDATE ai_query_logs
         SET feedback_score = ?, feedback_text = ?
         WHERE id = ?`
      )
        .bind(score, text ?? null, query_id)
        .run()

      if (result.meta.changes === 0) {
        return c.json({ success: false, error: 'NotFound', message: '找不到指定的查詢記錄' }, 400)
      }

      // 低分 feedback 與評分差異自動標記
      const queryService = new QueryService(c.env)
      if (score <= 2) {
        await queryService.flagResponse(query_id, 'low_feedback')
      }

      // 評分差異：將 feedback_score (1-5) 正規化為 1-4，與 auto_score 比對
      const logRow = await c.env.DB.prepare(`SELECT auto_score FROM ai_query_logs WHERE id = ?`)
        .bind(query_id)
        .first<{ auto_score: number | null }>()

      if (logRow?.auto_score !== null && logRow?.auto_score !== undefined) {
        const normalizedFeedback = score <= 2 ? 1 : score === 3 ? 2 : score === 4 ? 3 : 4
        if (Math.abs(normalizedFeedback - logRow.auto_score) >= 2) {
          await queryService.flagResponse(query_id, 'score_discrepancy')
        }
      }

      return c.json({ success: true, message: '感謝您的回饋！' })
    } catch (error) {
      console.error('AI feedback error:', error)
      return c.json(
        { success: false, error: 'DatabaseError', message: '回饋提交失敗，請稍後再試。' },
        500
      )
    }
  }
)

// =============================================
// Chat Session API
// =============================================

const createMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1),
  suggested_questions: z.array(z.string()).optional(),
  query_id: z.string().optional(),
})

// POST /sessions - 建立新 session
aiRoutes.post(
  '/sessions',
  describeRoute({
    tags: ['AI'],
    summary: '建立對話 session',
    description: '為已登入用戶建立新的聊天 session',
    responses: {
      200: { description: '建立成功' },
      401: { description: '需要登入' },
      403: { description: '畫面帳號不符、帳號或權限已失效' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  checkScreenOwner,
  async (c) => {
    const userId = c.get('userId')
    const id = crypto.randomUUID()
    const now = Math.floor(Date.now() / 1000)

    await c.env.DB.prepare(
      `INSERT INTO chat_sessions (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
    )
      .bind(id, userId, '新對話', now, now)
      .run()

    return c.json({ success: true, data: { id, title: '新對話', created_at: now } })
  }
)

// GET /sessions - 取得我的 session 列表
aiRoutes.get(
  '/sessions',
  describeRoute({
    tags: ['AI'],
    summary: '取得聊天記錄列表',
    description:
      '回傳已登入用戶的對話 session（依最近更新排序），支援 `page` / `limit` 分頁，預設前 20 筆',
    responses: {
      200: { description: '查詢成功' },
      401: { description: '需要登入' },
      403: { description: '畫面帳號不符、帳號或權限已失效' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  checkScreenOwner,
  validator('query', sessionsQuerySchema),
  async (c) => {
    const userId = c.get('userId')
    const { page, limit } = c.req.valid('query')
    const [{ results }, countRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT id, title, created_at, updated_at FROM chat_sessions
         WHERE user_id = ? ORDER BY updated_at DESC LIMIT ? OFFSET ?`
      )
        .bind(userId, limit, (page - 1) * limit)
        .all<{ id: string; title: string; created_at: number; updated_at: number }>(),
      c.env.DB.prepare(`SELECT COUNT(*) AS total FROM chat_sessions WHERE user_id = ?`)
        .bind(userId)
        .first<{ total: number }>(),
    ])
    const total = countRow?.total ?? 0
    const restricted =
      results.some((row) => isCampusBoard(row.title)) && !(await isAdult(c.env.DB, userId))
    c.header('Cache-Control', 'private, no-store')
    return c.json({
      success: true,
      data: restricted
        ? results.map((row) => (isCampusBoard(row.title) ? { ...row, title: '…' } : row))
        : results,
      pagination: { page, limit, total, total_pages: Math.ceil(total / limit) },
    })
  }
)

// GET /sessions/:id/messages - 取得指定 session 的訊息
aiRoutes.get(
  '/sessions/:id/messages',
  describeRoute({
    tags: ['AI'],
    summary: '取得 session 訊息',
    responses: {
      200: { description: '查詢成功' },
      401: { description: '需要登入' },
      403: { description: '畫面帳號不符、帳號或權限已失效' },
      404: { description: 'Session 不存在或無權限' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  checkScreenOwner,
  async (c) => {
    const userId = c.get('userId')
    const sessionId = c.req.param('id')

    // 驗證 session 歸屬
    if (!(await isSessionOwnedBy(sessionId, userId, c.env.DB))) {
      return c.json({ success: false, error: 'NotFound', message: 'Session 不存在' }, 404)
    }

    const rows = await listSessionMessages(sessionId, c.env.DB)
    // sources 回傳已 parse 的陣列；suggested_questions 維持 JSON 字串（既有 client 自行解析）
    const data = rows.map((row) => {
      let sources: unknown = null
      if (row.sources) {
        try {
          sources = JSON.parse(row.sources)
        } catch {
          sources = null
        }
      }
      return { ...row, sources }
    })
    await enrichStoredRoutes(c.env.DB, data)
    c.header('Cache-Control', 'private, no-store')
    // 年齡設定可能在對話後改變。包含受限項目的提問與對應回答只在讀取時遮蔽。
    const restricted = data.map((row) =>
      isCampusBoard([row.content, row.suggested_questions, JSON.stringify(row.sources)].join('\n'))
    )
    if (restricted.some(Boolean) && !(await isAdult(c.env.DB, userId))) {
      const notice = safetyNotice('campus').message
      return c.json({
        success: true,
        data: data.map((row, index) => {
          const paired =
            row.role === 'assistant' && data[index - 1]?.role === 'user' && restricted[index - 1]
          if (!restricted[index] && !paired) return row
          return {
            ...row,
            content: row.role === 'user' ? '…' : notice,
            sources: null,
            suggested_questions: null,
            query_id: null,
          }
        }),
      })
    }
    return c.json({ success: true, data })
  }
)

// DELETE /sessions/:id - 刪除 session
aiRoutes.delete(
  '/sessions/:id',
  describeRoute({
    tags: ['AI'],
    summary: '刪除對話 session',
    responses: {
      200: { description: '刪除成功' },
      401: { description: '需要登入' },
      403: { description: '畫面帳號不符、帳號或權限已失效' },
      404: { description: 'Session 不存在或無權限' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  checkScreenOwner,
  async (c) => {
    const userId = c.get('userId')
    const sessionId = c.req.param('id')

    const result = await c.env.DB.prepare(`DELETE FROM chat_sessions WHERE id = ? AND user_id = ?`)
      .bind(sessionId, userId)
      .run()

    if (result.meta.changes === 0) {
      return c.json({ success: false, error: 'NotFound', message: 'Session 不存在' }, 404)
    }

    return c.json({ success: true, message: 'Session 已刪除' })
  }
)

// POST /sessions/:id/messages - 儲存訊息
aiRoutes.post(
  '/sessions/:id/messages',
  describeRoute({
    tags: ['AI'],
    summary: '儲存訊息',
    responses: {
      200: { description: '儲存成功' },
      401: { description: '需要登入' },
      403: { description: '畫面帳號不符、帳號或權限已失效' },
      404: { description: 'Session 不存在或無權限' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  checkScreenOwner,
  validator('json', createMessageSchema),
  async (c) => {
    const userId = c.get('userId')
    const sessionId = c.req.param('id')
    const { role, content, suggested_questions, query_id } = c.req.valid('json')

    // 驗證 session 歸屬
    const session = await c.env.DB.prepare(
      `SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?`
    )
      .bind(sessionId, userId)
      .first()

    if (!session) {
      return c.json({ success: false, error: 'NotFound', message: 'Session 不存在' }, 404)
    }

    const id = crypto.randomUUID()
    const now = Math.floor(Date.now() / 1000)

    await c.env.DB.prepare(
      `INSERT INTO chat_messages (id, session_id, role, content, suggested_questions, query_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        sessionId,
        role,
        content,
        suggested_questions ? JSON.stringify(suggested_questions) : null,
        query_id ?? null,
        now
      )
      .run()

    // 更新 session 的 updated_at 與 title（第一則 user 訊息作為標題）
    if (role === 'user') {
      const title = content.slice(0, 50)
      await c.env.DB.prepare(
        `UPDATE chat_sessions SET updated_at = ?, title = CASE WHEN title = '新對話' THEN ? ELSE title END WHERE id = ?`
      )
        .bind(now, title, sessionId)
        .run()
    } else {
      await c.env.DB.prepare(`UPDATE chat_sessions SET updated_at = ? WHERE id = ?`)
        .bind(now, sessionId)
        .run()
    }

    return c.json({ success: true, data: { id } })
  }
)

// =============================================
// POST /index - 管理員索引（需 Admin 權限）
// =============================================

aiRoutes.post(
  '/index',
  describeRoute({
    tags: ['AI'],
    summary: '觸發資料索引',
    description: '管理員觸發路線/岩場資料重建索引',
    responses: {
      200: { description: '索引成功' },
      403: { description: '需要有效的管理員權限' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  adminMiddleware,
  validator('json', indexSchema),
  async (c) => {
    const { type, offset, limit } = c.req.valid('json')

    try {
      const indexingService = new IndexingService(c.env)
      const result = await indexingService.reindexAll(type, offset, limit, c.executionCtx)
      return c.json({
        success: true,
        message: `索引完成：成功 ${result.indexed} 筆，失敗 ${result.failed} 筆`,
        data: result,
      })
    } catch (error) {
      console.error('AI index error:', error)
      return c.json(
        { success: false, error: 'IndexError', message: '索引操作失敗，請稍後再試。' },
        500
      )
    }
  }
)

// =============================================
// POST /recommendations - 手動觸發 AI 路線推薦
// =============================================

aiRoutes.post(
  '/recommendations',
  describeRoute({
    tags: ['AI'],
    summary: '手動觸發 AI 路線推薦',
    description: '依用戶近期完攀紀錄生成個人化路線推薦，消耗一次 AI 配額',
    responses: {
      201: { description: '推薦生成成功' },
      401: { description: '未登入' },
      403: { description: '畫面帳號不符、帳號或權限已失效' },
      429: { description: '今日配額已用盡' },
      500: { description: 'AI 服務錯誤' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  checkScreenOwner,
  async (c) => {
    const userId = c.get('userId') as string
    const isAdmin = c.get('user')?.role === 'admin'
    const db = c.env.DB

    if (!isAdmin) {
      const today = new Date().toISOString().slice(0, 10)
      await initUserRank(userId, db)

      let rank = await getUserRank(userId, db)
      if (rank && rank.last_reset_date !== today) {
        await resetDailyUsage(db)
        rank = await getUserRank(userId, db)
      }

      const result = await db
        .prepare(
          "UPDATE user_ranks SET daily_ai_used = daily_ai_used + 1, updated_at = datetime('now') WHERE user_id = ? AND daily_ai_used < daily_ai_limit"
        )
        .bind(userId)
        .run()

      if (result.meta.changes === 0) {
        const resets_at = new Date()
        resets_at.setUTCHours(16, 0, 0, 0)
        if (resets_at <= new Date()) resets_at.setDate(resets_at.getDate() + 1)
        const rankInfo = await getUserRank(userId, db)
        return c.json(
          {
            success: false,
            error: 'quota_exceeded',
            message: '今日 AI 使用次數已用完，明日台灣時間 00:00 重置。',
            data: {
              tier: rankInfo?.rank_id ?? 'foothill',
              tier_display: RANK_DISPLAY[rankInfo?.rank_id ?? 'foothill'],
              daily_limit: rankInfo?.daily_ai_limit ?? 2,
              daily_used: rankInfo?.daily_ai_used ?? 0,
              resets_at: resets_at.toISOString(),
            },
          },
          429
        )
      }
    }

    try {
      const recommendationService = new RecommendationService(c.env)
      const id = await recommendationService.generate(userId, 'manual', isAdmin)
      if (!id) throw new Error('Recommendation unavailable')

      // 只讀取這次請求的結果，失敗或並行時不能以同帳號其他紀錄代替。
      const recommendation = await db
        .prepare(
          `SELECT * FROM user_recommendations
           WHERE id = ? AND user_id = ? AND triggered_by = 'manual' AND status = 'success'
             AND EXISTS (SELECT 1 FROM users WHERE id=user_recommendations.user_id AND is_active=1 AND (?=0 OR role='admin'))`
        )
        .bind(id, userId, isAdmin ? 1 : 0)
        .first<{
          id: string
          triggered_by: string
          status: string
          recommendation: string
          created_at: string
        }>()

      const access = await currentTrainingAccess(db, userId, isAdmin)
      if (!recommendation || !access) {
        throw new Error('Recommendation unavailable')
      }

      return c.json(
        {
          success: true,
          data: {
            id: recommendation.id,
            triggered_by: recommendation.triggered_by,
            status: recommendation.status,
            recommendation: readRecommendation(recommendation.recommendation, access.allowCampus),
            created_at: recommendation.created_at,
          },
        },
        201
      )
    } catch {
      if (!isAdmin) {
        await db
          .prepare(
            'UPDATE user_ranks SET daily_ai_used = MAX(0, daily_ai_used - 1) WHERE user_id = ?'
          )
          .bind(userId)
          .run()
      }
      if (!(await canAccessAccount(db, userId, isAdmin))) {
        return c.json({ success: false, error: 'Forbidden', message: '帳號或權限已失效' }, 403)
      }
      console.warn('AI recommendation unavailable')
      return c.json(
        { success: false, error: 'AIError', message: '推薦生成失敗，請稍後再試。' },
        500
      )
    }
  }
)

// =============================================
// GET /recommendations - 取得推薦歷史
// =============================================

aiRoutes.get(
  '/recommendations',
  describeRoute({
    tags: ['AI'],
    summary: '取得 AI 路線推薦歷史',
    description: '取得當前用戶的 AI 路線推薦歷史，按時間降序排列，支援分頁',
    responses: {
      200: { description: '推薦歷史列表' },
      401: { description: '未登入' },
      403: { description: '畫面帳號不符、帳號或權限已失效' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  checkScreenOwner,
  async (c) => {
    const userId = c.get('userId') as string
    const db = c.env.DB

    const limitParam = Number(c.req.query('limit') ?? 10)
    const offsetParam = Number(c.req.query('offset') ?? 0)
    const limit = Number.isSafeInteger(limitParam) ? Math.min(Math.max(1, limitParam), 50) : 10
    const offset = Number.isSafeInteger(offsetParam) ? Math.max(0, offsetParam) : 0

    const [rows, totalRow] = await Promise.all([
      db
        .prepare(
          `SELECT id, triggered_by, status, recommendation, created_at
         FROM user_recommendations
         WHERE user_id = ? AND status = 'success'
         ORDER BY created_at DESC
         LIMIT ? OFFSET ?`
        )
        .bind(userId, limit, offset)
        .all<{
          id: string
          triggered_by: string
          status: string
          recommendation: string
          created_at: string
        }>(),
      db
        .prepare(
          `SELECT COUNT(*) as count FROM user_recommendations WHERE user_id = ? AND status = 'success'`
        )
        .bind(userId)
        .first<{ count: number }>(),
    ])

    const access = await currentTrainingAccess(db, userId, c.get('user')?.role === 'admin')
    if (!access)
      return c.json({ success: false, error: 'Forbidden', message: '帳號或權限已失效' }, 403)
    return c.json({
      success: true,
      data: (rows.results ?? []).map((r) => ({
        id: r.id,
        triggered_by: r.triggered_by,
        status: r.status,
        recommendation: readRecommendation(r.recommendation, access.allowCampus),
        created_at: r.created_at,
      })),
      total: totalRow?.count ?? 0,
    })
  }
)

// =============================================
// GET /health - 健康檢查
// =============================================

aiRoutes.get(
  '/health',
  describeRoute({
    tags: ['AI'],
    summary: 'AI 服務健康檢查',
    description: '驗證 Workers AI 與 Vectorize 服務可用性',
    responses: {
      200: { description: '服務健康' },
      500: { description: '服務異常' },
    },
  }),
  async (c) => {
    try {
      const embeddingService = new EmbeddingService(c.env)
      await embeddingService.embed('健康檢查')
      return c.json({ success: true, status: 'healthy', ai: true })
    } catch (error) {
      console.error('AI health check failed:', error)
      return c.json(
        {
          success: false,
          status: 'unhealthy',
          ai: false,
          error: error instanceof Error ? error.message : String(error),
        },
        500
      )
    }
  }
)

// =============================================
// Task 6.1: GET /memory - 取得用戶記憶清單
// =============================================

aiRoutes.get(
  '/memory',
  describeRoute({
    tags: ['AI'],
    summary: '取得用戶 AI 記憶',
    description: '取得目前已儲存的 AI 記憶清單，依更新時間倒序排列',
    responses: {
      200: { description: '成功' },
      401: { description: '未登入' },
      403: { description: '畫面帳號不符、帳號或權限已失效' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  checkScreenOwner,
  async (c) => {
    const userId = c.get('userId') as string
    c.header('Cache-Control', 'private, no-store')
    const memories = await getUserMemories(userId, c.env.DB)
    return c.json({ success: true, data: memories })
  }
)

const memoryRevision = z.number().int().positive()
const memoryOwner = z.string().min(1)
const memoryParams = z.object({ id: z.string().min(1) })
const correction = z
  .object({
    content: z.string().trim().min(1).max(100),
    revision: memoryRevision,
    expected_user_id: memoryOwner,
  })
  .strict()
const conflict = { success: false, error: 'Conflict', message: '帳號或記憶已變更，請重新整理' }
const invalid = { success: false, error: 'InvalidMemory', message: '請確認記憶內容和版本' }

const memoryVersionQuery = z
  .object({ revision: z.coerce.number().int().positive(), expected_user_id: memoryOwner })
  .strict()
aiRoutes.get(
  '/memory/:id/source',
  describeRoute({
    tags: ['AI'],
    summary: '查證自己的 AI 記憶來源',
    responses: {
      200: { description: '原始訊息' },
      400: { description: '參數錯誤' },
      401: { description: '未登入' },
      403: { description: '帳號或權限已失效' },
      404: { description: '來源不存在' },
      409: { description: '版本或帳號已變更' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  validator('param', memoryParams),
  validator('query', memoryVersionQuery, (result, c) => {
    if (!result.success) return c.json(invalid, 400)
  }),
  async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const userId = c.get('userId') as string
    const query = c.req.valid('query')
    if (query.expected_user_id !== userId) return c.json(conflict, 409)
    const row = await getMemorySource(userId, c.req.valid('param').id, query.revision, c.env.DB)
    if (row === 'stale') return c.json(conflict, 409)
    if (!row) return c.json({ success: false, error: 'NotFound', message: '來源不存在' }, 404)
    return c.json({ success: true, data: row })
  }
)

aiRoutes.put(
  '/memory/:id',
  describeRoute({
    tags: ['AI'],
    summary: '修正自己的 AI 記憶',
    responses: {
      200: { description: '修正成功' },
      400: { description: '內容無效' },
      401: { description: '未登入' },
      403: { description: '帳號或權限已失效' },
      404: { description: '記憶不存在' },
      409: { description: '版本或帳號已變更' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  validator('param', memoryParams),
  validator('json', correction, (result, c) => {
    if (!result.success) return c.json(invalid, 400)
  }),
  async (c) => {
    const userId = c.get('userId') as string
    const body = c.req.valid('json')
    if (body.expected_user_id !== userId) return c.json(conflict, 409)
    const row = await correctMemory(
      userId,
      c.req.valid('param').id,
      body.revision,
      body.content,
      c.env.DB
    )
    if (row === 'stale') return c.json(conflict, 409)
    if (row === 'missing')
      return c.json({ success: false, error: 'NotFound', message: '記憶不存在' }, 404)
    if (row === 'invalid') return c.json(invalid, 400)
    c.header('Cache-Control', 'private, no-store')
    return c.json({ success: true, data: row })
  }
)

// =============================================
// Task 6.2: DELETE /memory/:id - 刪除記憶
// =============================================

aiRoutes.delete(
  '/memory/:id',
  describeRoute({
    tags: ['AI'],
    summary: '刪除 AI 記憶',
    description: '刪除指定的 AI 記憶，只能刪除屬於自己的記憶',
    responses: {
      409: { description: '版本或帳號已變更' },
      204: { description: '刪除成功' },
      401: { description: '未登入' },
      403: { description: '帳號或權限已失效' },
      404: { description: '記憶不存在或不屬於該用戶' },
    },
  }),
  authMiddleware,
  requireActiveAccount,
  validator('param', memoryParams),
  validator('query', z.union([memoryVersionQuery, z.object({}).strict()]), (result, c) => {
    if (!result.success) return c.json(invalid, 400)
  }),
  async (c) => {
    const userId = c.get('userId') as string
    const query = c.req.valid('query')
    const versioned = 'revision' in query
    if (versioned && query.expected_user_id !== userId) return c.json(conflict, 409)
    const deleted = await deleteMemory(
      userId,
      c.req.valid('param').id,
      c.env.DB,
      versioned ? query.revision : undefined
    )
    if (!deleted && versioned) return c.json(conflict, 409)
    if (!deleted) {
      return c.json({ success: false, error: 'NotFound', message: '記憶不存在或無權刪除' }, 404)
    }
    return new Response(null, { status: 204 })
  }
)
