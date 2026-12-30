'use client'

import { generateAIRequestId } from '@nobodyclimb/utils'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { refreshPendingGoals } from '@/hooks/api/usePendingGoals'
import type {
  AIAskRequest,
  AIRequestError,
  AISource,
  AiLocale,
  AiQuota,
  ChatSession,
} from '@/lib/api/ai'
import {
  askAI,
  askAIStream,
  createChatSession,
  deleteChatSession,
  getChatMessages,
  getChatSessionsPage,
  getMyQuota,
  toAIRequestError,
} from '@/lib/api/ai'
import { clearExpansionForOwner } from '@/lib/chat/expand'
import type { ChatMessageData } from '@/lib/chat/messages'
import {
  applyQuotaExceeded,
  applyQuotaRemaining,
  buildChatHistory,
  getQuotaExceededUsage,
  getRegenerateTarget,
  mapStoredMessages,
} from '@/lib/chat/messages'
import { ownsChat, useChatOwner } from '@/lib/chat/owner'
import { onSessionDeleted, publishSessionDeleted } from '@/lib/chat/session-deletion'
import { normalizeSuggestions } from '@/lib/chat/suggestions'
import { DRAIN_INTERVAL_MS, getDrainBatchSize } from '@/lib/chat/token-queue'
import { upsertGoalDraft, upsertToolProgress } from '@/lib/chat/tool-progress'

const ENABLE_STREAMING = process.env.NEXT_PUBLIC_ENABLE_AI_STREAMING === 'true'

const SESSIONS_PAGE_SIZE = 20

// 同一頁的浮動視窗和完整對話共用拒絕通知，不傳遞訊息或票證。
const accessListeners = new Set<(owner: string) => void>()

interface UseChatSessionOptions {
  /** 介面語言，後端據此決定回答語言 */
  locale: AiLocale
  /** false 時不做初始載入（widget 關閉時）；預設 true */
  enabled?: boolean
  /** 指定要接續的 session（全頁的 ?session=<id>）；沒給就載入最近一個 */
  initialSessionId?: string | null
  /** 使用者已明確開啟新對話，不自動載入最近的 session */
  startFresh?: boolean
  /** 清掉畫面管理的未送出輸入及交接資料。 */
  onAccessDenied?: () => void
  restoreInitialMessages?: (messages: ChatMessageData[]) => ChatMessageData[]
}

interface AnswerResult {
  drafts?: ChatMessageData['drafts']
  safety?: ChatMessageData['safety']
  answer?: string
  sources: AISource[]
  queryId: string
  suggestedQuestions: string[]
}

// 佔位的 assistant 訊息：串流 / 非串流都先放一則，由訊息元件顯示思考中與工具過程
function createPlaceholder(): ChatMessageData {
  return {
    id: crypto.randomUUID(),
    role: 'assistant',
    content: '',
    isStreaming: true,
    toolProgress: [],
  }
}

