import { BORDER_RADIUS, SEMANTIC_COLORS, SPACING, WB_COLORS } from '@nobodyclimb/constants'
import type { GoalDraftCard as GoalDraftCardData } from '@nobodyclimb/schemas'
import type { AiQuota, ApiResponse, SafetyNotice } from '@nobodyclimb/types'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import {
  Bot,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  History,
  Loader2,
  MessageCircle,
  RefreshCw,
  Send,
  Square,
  SquarePen,
  Trash2,
  User,
  X,
} from 'lucide-react-native'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import {
  KeyboardAvoidingView,
  Linking,
  Modal,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Button, IconButton, Text } from '@/components/ui'
import type { AIAskRequest } from '@/lib/ai/ask'
import { AIChatError, getAIErrorMessage } from '@/lib/ai/errors'
import type { ToolProgressItem } from '@/lib/ai/toolProgress'
import { apiClient } from '@/lib/api'
import { useAIAskStream } from '@/lib/hooks/useAIAskStream'
import { draftOwner, goalAccessDenied, refreshGoalLists } from '@/lib/hooks/usePendingGoalDrafts'
import { useAuthStore } from '@/store/authStore'
import { GoalDraftCard, type GoalDraftState } from './GoalDraftCard'
import { SafetyCard } from './SafetyCard'
import { ToolProgressList } from './ToolProgressList'

interface AISource {
  id: string
  type: 'route' | 'crag' | 'video'
  title: string
  excerpt: string
  url?: string
  score: number
}

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  sources?: AISource[]
  queryId?: string
  suggestedQuestions?: string[]
  /** 串流中的工具執行進度 */
  tools?: ToolProgressItem[]
  safety?: SafetyNotice
  /** 本輪 SSE 產生的目標變更草稿；僅存記憶體，不寫入聊天歷史 */
  drafts?: GoalDraftCardData[]
  draftStates?: Record<string, GoalDraftState>
  /** streaming：生成中；stopped：使用者停止；interrupted：連線中斷（後兩者保留已產生的部分內容） */
  status?: 'streaming' | 'stopped' | 'interrupted'
  /** interrupted 時顯示的中斷原因 */
  notice?: string
  /** 前端產生的錯誤提示，後端沒有對應訊息，不可重新生成 */
  isError?: boolean
}

interface ChatSession {
  id: string
  title: string
  created_at: number
  updated_at: number
}

interface SavedChatMessage {
  id: string
  session_id?: string
  role: 'user' | 'assistant'
  content: string
  suggested_questions?: string[] | string
  sources?: AISource[] | null
  /** 'stopped' = 使用者中斷生成，content 為中斷前的部分內容 */
  status?: 'stopped' | null
  query_id?: string
  created_at: number
}

const SUGGESTION_POOL = [
  '推薦 3 條龍洞 5.10 的經典路線',
  '我最高完攀 5.10d，推薦可以突破的路線',
  '關子嶺有哪些 5.9 到 5.10 的練習路線？',
  '我爬了天天天藍，下一條可以試什麼？',
  '墾丁有什麼適合第一次戶外攀岩的路線？',
]

function createMessageId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function getRandomSuggestions() {
  return [...SUGGESTION_POOL].sort(() => Math.random() - 0.5).slice(0, 3)
}

function formatRelativeTime(timestamp: number): string {
  const seconds = Math.floor(Date.now() / 1000) - timestamp
  if (seconds < 60) return '剛剛'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分鐘前`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小時前`
  return `${Math.floor(seconds / 86400)} 天前`
}

function parseSuggestedQuestions(value: SavedChatMessage['suggested_questions']) {
  if (!value) return undefined
  if (Array.isArray(value)) return value

  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : undefined
  } catch {
    return undefined
  }
}

async function getMyQuota(expected_user_id: string) {
  const response = await apiClient.get<ApiResponse<AiQuota>>('/ai/quota/me', {
    params: { expected_user_id },
  })
  return response.data.data ?? null
}

async function createChatSession(expected_user_id: string) {
  const response = await apiClient.post<ApiResponse<ChatSession>>('/ai/sessions', undefined, {
    params: { expected_user_id },
  })
  if (!response.data.data) throw new Error('無法建立 AI 對話')
  return response.data.data
}

async function getChatSessions(expected_user_id: string) {
  const response = await apiClient.get<ApiResponse<ChatSession[]>>('/ai/sessions', {
    params: { expected_user_id },
  })
  return response.data.data ?? []
}

async function getChatMessages(sessionId: string, expected_user_id: string) {
  const response = await apiClient.get<ApiResponse<SavedChatMessage[]>>(
    `/ai/sessions/${encodeURIComponent(sessionId)}/messages`,
    { params: { expected_user_id } }
  )
  return response.data.data ?? []
}

async function deleteChatSession(sessionId: string, expected_user_id: string) {
  await apiClient.delete(`/ai/sessions/${encodeURIComponent(sessionId)}`, {
    params: { expected_user_id },
  })
}