// 浮動 widget 與全頁 /chat 共用的對話狀態：送訊息（串流 / 非串流）、停止、重新生成、
// session 載入 / 切換 / 新增 / 刪除、配額與錯誤處理。
// 訊息持久化由後端負責（/ai/ask 帶 session_id），這裡不呼叫 saveMessage。
// 錯誤只記錯誤碼（message.error），顯示文字由 UI 翻譯，hook 本身不依賴 i18n。
export function useChatSession({
  locale,
  enabled = true,
  initialSessionId = null,
  startFresh = false,
  onAccessDenied,
  restoreInitialMessages,
}: UseChatSessionOptions) {
  const queryClient = useQueryClient()
  const userId = useChatOwner()
  const isAuthenticated = userId != null

  const [messages, setMessages] = useState<ChatMessageData[]>([])
  // 追問與回答同生共滅；歷史切換、重整、重新生成均依最後一則訊息決定。
  const last = messages.at(-1)
  const suggestedQuestions =
    last?.role === 'assistant' &&
    !last.isStreaming &&
    !last.status &&
    !last.error &&
    last.content.trim()
      ? normalizeSuggestions(last.suggestedQuestions ?? [])
      : []
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [hasMoreSessions, setHasMoreSessions] = useState(false)
  const [isLoadingSessions, setIsLoadingSessions] = useState(false)
  const [quota, setQuota] = useState<AiQuota | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  const [showLoginPrompt, setShowLoginPrompt] = useState(false)

  // ref 讓穩定的 callback（deps 不含 state）永遠讀到最新值，避免 stale closure；
  // callback 穩定才能讓 memo 過的訊息元件在串流時不跟著重繪
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  const quotaRef = useRef(quota)
  quotaRef.current = quota
  const localeRef = useRef(locale)
  localeRef.current = locale
  const isAuthenticatedRef = useRef(isAuthenticated)
  isAuthenticatedRef.current = isAuthenticated
  const deletingRef = useRef<string | null>(null)
  const [clearing, setClearing] = useState(false)
  const [clearFailed, setClearFailed] = useState(false)
  const sessionIdRef = useRef<string | null>(null)
  // ref 確保多次快速點擊時 guard 是同步的
  const busyRef = useRef(false)
  // 每次送出 / 停止 / 切換對話都換一個 run id，過期的非同步 callback 一律丟棄
  const runIdRef = useRef(0)
  // session 載入（初始 / 切換）的序號，後發先至時丟棄舊結果
  const loadSeqRef = useRef(0)
  const sessionsPageRef = useRef(0)
  // 換帳號或被拒絕時替換集合，讓尚未完成的清單和配額查詢一併失效。
  const deletedIds = useRef(new Set<string>())
  const abortControllerRef = useRef<AbortController | null>(null)
  const tokenQueueRef = useRef<string[]>([])
  const drainTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 交付正文前停止，後端不寫入這一輪，畫面也還原到送出或重新生成之前。
  const activeRunRef = useRef<{ messageId: string; previous: ChatMessageData[] } | null>(null)
  // 使用者按過「新對話 / 清除」後，重開 widget 不可再自動載回最近的 session（否則空白對話會被換掉）
  const userResetRef = useRef(false)

  const updateSessionId = useCallback((id: string | null) => {
    setClearFailed(false)
    sessionIdRef.current = id
    setSessionId(id)
  }, [])

  const setBusy = useCallback((busy: boolean) => {
    busyRef.current = busy
    setIsBusy(busy)
  }, [])

  const patchMessage = useCallback(
    (id: string, patch: (_message: ChatMessageData) => ChatMessageData) => {
      // 只換被更新的那一則，其餘維持同一個物件參考（memo 才有效）
      setMessages((prev) => prev.map((m) => (m.id === id ? patch(m) : m)))
    },
    []
  )

  // 把佇列剩餘的 token 一次補進訊息並停掉 drain timer
  const flushTokenQueue = useCallback(
    (messageId: string | null) => {
      if (drainTimerRef.current) {
        clearTimeout(drainTimerRef.current)
        drainTimerRef.current = null
      }
      const rest = tokenQueueRef.current.join('')
      tokenQueueRef.current = []
      if (rest && messageId) patchMessage(messageId, (m) => ({ ...m, content: m.content + rest }))
    },
    [patchMessage]
  )

  // 中止進行中的請求。markStopped：把該則訊息標成使用者中斷（切換 / 清除對話時訊息會整批換掉，不需要）
  const cancelRun = useCallback(
    (markStopped: boolean) => {
      runIdRef.current++
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
      const active = activeRunRef.current
      activeRunRef.current = null
      // 先補進已收到的文字，再用更新後的訊息判斷是否有交付內容。
      flushTokenQueue(markStopped && active ? active.messageId : null)
      if (markStopped && active) {
        setMessages((current) => {
          const answer = current.at(-1)
          if (!answer || answer.id !== active.messageId) return current
          if (!answer.content.trim() && !answer.drafts?.length) return active.previous
          return [
            ...current.slice(0, -1),
            {
              ...answer,
              isStreaming: false,
              status: 'stopped',
              toolProgress: answer.toolProgress?.filter((step) => step.status === 'done'),
            },
          ]
        })
      }
      setBusy(false)
    },
    [flushTokenQueue, setBusy]
  )

  const stop = useCallback(() => {
    if (!busyRef.current) return
    cancelRun(true)
  }, [cancelRun])

  const resetConversation = useCallback(() => {
    userResetRef.current = true
    cancelRun(false)
    loadSeqRef.current++
    messagesRef.current = []
    setMessages([])
    setShowLoginPrompt(false)
    updateSessionId(null)
  }, [cancelRun, updateSessionId])

  const clearAccount = useCallback(() => {
    resetConversation()
    quotaRef.current = null
    deletedIds.current = new Set()
    deletingRef.current = null
    sessionsPageRef.current = 0
    setClearing(false)
    setHasMoreSessions(false)
    setIsLoadingSessions(false)
    setSessions([])
    setQuota(null)
  }, [resetConversation])

  useEffect(() => {
    if (!userId) return
    const clear = (owner: string) => {
      if (owner !== userId) return
      clearAccount()
      onAccessDenied?.()
    }
    accessListeners.add(clear)
    return () => {
      accessListeners.delete(clear)
    }
  }, [userId, clearAccount, onAccessDenied])

  const revokeChat = useCallback(() => {
    if (!userId || !ownsChat(userId)) return false
    clearExpansionForOwner(userId)
    for (const clear of accessListeners) clear(userId)
    return true
  }, [userId])

  const handleDenied = useCallback(
    (error: unknown) => {
      const failure = error as { response?: { status?: number }; status?: number } | null
      const status = failure?.response?.status ?? failure?.status
      return (status === 401 || status === 403) && revokeChat()
    },
    [revokeChat]
  )

  const loadQuota = useCallback(async () => {
    if (!userId || !ownsChat(userId)) return
    const removed = deletedIds.current
    try {
      const next = await getMyQuota(userId)
      if (ownsChat(userId) && removed === deletedIds.current) setQuota(next)
    } catch (error) {
      if (removed === deletedIds.current) handleDenied(error)
    }
  }, [userId, handleDenied])

  // 錯誤統一處理：串流 / 非串流、送出 / 重新生成共用這一份
  const handleRequestError = useCallback(
    (messageId: string, error: AIRequestError, newQuestion?: string) => {
      if (handleDenied(error)) return
      let messageError: ChatMessageData['error'] = { code: error.code }
      if (error.code === 'quota_exceeded') {
        messageError = { code: error.code, ...getQuotaExceededUsage(quotaRef.current, error.data) }
        setQuota((prev) => applyQuotaExceeded(prev, error.data))
      } else if (error.status === 429) {
        // rate_limited / token_quota_exceeded：回應沒有完整配額，向後端重取
        void loadQuota()
      } else if (error.code === 'session_not_found') {
        // 同步清掉已刪對話、舊票證和未完成的回覆。只保留本次新輸入的問題，
        // 重新生成的提問屬於已刪歷史，不可帶進下一段對話。
        const sid = sessionIdRef.current
        if (sid && userId) publishSessionDeleted(userId, sid)
        else resetConversation()
        const next: ChatMessageData[] = []
        if (newQuestion) next.push({ id: crypto.randomUUID(), role: 'user', content: newQuestion })
        next.push({
          id: messageId,
          role: 'assistant',
          content: '',
          isStreaming: false,
          status: 'error',
          error: messageError,
        })
        messagesRef.current = next
        setMessages(next)
        return
      }
      patchMessage(messageId, (m) => ({
        ...m,
        isStreaming: false,
        status: 'error',
        error: messageError,
        toolProgress: m.toolProgress?.filter((step) => step.status === 'done'),
      }))
    },
    [handleDenied, loadQuota, patchMessage, resetConversation, userId]
  )

  // 送出與重新生成共用的請求流程；呼叫前 busy 已鎖定、訊息列表已含佔位的 assistant 訊息
  const runQuery = useCallback(
    async (
      query: string,
      history: ChatMessageData[],
      assistantId: string,
      regenerate: boolean,
      // 每次使用者送出（或重新生成）產生一次；串流與一次性請求共用，同一次送出重試時沿用
      clientRequestId: string
    ): Promise<void> => {
      if (!userId) return
      const runId = ++runIdRef.current
      const isStale = () => runIdRef.current !== runId || !ownsChat(userId)
      const abortController = new AbortController()
      abortControllerRef.current = abortController
      activeRunRef.current = { messageId: assistantId, previous: messagesRef.current }

      // regenerate 旗標只在這一輪之前就有 session 時才帶：剛建立的空 session 沒有可取代的回答
      const replaceLastAnswer = regenerate && !!sessionIdRef.current

      // 還沒有 session 就先建立，讓後端能持久化這一輪；建立失敗仍可對話，只是不會保存
      if (!sessionIdRef.current) {
        try {
          const created = await createChatSession(userId)
          if (isStale()) return
          updateSessionId(created.id)
        } catch (error) {
          if (isStale() || handleDenied(error)) return
        }
      }

      const sid = sessionIdRef.current
      const chatHistory = buildChatHistory(history)
      const request: AIAskRequest = {
        query,
        include_sources: true,
        chat_history: chatHistory.length > 0 ? chatHistory : undefined,
        locale: localeRef.current,
        client_request_id: clientRequestId,
        expected_user_id: userId,
        ...(sid ? { session_id: sid } : {}),
        ...(regenerate ? { no_cache: true } : {}),
        ...(replaceLastAnswer ? { regenerate: true } : {}),
      }

      const fail = (error: AIRequestError) =>
        handleRequestError(assistantId, error, regenerate ? undefined : query)

      const finish = () => {
        abortControllerRef.current = null
        // 安全卡等終止事件之後，不再接受任何遲到的進度或草稿。
        runIdRef.current++
        activeRunRef.current = null
        setBusy(false)
      }

      const finalize = (result: AnswerResult) => {
        if (result.safety !== undefined) {
          // 不保留先前串流的文字、來源、工具結果、草稿與票證。
          flushTokenQueue(null)
          patchMessage(assistantId, () => ({
            id: assistantId,
            role: 'assistant',
            content: '',
            safety: result.safety,
            isStreaming: false,
          }))
          finish()
          return
        }
        if (userId && result.drafts?.length) void refreshPendingGoals(queryClient, userId)
        patchMessage(assistantId, (m) => ({
          ...m,
          isStreaming: false,
          // 用後端後處理版本（guard、已注入路線 / 影片連結、剝離 SUGGESTIONS）替換串流累積文字；
          // agent loop 內產生的答案可能不經過 token 事件，只在這裡送達
          ...(result.answer ? { content: result.answer } : {}),
          ...(result.drafts ? { drafts: result.drafts } : {}),
          sources: result.sources,
          queryId: result.queryId,
          suggestedQuestions: result.suggestedQuestions,
        }))
        finish()
      }

      if (!ENABLE_STREAMING) {
        try {
          const data = await askAI(request, abortController.signal)
          if (isStale()) return
          if (data.quota) setQuota(data.quota)
          finalize({
            answer: data.answer,
            drafts: data.drafts,
            safety: data.safety,
            sources: data.sources,
            queryId: data.query_id,
            suggestedQuestions: data.suggested_questions ?? [],
          })
        } catch (error) {
          if (isStale()) return
          fail(toAIRequestError(error))
          finish()
        }
        return
      }

      // 串流模式：用 token queue + setTimeout drain 解耦網路到達與畫面更新
      tokenQueueRef.current = []
      const drainQueue = () => {
        drainTimerRef.current = null
        if (isStale()) return
        const batch = tokenQueueRef.current.splice(
          0,
          getDrainBatchSize(tokenQueueRef.current.length)
        )
        if (batch.length === 0) return
        const text = batch.join('')
        patchMessage(assistantId, (m) => ({ ...m, content: m.content + text }))
        if (tokenQueueRef.current.length > 0) {
          drainTimerRef.current = setTimeout(drainQueue, DRAIN_INTERVAL_MS)
        }
      }

      await askAIStream(
        request,
        (token) => {
          if (isStale()) return
          tokenQueueRef.current.push(token)
          if (!drainTimerRef.current) drainTimerRef.current = setTimeout(drainQueue, 0)
        },
        (doneEvent) => {
          if (isStale()) return
          // done 帶完整答案時佇列剩餘的字不必再吐；沒帶（舊後端）就把剩餘的字補進訊息
          flushTokenQueue(doneEvent.answer ? null : assistantId)
          setQuota((prev) => applyQuotaRemaining(prev, doneEvent.quota_remaining))
          finalize({
            answer: doneEvent.answer,
            safety: doneEvent.safety,
            sources: doneEvent.sources,
            queryId: doneEvent.query_id,
            suggestedQuestions: doneEvent.suggested_questions ?? [],
          })
        },
        (error) => {
          if (isStale()) return
          // 已收到的字保留在訊息裡，錯誤提示由 UI 依 status 顯示
          flushTokenQueue(assistantId)
          fail(error)
          finish()
        },
        abortController.signal,
        (progressEvent) => {
          if (isStale()) return
          // 以 invocation id 併入該則訊息的工具過程，供 ToolActivity 顯示
          patchMessage(assistantId, (m) => ({
            ...m,
            toolProgress: upsertToolProgress(m.toolProgress, progressEvent),
          }))
        },
        () => {
          if (isStale()) return
          // 已推送的文字作廢（例如呼叫工具前的前導句）：丟掉佇列並清空內容，工具過程與串流狀態不動
          flushTokenQueue(null)
          patchMessage(assistantId, (m) => ({ ...m, content: '' }))
        },
        // 目標變更草稿卡（同一回答可能有多張）；票證只在記憶體傳遞，不 log、不進聊天歷史
        (draft) => {
          if (!userId || isStale()) return
          patchMessage(assistantId, (m) => ({ ...m, drafts: upsertGoalDraft(m.drafts, draft) }))
          void refreshPendingGoals(queryClient, userId)
        }
      )
    },
    [
      flushTokenQueue,
      handleDenied,
      handleRequestError,
      patchMessage,
      queryClient,
      setBusy,
      updateSessionId,
      userId,
    ]
  )

  const send = useCallback(
    (query: string) => {
      const trimmed = query.trim()
      if (!trimmed || busyRef.current || deletingRef.current) return

      // 未登入：顯示引導卡片，不送出
      if (!isAuthenticatedRef.current) {
        setShowLoginPrompt(true)
        return
      }

      if (!ownsChat(userId)) return
      setBusy(true)
      // 使用者已開始對話，進行中的 session 載入結果不可再覆蓋訊息
      loadSeqRef.current++
      const history = messagesRef.current
      const userMessage: ChatMessageData = {
        id: crypto.randomUUID(),
        role: 'user',
        content: trimmed,
      }
      const placeholder = createPlaceholder()
      setMessages((prev) => [...prev, userMessage, placeholder])
      void runQuery(trimmed, history, placeholder.id, false, generateAIRequestId())
    },
    [runQuery, setBusy, userId]
  )

  // 重新生成最後一則 AI 回應：與一般送出走同一條路徑（串流時會顯示工具過程）
  const regenerate = useCallback(() => {
    if (!ownsChat(userId) || busyRef.current || deletingRef.current) return
    const target = getRegenerateTarget(messagesRef.current)
    if (!target) return

    setBusy(true)
    loadSeqRef.current++
    const placeholder = createPlaceholder()
    setMessages([...target.kept, placeholder])
    void runQuery(target.query, target.before, placeholder.id, true, generateAIRequestId())
  }, [runQuery, setBusy, userId])

  // 開新對話（保留舊對話在歷史）；session 等第一次送出時才建立，避免留下空對話
  const newChat = useCallback(() => {
    resetConversation()
  }, [resetConversation])

  // 只在已掛載的帳號內記住已刪除的 id，避免較早取得的清單或訊息覆蓋刪除。
  useEffect(() => {
    deletedIds.current = new Set()
    if (!userId) return
    return onSessionDeleted(userId, (sid) => {
      deletedIds.current.add(sid)
      setSessions((prev) => prev.filter((s) => s.id !== sid))
      if (sessionIdRef.current === sid) resetConversation()
    })
  }, [userId, resetConversation])

  // 清除對話：等待伺服器確認後才清空，晚到的回應不得清掉另一個對話。
  const clearChat = useCallback(async () => {
    if (!userId || !ownsChat(userId) || busyRef.current || deletingRef.current) return
    const sid = sessionIdRef.current
    if (!sid) return resetConversation()
    const removed = deletedIds.current
    deletingRef.current = sid
    setClearing(true)
    setClearFailed(false)
    try {
      await deleteChatSession(sid, userId)
      publishSessionDeleted(userId, sid)
    } catch (error) {
      if (removed === deletedIds.current && !handleDenied(error) && sessionIdRef.current === sid)
        setClearFailed(true)
    } finally {
      if (removed === deletedIds.current) {
        deletingRef.current = null
        setClearing(false)
      }
    }
  }, [userId, resetConversation, handleDenied])

  const loadSessionsPage = useCallback(
    async (page: number) => {
      if (!userId || !ownsChat(userId)) return
      const removed = deletedIds.current
      setIsLoadingSessions(true)
      try {
        const result = await getChatSessionsPage(userId, page, SESSIONS_PAGE_SIZE)
        if (!ownsChat(userId) || removed !== deletedIds.current) return
        const visible = result.sessions.filter((s) => !removed.has(s.id))
        sessionsPageRef.current = page
        setSessions((prev) => {
          if (page === 1) return visible
          const seen = new Set(prev.map((s) => s.id))
          return [...prev, ...visible.filter((s) => !seen.has(s.id))]
        })
        setHasMoreSessions(page < result.pagination.total_pages)
      } catch (error) {
        if (removed === deletedIds.current) handleDenied(error)
      } finally {
        if (removed === deletedIds.current) setIsLoadingSessions(false)
      }
    },
    [userId, handleDenied]
  )

  // 歷史面板：重新載入第一頁 / 載入下一頁
  const loadSessions = useCallback(() => loadSessionsPage(1), [loadSessionsPage])
  const loadMoreSessions = useCallback(
    () => loadSessionsPage(sessionsPageRef.current + 1),
    [loadSessionsPage]
  )

  // 切換 session；回傳是否成功，讓 UI 決定要不要關閉歷史面板
  const switchSession = useCallback(
    async (targetId: string): Promise<boolean> => {
      if (!userId || !ownsChat(userId)) return false
      const seq = ++loadSeqRef.current
      try {
        const stored = await getChatMessages(targetId, userId)
        if (!ownsChat(userId) || loadSeqRef.current !== seq || deletedIds.current.has(targetId))
          return false
        cancelRun(false)
        updateSessionId(targetId)
        setMessages(mapStoredMessages(stored))
        return true
      } catch (error) {
        if (loadSeqRef.current === seq) handleDenied(error)
        return false
      }
    },
    [cancelRun, updateSessionId, userId, handleDenied]
  )

  // 登出或直接切換帳號都要清掉前一個帳號的訊息與票證。
  const previousUser = useRef(userId)
  const messagesOwner = previousUser.current
  useEffect(() => {
    const previous = previousUser.current
    previousUser.current = userId
    if (previous == null || previous === userId) return
    clearAccount()
    userResetRef.current = false
  }, [userId, clearAccount])

  // 初始載入：指定的 session，否則最近一個 session；同時取得配額
  useEffect(() => {
    if (!enabled || !isAuthenticated || !ownsChat(userId)) return

    void loadQuota()

    if (sessionIdRef.current || messagesRef.current.length > 0 || userResetRef.current) return
    const seq = ++loadSeqRef.current
    const load = async () => {
      let targetId = initialSessionId
      if (!targetId) {
        if (startFresh) return
        const latest = await getChatSessionsPage(userId, 1, 1)
        targetId = latest.sessions[0]?.id ?? null
      }
      if (
        !ownsChat(userId) ||
        !targetId ||
        loadSeqRef.current !== seq ||
        deletedIds.current.has(targetId)
      )
        return
      const stored = await getChatMessages(targetId, userId)
      // 若使用者已搶先送出訊息或切到別的對話，不覆蓋既有 state
      if (!ownsChat(userId) || loadSeqRef.current !== seq || deletedIds.current.has(targetId))
        return
      updateSessionId(targetId)
      const history = mapStoredMessages(stored)
      setMessages(restoreInitialMessages?.(history) ?? history)
    }
    load().catch((error) => {
      if (loadSeqRef.current === seq) handleDenied(error)
    })
  }, [
    enabled,
    handleDenied,
    loadQuota,
    userId,
    isAuthenticated,
    initialSessionId,
    startFresh,
    updateSessionId,
    restoreInitialMessages,
  ])

  // 卸載：只停掉畫面更新，不中止請求，讓後端把這一輪跑完並寫入 session
  useEffect(() => {
    return () => {
      runIdRef.current++
      loadSeqRef.current++
      deletedIds.current = new Set()
      if (drainTimerRef.current) clearTimeout(drainTimerRef.current)
    }
  }, [])

  const dismissLoginPrompt = useCallback(() => setShowLoginPrompt(false), [])

  // 重新生成按鈕只能出現在 getRegenerateTarget 會接受的那一則上（整個列表最後一則、且是完成的 assistant 回答）
  const canRegenerate = !isBusy && getRegenerateTarget(messages) !== null

  const current = messagesOwner === userId
  return {
    messages: current ? messages : [],
    suggestedQuestions: current ? suggestedQuestions : [],
    sessionId: current ? sessionId : null,
    canRegenerate: current && canRegenerate,
    sessions: current ? sessions : [],
    hasMoreSessions: current && hasMoreSessions,
    isLoadingSessions: current && isLoadingSessions,
    quota: current ? quota : null,
    isAuthenticated,
    /** 有請求進行中（串流或非串流） */
    isBusy,
    showLoginPrompt,
    dismissLoginPrompt,
    revokeChat,
    send,
    stop,
    regenerate,
    newChat,
    clearChat,
    clearFailed,
    clearing,
    loadSessions,
    loadMoreSessions,
    switchSession,
  }
}