// 只送完整的對話內容：前端產生的錯誤提示、被停止或中斷的不完整回答都不送進 chat_history
// 草稿（含票證）只存記憶體，從不放進 content，也不在此送出
function toChatHistory(messages: ChatMessage[]): AIAskRequest['chat_history'] {
  const history = messages
    // 只帶有完整普通回答的問題，安全卡、連線中斷或錯誤的原文都不重送。
    .filter((message, index) => {
      if (!message.content || message.safety || message.isError || message.status) return false
      if (message.role === 'assistant') return true
      const reply = messages[index + 1]
      return reply?.role === 'assistant' && !reply.safety && !reply.isError && !reply.status
    })
    .slice(-6)
    .map((message) => ({ role: message.role, content: message.content }))
  return history.length > 0 ? history : undefined
}

// 重新生成不會新增 user 訊息，所以只開放給「user 訊息已由後端寫入」的回答；
// 前端產生的錯誤提示（429、輸入被擋等）發生在後端寫入之前，不開放
function canRegenerateMessage(message: ChatMessage) {
  return (
    message.role === 'assistant' &&
    !message.safety &&
    !message.isError &&
    message.status !== 'streaming'
  )
}

function toChatMessage(message: SavedChatMessage): ChatMessage {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    sources: Array.isArray(message.sources) ? message.sources : undefined,
    queryId: message.query_id,
    suggestedQuestions: parseSuggestedQuestions(message.suggested_questions),
    status: message.status === 'stopped' ? 'stopped' : undefined,
  }
}

type SourceLink = { path: `/crag/${string}` } | { external: string }

function sourceLink(url?: string): SourceLink | null {
  if (typeof url !== 'string') return null
  // 來源 id 有時是索引文件 ID。只從站內岩場與路線網址取得 App 路由參數。
  const match = url.match(/^\/crag\/([\w-]+)(?:\/route\/([\w-]+(?:\.\d+)?))?$/)
  if (match) {
    const [, id, routeId] = match
    return { path: routeId ? `/crag/${id}/route/${routeId}` : `/crag/${id}` }
  }
  if (!/^https?:\/\/[^/\\\s]/i.test(url)) return null
  try {
    return new URL(url).hostname ? { external: url } : null
  } catch {
    return null
  }
}

const COLLAPSED_SOURCES = 3

function SourceList({
  sources,
  onOpen,
}: {
  sources: AISource[]
  onOpen: (link: SourceLink) => void
}) {
  const [expanded, setExpanded] = useState(false)
  if (sources.length === 0) return null
  const visible = expanded ? sources : sources.slice(0, COLLAPSED_SOURCES)

  return (
    <View style={styles.sources}>
      <Text variant="small" color="textMuted">
        參考資料
      </Text>
      {visible.map((source) => {
        const link = sourceLink(source.url)
        const Icon = link && 'path' in link ? ChevronRight : ExternalLink
        return (
          <Pressable
            key={`${source.type}:${source.id}`}
            style={styles.sourceCard}
            accessibilityRole={link ? 'link' : undefined}
            disabled={!link}
            onPress={link ? () => onOpen(link) : undefined}
          >
            <View style={styles.sourceText}>
              <Text variant="small" fontWeight="600" numberOfLines={1}>
                {source.title}
              </Text>
              <Text variant="caption" color="textMuted" numberOfLines={2}>
                {source.excerpt}
              </Text>
            </View>
            {link && <Icon size={14} color={SEMANTIC_COLORS.textMuted} />}
          </Pressable>
        )
      })}
      {sources.length > COLLAPSED_SOURCES && (
        <Button
          variant="ghost"
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((current) => !current)}
        >
          {expanded ? '收合來源' : `顯示全部 ${sources.length} 筆來源`}
        </Button>
      )}
    </View>
  )
}

// memo：串流中只有最後一則訊息物件會變，其餘訊息 props 全部維持同參考、不重繪
// （patchAssistant 只替換該則物件；onRegenerate 只傳給可重新生成的最後一則）
const MessageBubble = memo(function MessageBubble({
  message,
  ownsSession,
  canRegenerate,
  isPending,
  onRegenerate,
  onDraftChange,
  onOpenSource,
}: {
  message: ChatMessage
  ownsSession: () => boolean
  canRegenerate: boolean
  isPending: boolean
  onRegenerate?: () => void
  onDraftChange: (messageId: string, id: string, state: GoalDraftState) => void
  onOpenSource: (link: SourceLink) => void
}) {
  const isUser = message.role === 'user'
  if (message.safety) return <SafetyCard notice={message.safety} />
  const tools = (message.tools ?? []).filter(
    (item) => message.status === 'streaming' || item.status === 'done'
  )
  const drafts = message.drafts ?? []

  // 串流剛開始、還沒有文字、工具進度與草稿時不畫空泡泡（由下方 loading 列表示）
  if (!isUser && !message.content && tools.length === 0 && drafts.length === 0) return null

  return (
    <View style={[styles.messageRow, isUser && styles.userMessageRow]}>
      <View style={[styles.messageIcon, isUser ? styles.userIcon : styles.assistantIcon]}>
        {isUser ? <User size={14} color="#FFFFFF" /> : <Bot size={14} color={WB_COLORS[100]} />}
      </View>
      <View style={[styles.messageBubble, isUser ? styles.userBubble : styles.assistantBubble]}>
        {!isUser && <ToolProgressList tools={tools} />}
        {!!message.content && (
          <Text style={isUser ? styles.userMessageText : styles.assistantMessageText}>
            {message.content}
          </Text>
        )}
        {!isUser && drafts.length > 0 && (
          <View style={styles.drafts}>
            {drafts.map((draft) => (
              <GoalDraftCard
                key={draft.id}
                ownsSession={ownsSession}
                draft={draft}
                state={message.draftStates?.[draft.id]}
                onStateChange={(id, next) => onDraftChange(message.id, id, next)}
              />
            ))}
          </View>
        )}
        {!isUser && message.status && message.status !== 'streaming' && (
          <Text variant="caption" color="textMuted">
            {message.status === 'stopped'
              ? '已停止生成'
              : (message.notice ?? '生成中斷，內容可能不完整')}
          </Text>
        )}
        {!isUser && <SourceList sources={message.sources ?? []} onOpen={onOpenSource} />}
        {!isUser && canRegenerate && (
          <Pressable
            style={[styles.regenerateButton, isPending && styles.disabledButton]}
            disabled={isPending}
            onPress={onRegenerate}
          >
            <RefreshCw size={13} color={SEMANTIC_COLORS.textMuted} />
            <Text variant="caption" color="textMuted">
              重新生成
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  )
})

export function ChatWidget() {
  // 換帳號時一併卸載對話與其持有的操作票證。
  const userId = useAuthStore(draftOwner)
  const [revision, setRevision] = useState(0)
  const reset = useCallback(() => setRevision((value) => value + 1), [])
  return (
    <AccountChatWidget key={JSON.stringify([userId, revision])} userId={userId} onDenied={reset} />
  )
}

function AccountChatWidget({ userId, onDenied }: { userId?: string; onDenied: () => void }) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const isAuthenticated = !!userId
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const ownsSession = useCallback(() => {
    return mounted.current && !!userId && draftOwner(useAuthStore.getState()) === userId
  }, [userId])
  // 只有仍屬於目前帳號的視窗能觸發卸載。先讓同時進行中的請求失效。
  const revokeChat = useCallback(() => {
    if (!ownsSession()) return false
    mounted.current = false
    onDenied()
    return true
  }, [ownsSession, onDenied])
  const handleDenied = useCallback(
    (error: unknown) => goalAccessDenied(error) && revokeChat(),
    [revokeChat]
  )
  const scrollRef = useRef<ScrollView>(null)
  const isNearBottomRef = useRef(true)
  const deletingRef = useRef<string | null>(null)
  // 只在本帳號掛載期間保留已刪除的 ID，防止較早送出的歷史請求恢復舊對話。
  const deletedIdsRef = useRef(new Set<string>())
  const [clearing, setClearing] = useState(false)
  const [clearFailed, setClearFailed] = useState(false)
  // 切換對話時捨棄上一輪結果。單純瀏覽或取消歷史清單不會中斷目前的問答。
  const conversationRef = useRef(0)
  const historyRequestRef = useRef(0)
  const blankSessionRef = useRef<Promise<ChatSession> | null>(null)
  const sessionIdRef = useRef<string | null>(null)
  const { isStreaming, run: runAskStream, stop: stopAskStream } = useAIAskStream()
  const [isOpen, setIsOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  // 讓 handleRegenerate 不必依賴 messages，維持穩定參考給 memo 的 MessageBubble
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  const [input, setInput] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isRegenerating, setIsRegenerating] = useState(false)
  const [quota, setQuota] = useState<AiQuota | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>(() => getRandomSuggestions())
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [showConfirmClear, setShowConfirmClear] = useState(false)
  const [showLoginPrompt, setShowLoginPrompt] = useState(false)

  // Modal 關閉或暫時切到歷史列表時，保留已確認狀態和復原能力。
  const onDraftChange = useCallback(
    (messageId: string, id: string, next: GoalDraftState) => {
      if (next.status === 'denied') {
        revokeChat()
        return
      }
      setMessages((current) =>
        current.map((message) =>
          message.id === messageId
            ? { ...message, draftStates: { ...message.draftStates, [id]: next } }
            : message
        )
      )
    },
    [revokeChat]
  )

  const rememberSessions = useCallback((history: ChatSession[]) => {
    const visible = history.filter((session) => !deletedIdsRef.current.has(session.id))
    setSessions(visible)
    return visible
  }, [])

  const markDeleted = useCallback((sessionId: string) => {
    deletedIdsRef.current.add(sessionId)
    setSessions((prev) => prev.filter((s) => s.id !== sessionId))
  }, [])

  const updateSessionId = useCallback((sessionId: string | null) => {
    setClearFailed(false)
    sessionIdRef.current = sessionId
    setCurrentSessionId(sessionId)
  }, [])

  useEffect(() => {
    if (!isOpen || !isAuthenticated || !ownsSession()) return

    let cancelled = false

    const handleError = (error: unknown) => {
      if (!cancelled) handleDenied(error)
    }
    // 任一個讀取遭拒即卸載，不等另一個請求完成。
    getMyQuota(userId)
      .then((latest) => {
        if (!cancelled && ownsSession()) setQuota(latest)
      })
      .catch(handleError)
    const request = historyRequestRef.current
    const canLoad = () => !cancelled && ownsSession() && request === historyRequestRef.current
    getChatSessions(userId)
      .then(async (history) => {
        if (!canLoad()) return
        const latest = rememberSessions(history)[0]
        if (!latest || conversationRef.current || sessionIdRef.current || messages.length) return
        const savedMessages = await getChatMessages(latest.id, userId)
        if (!canLoad() || deletedIdsRef.current.has(latest.id) || deletingRef.current === latest.id)
          return
        updateSessionId(latest.id)
        isNearBottomRef.current = true
        setMessages(savedMessages.map(toChatMessage))
      })
      .catch(handleError)

    return () => {
      cancelled = true
    }
  }, [
    isAuthenticated,
    isOpen,
    messages.length,
    ownsSession,
    updateSessionId,
    handleDenied,
    userId,
    rememberSessions,
  ])

  useEffect(() => {
    if (!isOpen) return
    // 只在使用者貼近底部時跟隨，避免往上翻閱時被拉回（含串流結束後的最終更新）；
    // 送出新訊息、載入歷史、切換 session 時會把 isNearBottomRef 重設為 true
    if (!isNearBottomRef.current) return
    // 串流中訊息高頻更新：延遲的 timer 會一直被重設而捲不到底，改為立即、無動畫
    if (isStreaming) {
      scrollRef.current?.scrollToEnd({ animated: false })
      return
    }
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100)
    return () => clearTimeout(timer)
  }, [isOpen, isStreaming, messages])

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent
    isNearBottomRef.current = contentSize.height - layoutMeasurement.height - contentOffset.y < 80
  }, [])

  const handleOpen = () => {
    setSuggestions(getRandomSuggestions())
    setIsOpen(true)
  }

  // 新增按鈕與首次送出共用同一個空白對話。建立失敗後可再次嘗試。
  const ensureSession = useCallback(async () => {
    if (!userId || !ownsSession()) return null
    if (sessionIdRef.current) return sessionIdRef.current
    const conversation = conversationRef.current
    const pending = blankSessionRef.current ?? createChatSession(userId)
    blankSessionRef.current = pending
    try {
      const session = await pending
      if (!ownsSession() || conversation !== conversationRef.current) return null
      if (!sessionIdRef.current) updateSessionId(session.id)
      return session.id
    } catch (error) {
      if (blankSessionRef.current === pending) blankSessionRef.current = null
      throw error
    }
  }, [ownsSession, updateSessionId, userId])

  const replaceConversation = useCallback(
    (sessionId: string | null, next: ChatMessage[]) => {
      conversationRef.current += 1
      historyRequestRef.current += 1
      // 切到已存在的對話才需要放棄建立中的空白對話，連按新增仍沿用同一個 POST。
      if (sessionId) blankSessionRef.current = null
      stopAskStream()
      setIsSubmitting(false)
      setIsRegenerating(false)
      updateSessionId(sessionId)
      isNearBottomRef.current = true
      messagesRef.current = next
      setMessages(next)
      setSuggestions(sessionId ? [] : getRandomSuggestions())
      setShowHistory(false)
      setShowLoginPrompt(false)
      setShowConfirmClear(false)
    },
    [stopAskStream, updateSessionId]
  )

  // 送出一次問答（新問題與重新生成共用）：先放一則串流中的 assistant 訊息，再隨串流更新
  // 帶 session_id 時 user / assistant 訊息由後端寫入，前端不另外儲存
  // replacedMessage：重新生成時被取代的舊回答；只有後端確實取代了它（done、或有部分文字的
  // stopped / interrupted）才丟棄，否則還原到原位，錯誤另外用錯誤泡泡呈現
  const runAsk = useCallback(
    async (
      request: Pick<AIAskRequest, 'query' | 'chat_history'>,
      isRegenerate: boolean,
      replacedMessage?: ChatMessage
    ) => {
      if (!userId) return
      historyRequestRef.current += 1
      const conversation = conversationRef.current
      const assistantId = createMessageId()
      // 只替換該則物件，其餘訊息維持同參考，讓 memo 的 MessageBubble 不重繪
      const patchAssistant = (patch: Partial<ChatMessage>) =>
        setMessages((current) =>
          current.map((message) =>
            message.id === assistantId ? { ...message, ...patch } : message
          )
        )
      // 這一輪沒有落地：把佔位訊息換回舊回答（沒有舊回答就移除），錯誤提示接在後面
      const restoreReplaced = (errorMessage?: string) =>
        setMessages((current) => {
          const restored = replacedMessage
            ? current.map((message) => (message.id === assistantId ? replacedMessage : message))
            : current.filter((message) => message.id !== assistantId)
          return errorMessage
            ? [
                ...restored,
                { id: createMessageId(), role: 'assistant', content: errorMessage, isError: true },
              ]
            : restored
        })

      isNearBottomRef.current = true
      setMessages((current) => [
        ...current,
        { id: assistantId, role: 'assistant', content: '', status: 'streaming' },
      ])

      // 重新生成時若原本沒有 session，後端沒有可取代的訊息，改當成一般問答寫入新 session
      const hadSession = !!sessionIdRef.current
      let sessionId: string | null
      try {
        sessionId = await ensureSession()
        if (conversation !== conversationRef.current) return
        if (!sessionId || !ownsSession()) {
          if (mounted.current) restoreReplaced('登入狀態已變更，請重新確認後再試。')
          return
        }
      } catch (error) {
        if (handleDenied(error) || conversation !== conversationRef.current) return
        if (replacedMessage) {
          restoreReplaced('無法建立 AI 對話，請稍後再試。')
        } else {
          patchAssistant({
            content: '無法建立 AI 對話，請稍後再試。',
            status: undefined,
            isError: true,
          })
        }
        return
      }

      // 開始問答才消耗這個空白對話，避免兩次點擊之間 POST 已完成而重複建立。
      blankSessionRef.current = null
      let streamedDrafts: GoalDraftCardData[] | undefined
      const outcome = await runAskStream(
        {
          ...request,
          include_sources: true,
          session_id: sessionId,
          expected_user_id: userId,
          ...(isRegenerate && hadSession ? { regenerate: true } : {}),
          ...(isRegenerate ? { no_cache: true } : {}),
        },
        ({ text, tools, drafts }) => {
          if (!ownsSession() || conversation !== conversationRef.current) return
          patchAssistant({ content: text, tools, drafts })
          // 文字或工具更新會沿用原草稿陣列，不需逐字重讀。
          if (userId && drafts.length && drafts !== streamedDrafts) {
            streamedDrafts = drafts
            void refreshGoalLists(queryClient, userId, 'pending')
          }
        }
      )

      // 帳號可能在最後一段串流和回應完成之間改變，包含中斷與失敗回應。
      if (!ownsSession()) {
        if (mounted.current)
          setMessages((current) => current.filter((message) => message.id !== assistantId))
        return
      }

      if (outcome.status === 'error' && handleDenied(outcome.error)) return
      if (conversation !== conversationRef.current) return

      if (outcome.status === 'done') {
        const { result } = outcome
        if (userId && !result.safety && !streamedDrafts && result.drafts.length) {
          void refreshGoalLists(queryClient, userId, 'pending')
        }
        patchAssistant({
          content: result.answer,
          safety: result.safety,
          ...(result.safety ? { tools: [], draftStates: undefined } : {}),
          sources: result.sources,
          queryId: result.queryId,
          suggestedQuestions: result.suggestedQuestions,
          drafts: result.drafts,
          status: undefined,
        })
        setSuggestions(result.suggestedQuestions)
        if (result.quota) {
          setQuota(result.quota)
        } else if (result.quotaRemaining !== undefined) {
          const remaining = result.quotaRemaining
          setQuota((current) => (current ? { ...current, remaining } : current))
        }
        return
      }

      if (outcome.status === 'stopped') {
        if (outcome.partialText || outcome.drafts.length > 0) {
          patchAssistant({
            content: outcome.partialText,
            drafts: outcome.drafts,
            status: 'stopped',
          })
        } else {
          restoreReplaced()
        }
        // 後端在 client 中止後會退還配額，重新取一次
        getMyQuota(userId)
          .then((latest) => ownsSession() && latest && setQuota(latest))
          .catch(handleDenied)
        return
      }

      const { error } = outcome
      if (error instanceof AIChatError) {
        const quotaData = error.quota
        if (quotaData) {
          setQuota((current) =>
            current
              ? {
                  ...current,
                  daily_limit: quotaData.daily_limit,
                  daily_used: quotaData.daily_used,
                  remaining: Math.max(quotaData.daily_limit - quotaData.daily_used, 0),
                }
              : current
          )
        }
        // 其他裝置已刪除這段對話，下一次提問也不能帶入原問答。
        if (error.code === 'session_not_found') {
          markDeleted(sessionId)
          replaceConversation(null, [
            {
              id: assistantId,
              role: 'assistant',
              content: getAIErrorMessage(error),
              isError: true,
            },
          ])
          return
        }
      }

      if (outcome.partialText || outcome.drafts.length > 0) {
        patchAssistant({
          content: outcome.partialText,
          drafts: outcome.drafts,
          status: 'interrupted',
          notice: getAIErrorMessage(error),
        })
      } else if (replacedMessage) {
        restoreReplaced(getAIErrorMessage(error))
      } else {
        patchAssistant({ content: getAIErrorMessage(error), status: undefined, isError: true })
      }
    },
    [
      ensureSession,
      runAskStream,
      markDeleted,
      replaceConversation,
      ownsSession,
      queryClient,
      userId,
      handleDenied,
    ]
  )

  const handleSubmit = useCallback(
    async (rawQuery: string) => {
      const query = rawQuery.trim()
      if (!query || deletingRef.current || isSubmitting || isRegenerating) return

      if (!isAuthenticated) {
        setShowLoginPrompt(true)
        return
      }

      const userMessage: ChatMessage = {
        id: createMessageId(),
        role: 'user',
        content: query,
      }

      const conversation = conversationRef.current
      const chatHistory = toChatHistory(messagesRef.current)

      setMessages((current) => [...current, userMessage])
      setInput('')
      setSuggestions([])
      setShowLoginPrompt(false)
      setIsSubmitting(true)

      try {
        await runAsk({ query, chat_history: chatHistory }, false)
      } finally {
        if (conversation === conversationRef.current) setIsSubmitting(false)
      }
    },
    [isAuthenticated, isRegenerating, isSubmitting, runAsk]
  )

  const handleRegenerate = useCallback(async () => {
    if (deletingRef.current || isSubmitting || isRegenerating) return
    const conversation = conversationRef.current
    const current = messagesRef.current
    const lastMessage = current[current.length - 1]
    if (!lastMessage || !canRegenerateMessage(lastMessage)) return

    const withoutLastAssistant = current.slice(0, -1)
    const lastUserMessage = [...withoutLastAssistant]
      .reverse()
      .find((message) => message.role === 'user')
    if (!lastUserMessage) return

    // 最後一則 user 訊息就是這次的 query，不重複放進 chat_history
    const lastUserIndex = withoutLastAssistant.lastIndexOf(lastUserMessage)
    const chatHistory = toChatHistory(withoutLastAssistant.slice(0, lastUserIndex))

    // 舊回答先從畫面移除，交給 runAsk 保管：這一輪失敗時會還原
    setMessages(withoutLastAssistant)
    setSuggestions([])
    setIsRegenerating(true)

    try {
      await runAsk({ query: lastUserMessage.content, chat_history: chatHistory }, true, lastMessage)
    } finally {
      if (conversation === conversationRef.current) setIsRegenerating(false)
    }
  }, [isRegenerating, isSubmitting, runAsk])

  const handleClear = useCallback(async () => {
    if (!userId || !ownsSession() || deletingRef.current || isSubmitting || isRegenerating) return
    const sessionId = sessionIdRef.current
    setShowConfirmClear(false)
    if (sessionId) {
      deletingRef.current = sessionId
      setClearing(true)
      setClearFailed(false)
      try {
        await deleteChatSession(sessionId, userId)
        if (!ownsSession()) return
        markDeleted(sessionId)
        if (sessionIdRef.current !== sessionId) return
      } catch (error) {
        if (!handleDenied(error) && ownsSession() && sessionIdRef.current === sessionId)
          setClearFailed(true)
        return
      } finally {
        deletingRef.current = null
        setClearing(false)
      }
    }
    replaceConversation(null, [])
  }, [
    ownsSession,
    isSubmitting,
    isRegenerating,
    replaceConversation,
    markDeleted,
    handleDenied,
    userId,
  ])

  const handleNewChat = useCallback(async () => {
    if (!userId || !ownsSession()) return
    replaceConversation(null, [])
    try {
      await ensureSession()
    } catch (error) {
      handleDenied(error)
    }
  }, [ownsSession, replaceConversation, ensureSession, handleDenied, userId])

  const handleOpenHistory = useCallback(async () => {
    if (!userId || !ownsSession()) return
    const request = ++historyRequestRef.current
    try {
      const latest = await getChatSessions(userId)
      if (ownsSession() && request === historyRequestRef.current) rememberSessions(latest)
    } catch (error) {
      if (handleDenied(error)) return
    }
    if (ownsSession() && request === historyRequestRef.current) setShowHistory(true)
  }, [ownsSession, handleDenied, userId, rememberSessions])

  const handleSwitchSession = useCallback(
    async (sessionId: string) => {
      if (!userId || !ownsSession() || deletedIdsRef.current.has(sessionId)) return
      const request = ++historyRequestRef.current
      try {
        const savedMessages = await getChatMessages(sessionId, userId)
        if (!ownsSession() || request !== historyRequestRef.current) return
        // 訊息若先於刪除結果抵達，保留使用者目前所在的對話。
        if (deletingRef.current === sessionId || deletedIdsRef.current.has(sessionId)) return
        replaceConversation(sessionId, savedMessages.map(toChatMessage))
      } catch (error) {
        handleDenied(error)
      }
    },
    [ownsSession, replaceConversation, handleDenied, userId]
  )

  const handleBack = useCallback(() => {
    historyRequestRef.current += 1
    setShowHistory(false)
  }, [])

  const handleClose = useCallback(() => {
    handleBack()
    setIsOpen(false)
    setShowConfirmClear(false)
  }, [handleBack])

  const handleOpenSource = useCallback(
    (link: SourceLink) => {
      if (!ownsSession()) return
      if ('external' in link) {
        void Linking.openURL(link.external).catch(() => {})
        return
      }
      handleClose()
      router.push(link.path)
    },
    [handleClose, ownsSession, router]
  )

  const handleLogin = () => {
    setIsOpen(false)
    setShowLoginPrompt(false)
    router.push('/auth/login')
  }

  const lastMessage = messages[messages.length - 1]
  const isBusy = clearing || isSubmitting || isRegenerating
  // 串流中的回答已有文字或工具進度時，由泡泡本身呈現，不再顯示 loading 列
  const hasStreamingOutput =
    lastMessage?.status === 'streaming' &&
    (!!lastMessage.content ||
      (lastMessage.tools?.length ?? 0) > 0 ||
      (lastMessage.drafts?.length ?? 0) > 0)

  return (
    <>
      <Pressable
        accessibilityLabel="開啟攀岩助手"
        style={styles.floatingButton}
        onPress={handleOpen}
      >
        <MessageCircle size={24} color="#FFFFFF" />
      </Pressable>

      <Modal visible={isOpen} animationType="slide" onRequestClose={handleClose}>
        <SafeAreaView style={styles.modal}>
          <KeyboardAvoidingView
            style={styles.keyboardView}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <View style={styles.header}>
              <View>
                <Text variant="h3" fontWeight="700">
                  攀岩 AI 助手
                </Text>
                <Text variant="small" color="textMuted">
                  {quota
                    ? `${quota.tier_display} · 今日剩餘 ${quota.remaining} 次`
                    : '路線推薦與攀岩知識'}
                </Text>
              </View>
              <View style={styles.headerActions}>
                {isAuthenticated && !showHistory && (
                  <>
                    {!isBusy &&
                      messages.length > 0 &&
                      (showConfirmClear ? (
                        <View style={styles.confirmClear}>
                          <Text variant="caption" color="textMuted">
                            清除？
                          </Text>
                          <Pressable onPress={handleClear} style={styles.confirmAction}>
                            <Text variant="caption" style={styles.dangerText}>
                              確定
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => setShowConfirmClear(false)}
                            style={styles.confirmAction}
                          >
                            <Text variant="caption" color="textMuted">
                              取消
                            </Text>
                          </Pressable>
                        </View>
                      ) : (
                        <IconButton
                          accessibilityLabel="刪除對話"
                          icon={<Trash2 size={19} color={SEMANTIC_COLORS.textMuted} />}
                          variant="ghost"
                          onPress={() => setShowConfirmClear(true)}
                        />
                      ))}
                    <IconButton
                      accessibilityLabel="新增對話"
                      icon={<SquarePen size={19} color={SEMANTIC_COLORS.textMuted} />}
                      variant="ghost"
                      onPress={handleNewChat}
                    />
                    <IconButton
                      accessibilityLabel="歷史對話"
                      icon={<History size={19} color={SEMANTIC_COLORS.textMuted} />}
                      variant="ghost"
                      onPress={handleOpenHistory}
                    />
                  </>
                )}
                {showHistory && (
                  <IconButton
                    icon={<ChevronLeft size={20} color={SEMANTIC_COLORS.textMuted} />}
                    variant="ghost"
                    accessibilityLabel="返回對話"
                    onPress={handleBack}
                  />
                )}
                <IconButton
                  icon={<X size={22} color={SEMANTIC_COLORS.textMain} />}
                  variant="ghost"
                  onPress={handleClose}
                />
              </View>
            </View>

            {!showHistory && clearFailed && (
              <Text accessibilityRole="alert" color="error">
                無法確認對話是否已刪除，請檢查聊天記錄或重試。
              </Text>
            )}
            {!showHistory && clearing && (
              <Text accessibilityLiveRegion="polite">正在刪除對話…</Text>
            )}
            {showHistory ? (
              <ScrollView style={styles.messages} contentContainerStyle={styles.historyContent}>
                <Text variant="small" color="textMuted">
                  最近對話
                </Text>
                {sessions.length === 0 ? (
                  <Text variant="body" color="textMuted" style={styles.emptyHistory}>
                    還沒有歷史對話
                  </Text>
                ) : (
                  sessions.map((session) => (
                    <Pressable
                      key={session.id}
                      style={[
                        styles.sessionItem,
                        session.id === currentSessionId && styles.activeSessionItem,
                      ]}
                      onPress={() => handleSwitchSession(session.id)}
                    >
                      <Text variant="bodyBold" numberOfLines={1}>
                        {session.title}
                      </Text>
                      <Text variant="caption" color="textMuted">
                        {formatRelativeTime(session.updated_at)}
                      </Text>
                    </Pressable>
                  ))
                )}
              </ScrollView>
            ) : (
              <>
                <ScrollView
                  ref={scrollRef}
                  style={styles.messages}
                  contentContainerStyle={styles.messagesContent}
                  keyboardShouldPersistTaps="handled"
                  onScroll={handleScroll}
                  scrollEventThrottle={100}
                >
                  {messages.length === 0 ? (
                    <View style={styles.emptyState}>
                      <View style={styles.emptyIcon}>
                        <MessageCircle size={28} color={WB_COLORS[100]} />
                      </View>
                      <Text variant="h4" fontWeight="700">
                        想找下一條路線？
                      </Text>
                      <Text variant="body" color="textMuted" style={styles.emptyCopy}>
                        詢問岩場、難度、風格或根據完攀紀錄取得建議。
                      </Text>
                    </View>
                  ) : (
                    messages.map((message, index) => {
                      // 只有最後一則可重新生成的回答拿到會變動的 props，其餘維持穩定參考
                      const canRegenerate =
                        index === messages.length - 1 && canRegenerateMessage(message)
                      return (
                        <MessageBubble
                          key={message.id}
                          ownsSession={ownsSession}
                          message={message}
                          onDraftChange={onDraftChange}
                          onOpenSource={handleOpenSource}
                          canRegenerate={canRegenerate}
                          isPending={canRegenerate && isBusy}
                          onRegenerate={canRegenerate ? handleRegenerate : undefined}
                        />
                      )
                    })
                  )}

                  {!clearing && isBusy && !hasStreamingOutput && (
                    <View style={styles.loadingRow}>
                      <Loader2 size={16} color={SEMANTIC_COLORS.textMuted} />
                      <Text variant="small" color="textMuted">
                        AI 正在整理建議...
                      </Text>
                    </View>
                  )}

                  {showLoginPrompt && (
                    <View style={styles.loginPrompt}>
                      <Text variant="bodyBold">登入後即可使用 AI 助手</Text>
                      <Text variant="small" color="textMuted">
                        AI 會根據你的攀登紀錄與平台資料給出更準確的推薦。
                      </Text>
                      <Button variant="primary" onPress={handleLogin} style={styles.loginButton}>
                        <Text fontWeight="600" style={styles.primaryText}>
                          前往登入
                        </Text>
                      </Button>
                    </View>
                  )}
                </ScrollView>

                {suggestions.length > 0 && (
                  <View style={styles.suggestions}>
                    <View style={styles.suggestionsHeader}>
                      <Text variant="small" color="textMuted">
                        建議問題
                      </Text>
                      <ChevronDown size={14} color={SEMANTIC_COLORS.textMuted} />
                    </View>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      {suggestions.map((suggestion) => (
                        <Pressable
                          key={suggestion}
                          style={styles.suggestionChip}
                          onPress={() => handleSubmit(suggestion)}
                        >
                          <Text variant="small">{suggestion}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                )}

                <View style={styles.inputBar}>
                  <TextInput
                    style={styles.input}
                    value={input}
                    onChangeText={setInput}
                    placeholder="輸入問題..."
                    placeholderTextColor={SEMANTIC_COLORS.textMuted}
                    multiline
                    maxLength={500}
                  />
                  {isStreaming ? (
                    <IconButton
                      icon={<Square size={16} color={SEMANTIC_COLORS.buttonPrimaryText} />}
                      variant="primary"
                      onPress={stopAskStream}
                    />
                  ) : (
                    <IconButton
                      accessibilityLabel="傳送問題"
                      icon={<Send size={18} color={SEMANTIC_COLORS.buttonPrimaryText} />}
                      variant="primary"
                      disabled={isBusy || !input.trim()}
                      onPress={() => handleSubmit(input)}
                    />
                  )}
                </View>
              </>
            )}
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  floatingButton: {
    position: 'absolute',
    right: SPACING.md,
    bottom: SPACING.xl,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: SEMANTIC_COLORS.textMain,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  modal: {
    flex: 1,
    backgroundColor: SEMANTIC_COLORS.pageBg,
  },
  keyboardView: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    backgroundColor: SEMANTIC_COLORS.cardBg,
    borderBottomWidth: 1,
    borderBottomColor: '#F0F0F0',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  confirmClear: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  confirmAction: {
    paddingHorizontal: SPACING.xs,
    paddingVertical: 4,
  },
  dangerText: {
    color: '#D92D20',
  },
  messages: {
    flex: 1,
  },
  messagesContent: {
    padding: SPACING.md,
    gap: SPACING.md,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#FFE70C',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCopy: {
    textAlign: 'center',
    lineHeight: 22,
  },
  messageRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.sm,
  },
  userMessageRow: {
    flexDirection: 'row-reverse',
  },
  messageIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userIcon: {
    backgroundColor: SEMANTIC_COLORS.textMain,
  },
  assistantIcon: {
    backgroundColor: '#FFE70C',
  },
  messageBubble: {
    maxWidth: '82%',
    borderRadius: BORDER_RADIUS.md,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  userBubble: {
    backgroundColor: SEMANTIC_COLORS.textMain,
  },
  assistantBubble: {
    backgroundColor: SEMANTIC_COLORS.cardBg,
    borderWidth: 1,
    borderColor: '#E5E5E5',
  },
  userMessageText: {
    color: '#FFFFFF',
    lineHeight: 22,
  },
  assistantMessageText: {
    color: SEMANTIC_COLORS.textMain,
    lineHeight: 22,
  },
  drafts: {
    gap: SPACING.sm,
  },
  sources: {
    gap: SPACING.xs,
    marginTop: SPACING.xs,
  },
  sourceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.sm,
    borderRadius: BORDER_RADIUS.sm,
    backgroundColor: WB_COLORS[5],
  },
  sourceText: {
    flex: 1,
  },
  regenerateButton: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: SPACING.xs,
  },
  disabledButton: {
    opacity: 0.45,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  loginPrompt: {
    backgroundColor: SEMANTIC_COLORS.cardBg,
    borderRadius: BORDER_RADIUS.md,
    borderWidth: 1,
    borderColor: '#E5E5E5',
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  loginButton: {
    alignSelf: 'flex-start',
  },
  primaryText: {
    color: '#FFFFFF',
  },
  suggestions: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderTopWidth: 1,
    borderTopColor: '#F0F0F0',
    backgroundColor: SEMANTIC_COLORS.cardBg,
    gap: SPACING.xs,
  },
  suggestionsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  suggestionChip: {
    borderWidth: 1,
    borderColor: '#E5E5E5',
    backgroundColor: '#FFFFFF',
    borderRadius: 999,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    marginRight: SPACING.sm,
  },
  historyContent: {
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  emptyHistory: {
    textAlign: 'center',
    paddingVertical: SPACING.xl,
  },
  sessionItem: {
    borderRadius: BORDER_RADIUS.md,
    borderWidth: 1,
    borderColor: '#E5E5E5',
    backgroundColor: SEMANTIC_COLORS.cardBg,
    padding: SPACING.md,
    gap: 4,
  },
  activeSessionItem: {
    borderColor: SEMANTIC_COLORS.textMain,
    backgroundColor: WB_COLORS[5],
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: '#F0F0F0',
    backgroundColor: SEMANTIC_COLORS.cardBg,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: '#D3D3D3',
    borderRadius: BORDER_RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    color: SEMANTIC_COLORS.textMain,
    backgroundColor: '#FFFFFF',
    fontSize: 16,
  },
})

export default ChatWidget
