import { matchesGoalDraftOutcome } from '@nobodyclimb/api-client'
import type { GoalDraft, GoalDraftCard, GoalDraftConfirmation } from '@nobodyclimb/schemas'
import {
  goalDraftCardSchema,
  goalPreviewCardSchema,
  userGoalListSchema,
} from '@nobodyclimb/schemas'
import type { AISource, AiLocale, AiQuota, PaginationInfo } from '@nobodyclimb/types'
import { parseSafetyNotice, type SafetyNotice } from '@nobodyclimb/types'
import { generateAIRequestId } from '@nobodyclimb/utils'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import apiClient from './client'

export type { AiLocale, AiQuota }

// =============================================
// TypeScript 介面
// =============================================

export type { AISource }

export interface AIChatHistoryMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface AIAskRequest {
  /** 原始提問者，重試或換發登入憑證後仍須一致。 */
  expected_user_id?: string
  query: string
  limit?: number
  include_sources?: boolean
  chat_history?: AIChatHistoryMessage[]
  no_cache?: boolean
  /** 介面語言，後端據此決定回答語言 */
  locale?: AiLocale
  /** 帶了就由後端寫入 user / assistant 訊息並更新 session 標題（前端不可再呼叫 saveMessage） */
  session_id?: string
  /** 每次送出產生；同一次送出重試時沿用，後端據此避免同一操作產生多張草稿 */
  client_request_id?: string
  /** 搭配 session_id：不新增 user 訊息，以新回答取代該 session 最後一則 assistant 訊息 */
  regenerate?: boolean
}

export interface AIAskResponse {
  safety?: SafetyNotice | null
  drafts?: GoalDraftCard[]
  answer: string
  sources: AISource[]
  query_id: string
  suggested_questions: string[]
  quota?: AiQuota
  clarification_needed?: boolean
  clarification_options?: string[]
  query_route?: string
}

export interface AISearchRequest {
  query: string
  type?: 'route' | 'crag' | 'video'
  limit?: number
  filters?: {
    region?: string
    grade_min?: number
    grade_max?: number
    route_type?: string
    crag_id?: string
  }
}

export interface AISearchResponse {
  results: AISource[]
  count: number
}

export interface AIFeedbackRequest {
  query_id: string
  score: 1 | 2 | 3 | 4 | 5
  text?: string
}

export interface AIHealthResponse {
  status: 'healthy' | 'unhealthy'
  ai: boolean
}

export interface RecommendationPayload {
  answer: string
  sources: AISource[]
  query: string
  context_ascents: Array<{ route_name: string; grade: string; crag_name: string }>
}

export interface Recommendation {
  id: string
  triggered_by: 'ascent' | 'manual'
  status: 'success' | 'failed'
  recommendation: RecommendationPayload
  created_at: string
}

export interface RecommendationsResponse {
  data: Recommendation[]
  total: number
}

export interface ChatSession {
  id: string
  title: string
  created_at: number
  updated_at: number
}

export interface ChatMessage {
  id: string
  session_id?: string
  role: 'user' | 'assistant'
  content: string
  /** 後端可能回 JSON 字串或陣列，解析見 lib/chat/messages.ts 的 mapStoredMessages */
  suggested_questions?: string[] | string | null
  sources?: AISource[] | null
  /** 'stopped' = 使用者中斷生成，content 為中斷前的部分內容 */
  status?: string | null
  query_id?: string
  created_at: number
}

export interface ChatSessionsPage {
  sessions: ChatSession[]
  pagination: PaginationInfo
}

export interface SaveMessageRequest {
  role: 'user' | 'assistant'
  content: string
  suggested_questions?: string[]
  query_id?: string
}

// =============================================
// API 函式
// =============================================

export interface AIStreamDoneEvent {
  safety?: SafetyNotice | null
  query_id: string
  answer?: string
  sources: AISource[]
  suggested_questions: string[]
  quota_remaining: number
}

// 後端 progress 事件：同名 tool 並行時以 id 區分 invocation
// executing 事件帶 input（Request）；done 事件帶截斷後的 output（Response）、is_error、duration_ms
export interface AIStreamProgressEvent {
  id: string
  tool: string
  status: 'executing' | 'done'
  input?: unknown
  output?: string
  is_error?: boolean
  duration_ms?: number
}

// 機器可讀錯誤碼：後端 HTTP 錯誤 / SSE error 事件的 code，另加前端自訂的 network、unknown
// 顯示文字由元件以 Chat.errors.<code> 翻譯，這一層不放任何語系字串
export const AI_ERROR_CODES = [
  'rate_limited',
  'quota_exceeded',
  'token_quota_exceeded',
  'invalid_input',
  'session_not_found',
  'timeout',
  'circuit_open',
  'internal',
  'network',
  'unknown',
] as const

export type AIErrorCode = (typeof AI_ERROR_CODES)[number]

// 429 回應的 data（配額耗盡時後端附帶的配額現況）
export interface AIQuotaErrorData {
  tier?: string
  tier_display?: string
  daily_limit?: number
  daily_used?: number
  resets_at?: string
}

export interface AIRequestError {
  code: AIErrorCode
  status?: number
  data?: AIQuotaErrorData
}

// 後端 400 的 code 是 PascalCase 的 InvalidInput，這裡統一成 snake_case；不認得的一律 unknown
export function normalizeAIErrorCode(raw: unknown): AIErrorCode {
  if (raw === 'InvalidInput') return 'invalid_input'
  return (AI_ERROR_CODES as readonly unknown[]).includes(raw) ? (raw as AIErrorCode) : 'unknown'
}

// HTTP 錯誤回應 { success:false, error:<code>, message, data? } → 結構化錯誤
export function parseAIErrorResponse(status: number | undefined, body: unknown): AIRequestError {
  const json = (body && typeof body === 'object' ? body : {}) as { error?: unknown; data?: unknown }
  let code = normalizeAIErrorCode(json.error)
  // 舊後端的 429 可能沒帶 code，視為次數配額用盡（原本的行為）
  if (code === 'unknown' && status === 429) code = 'quota_exceeded'
  const data =
    json.data && typeof json.data === 'object' ? (json.data as AIQuotaErrorData) : undefined
  return { code, status, ...(data ? { data } : {}) }
}

// 非串流（axios）錯誤 → 結構化錯誤；沒有 response 代表連不上或逾時
export function toAIRequestError(error: unknown): AIRequestError {
  const response = (error as { response?: { status?: number; data?: unknown } } | null)?.response
  if (!response) return { code: 'network' }
  return parseAIErrorResponse(response.status, response.data)
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

// 安全卡一收到就結束這一輪，斷線時仍留得住固定訊息。若卡片不合法，也不回退顯示模型文字或工具。
function safetyResult(raw: unknown) {
  const safety = parseSafetyNotice(raw) ?? null
  return {
    safety,
    answer: safety?.message ?? '',
    query_id: '',
    sources: [],
    suggested_questions: [],
  }
}

// SSE 串流問答：使用 fetch + ReadableStream 接收，支援 AbortController 取消
// 使用者主動取消（abort）時靜默結束，不呼叫 onDone / onError
export async function askAIStream(
  request: AIAskRequest,
  onToken: (_token: string) => void,
  onDone: (_event: AIStreamDoneEvent) => void,
  onError: (_error: AIRequestError) => void,
  signal?: AbortSignal,
  onProgress?: (_event: AIStreamProgressEvent) => void,
  // 後端作廢先前推送的 token（agent 該輪改為呼叫工具、或 LLM 呼叫重試）：呼叫端要清空已累積的文字
  onReset?: () => void,
  // 後端推送目標變更草稿卡（同一回答可能有多張）；票證只在使用者端與 API 間傳遞，不記錄、不進聊天歷史
  onDraft?: (_draft: GoalDraftCard) => void
): Promise<void> {
  const { API_BASE_URL } = await import('../constants')
  const { getAccessToken } = await import('@nobodyclimb/api-client/web')
  const token = getAccessToken()

  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/ai/ask?stream=true`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        ...request,
        supports_preview: true,
        client_request_id: request.client_request_id ?? generateAIRequestId(),
      }),
      signal,
    })
  } catch (err) {
    if (!isAbortError(err)) onError({ code: 'network' })
    return
  }

  if (!response.ok || !response.body) {
    // 讀取後端回傳的錯誤碼（如 guardrails 攔截、配額耗盡等）
    let body: unknown
    try {
      body = await response.json()
    } catch {
      body = undefined
    }
    onError(parseAIErrorResponse(response.status, body))
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  // 是否已收到 done / error：串流沒有結尾事件就斷線時要補一個 network 錯誤，避免訊息卡在串流中
  let settled = false

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const jsonStr = line.slice(6).trim()
        if (!jsonStr) continue
        try {
          const event = JSON.parse(jsonStr) as {
            type: string
            token?: string
            id?: string
            tool?: string
            status?: string
            preview?: unknown
            input?: unknown
            output?: string
            is_error?: boolean
            duration_ms?: number
          } & Partial<AIStreamDoneEvent> & { code?: string; draft?: unknown }
          if (settled) continue
          if (event.type === 'safety' || (event.type === 'done' && event.safety !== undefined)) {
            settled = true
            onDone({ ...safetyResult(event.safety), quota_remaining: -1 })
          } else if (event.type === 'token' && event.token !== undefined) {
            onToken(event.token)
          } else if (event.type === 'done') {
            settled = true
            onDone(event as AIStreamDoneEvent)
          } else if (event.type === 'progress' && onProgress) {
            onProgress({
              // 舊後端可能沒送 id，退回以 tool 名合併（舊行為）
              id: typeof event.id === 'string' && event.id ? event.id : (event.tool as string),
              tool: event.tool as string,
              status: event.status as 'executing' | 'done',
              input: event.input,
              output: event.output,
              is_error: event.is_error,
              duration_ms: event.duration_ms,
            })
          } else if (event.type === 'token_reset') {
            onReset?.()
          } else if (event.type === 'preview' && onDraft && !settled) {
            const parsed = goalPreviewCardSchema.safeParse(event.preview)
            if (parsed.success) onDraft(parsed.data)
          } else if (event.type === 'draft' && onDraft && !settled) {
            // 草稿卡以 Zod schema 驗證，壞資料靜默略過；票證不 log
            const parsed = goalDraftCardSchema.safeParse(event.draft)
            if (parsed.success) onDraft(parsed.data)
          } else if (event.type === 'error') {
            settled = true
            onError({ code: normalizeAIErrorCode(event.code) })
          }
        } catch {
          // 忽略無法解析的行
        }
      }
    }
    if (!settled && !signal?.aborted) onError({ code: 'network' })
  } catch (err) {
    // AbortError 是用戶主動取消，靜默結束；其他錯誤呼叫 onError
    if (!settled && !isAbortError(err)) onError({ code: 'network' })
  } finally {
    reader.releaseLock()
  }
}

export async function askAI(request: AIAskRequest, signal?: AbortSignal): Promise<AIAskResponse> {
  // AI 推理包含 embedding + 向量搜尋 + 多次 LLM，最多需要 60 秒
  const response = await apiClient.post<{ success: boolean; data: AIAskResponse }>(
    '/ai/ask',
    {
      ...request,
      supports_preview: true,
      client_request_id: request.client_request_id ?? generateAIRequestId(),
    },
    { timeout: 60000, signal }
  )
  const data = response.data.data
  if (data.safety !== undefined) return safetyResult(data.safety)
  if (!Array.isArray(data.drafts)) return { ...data, drafts: undefined }
  const drafts = data.drafts.flatMap((item) => {
    const parsed = goalDraftCardSchema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
  return { ...data, drafts }
}

export async function searchAI(request: AISearchRequest): Promise<AISearchResponse> {
  const params = new URLSearchParams({ q: request.query })
  if (request.type) params.set('type', request.type)
  if (request.limit) params.set('limit', String(request.limit))
  if (request.filters?.region) params.set('region', request.filters.region)
  if (request.filters?.grade_min !== undefined)
    params.set('grade_min', String(request.filters.grade_min))
  if (request.filters?.grade_max !== undefined)
    params.set('grade_max', String(request.filters.grade_max))
  if (request.filters?.route_type) params.set('route_type', request.filters.route_type)
  if (request.filters?.crag_id) params.set('crag_id', request.filters.crag_id)

  const response = await apiClient.get<{ success: boolean; data: AISearchResponse }>(
    `/ai/search?${params.toString()}`
  )
  return response.data.data
}

export async function submitFeedback(request: AIFeedbackRequest): Promise<void> {
  await apiClient.post('/ai/feedback', request)
}

export async function checkAIHealth(): Promise<AIHealthResponse> {
  const response = await apiClient.get<{ success: boolean } & AIHealthResponse>('/ai/health')
  return response.data
}

// =============================================
// TanStack Query Hooks
// =============================================

export function useAskAI() {
  return useMutation({
    mutationFn: (request: AIAskRequest) => askAI(request),
  })
}

export function useSearchAI(request: AISearchRequest, enabled = true) {
  return useQuery({
    queryKey: ['ai-search', request],
    queryFn: () => searchAI(request),
    enabled: enabled && request.query.length >= 2,
    staleTime: 5 * 60 * 1000, // 5 分鐘
    gcTime: 10 * 60 * 1000,
  })
}

export function useSubmitFeedback() {
  return useMutation({
    mutationFn: submitFeedback,
  })
}

// 以畫面建立請求時的使用者為準，換發登入憑證後重送仍沿用相同參數。
function aiOwnerParams(owner: string) {
  if (!owner?.trim()) throw new Error('missing_chat_owner')
  return { expected_user_id: owner }
}

export async function getMyQuota(owner: string, signal?: AbortSignal): Promise<AiQuota> {
  const response = await apiClient.get<{ success: boolean; data: AiQuota }>('/ai/quota/me', {
    params: aiOwnerParams(owner),
    signal,
  })
  return response.data.data
}

export function useMyQuota({
  owner,
  enabled = true,
}: {
  owner: string | undefined
  enabled?: boolean
}) {
  return useQuery({
    queryKey: ['ai-quota-me', owner],
    queryFn: async ({ signal }) => {
      try {
        return owner ? await getMyQuota(owner, signal) : null
      } catch (error) {
        // 背景重讀失敗時 React Query 會保留舊值。只有權限失效才清掉徽章。
        const status = getApiErrorStatus(error)
        if (status === 401 || status === 403) return null
        throw error
      }
    },
    placeholderData: () => undefined,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    enabled: !!owner && enabled,
  })
}

// =============================================
// Chat Session API 函式
// =============================================

export async function createChatSession(owner: string): Promise<ChatSession> {
  const response = await apiClient.post<{ success: boolean; data: ChatSession }>(
    '/ai/sessions',
    undefined,
    { params: aiOwnerParams(owner) }
  )
  return response.data.data
}

export async function getChatSessions(owner: string, signal?: AbortSignal): Promise<ChatSession[]> {
  const response = await apiClient.get<{ success: boolean; data: ChatSession[] }>('/ai/sessions', {
    signal,
    params: aiOwnerParams(owner),
  })
  return response.data.data
}

// 分頁版：GET /ai/sessions?page=&limit=，回傳 pagination 信封
export async function getChatSessionsPage(
  owner: string,
  page = 1,
  limit = 20
): Promise<ChatSessionsPage> {
  const response = await apiClient.get<{
    success: boolean
    data: ChatSession[]
    pagination?: PaginationInfo
  }>('/ai/sessions', { params: { ...aiOwnerParams(owner), page, limit } })
  const sessions = response.data.data
  return {
    sessions,
    // 舊後端不回 pagination：視為只有這一頁
    pagination: response.data.pagination ?? {
      page,
      limit,
      total: sessions.length,
      total_pages: 1,
    },
  }
}

export async function getChatMessages(sessionId: string, owner: string): Promise<ChatMessage[]> {
  const response = await apiClient.get<{ success: boolean; data: ChatMessage[] }>(
    `/ai/sessions/${encodeURIComponent(sessionId)}/messages`,
    { params: aiOwnerParams(owner) }
  )
  return response.data.data
}

export async function deleteChatSession(sessionId: string, owner: string): Promise<void> {
  await apiClient.delete(`/ai/sessions/${encodeURIComponent(sessionId)}`, {
    params: aiOwnerParams(owner),
  })
}

// 注意：/ai/ask 帶 session_id 時訊息由後端寫入，聊天流程不可再呼叫這支（會重複寫入）
export async function saveMessage(
  sessionId: string,
  message: SaveMessageRequest,
  owner: string
): Promise<{ id: string }> {
  const response = await apiClient.post<{ success: boolean; data: { id: string } }>(
    `/ai/sessions/${encodeURIComponent(sessionId)}/messages`,
    message,
    { params: aiOwnerParams(owner) }
  )
  return response.data.data
}

export function useCreateChatSession(owner: string) {
  return useMutation({ mutationFn: () => createChatSession(owner) })
}

export function useGetChatSessions(owner: string) {
  return useQuery({
    queryKey: ['chat-sessions', owner],
    queryFn: async ({ signal }) => {
      try {
        return await getChatSessions(owner, signal)
      } catch (error) {
        const status = getApiErrorStatus(error)
        if (status === 401 || status === 403) return []
        throw error
      }
    },
    enabled: !!owner,
    placeholderData: () => undefined,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

export function useDeleteChatSession(owner: string) {
  return useMutation({ mutationFn: (sessionId: string) => deleteChatSession(sessionId, owner) })
}

export function useSaveMessage(sessionId: string, owner: string) {
  return useMutation({
    mutationFn: (message: SaveMessageRequest) => saveMessage(sessionId, message, owner),
  })
}

// =============================================
// Recommendations API 函式
// =============================================

export async function fetchRecommendations(
  owner: string,
  offset: number,
  limit: number,
  signal: AbortSignal
): Promise<RecommendationsResponse> {
  const response = await apiClient.get<{ success: boolean; data: Recommendation[]; total: number }>(
    '/ai/recommendations',
    { params: { ...aiOwnerParams(owner), limit, offset }, signal }
  )
  const { success, data, total } = response.data
  if (!success || !Array.isArray(data) || !Number.isInteger(total) || total < 0)
    throw new Error('Invalid recommendation list')
  return { data, total }
}

export async function triggerManualRecommendation(owner: string): Promise<Recommendation> {
  // AI 推薦包含完整 RAG pipeline，最多需要 60 秒
  const response = await apiClient.post<{ success: boolean; data: Recommendation }>(
    '/ai/recommendations',
    undefined,
    { params: aiOwnerParams(owner), timeout: 60000 }
  )
  return response.data.data
}

export function useRecommendations(owner: string, limit = 10) {
  return useInfiniteQuery({
    queryKey: ['ai-recommendations', owner, limit],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => fetchRecommendations(owner, pageParam, limit, signal),
    getNextPageParam: (page, _pages, offset) => {
      const next = offset + page.data.length
      return page.data.length && next < page.total ? next : undefined
    },
    select: ({ pages }) => [
      ...new Map(pages.flatMap((page) => page.data).map((item) => [item.id, item])).values(),
    ],
    enabled: !!owner,
    placeholderData: () => undefined,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

export function useTriggerRecommendation(owner: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => triggerManualRecommendation(owner),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ai-recommendations', owner] })
    },
  })
}

// =============================================
// Goals API 函式
// =============================================

export interface UserGoal {
  id: string
  goal_type: 'grade' | 'route' | 'volume' | 'custom'
  title: string
  target: string
  current_value: string | null
  status: 'active' | 'achieved' | 'paused' | 'abandoned'
  notes: string | null
  target_date: string | null
  achieved_at: string | null
  created_at: string
  updated_at: string
}

export async function getGoals(expected_user_id: string): Promise<UserGoal[]> {
  const res = await apiClient.get<{ success: boolean; data: unknown }>('/goals', {
    params: { expected_user_id, include_achieved: true },
  })
  // 當前畫面的帳號必須與清單每筆資料一致，異常回應不得進入查詢快取。
  const result = userGoalListSchema(expected_user_id).safeParse(res.data.data)
  if (!res.data.success || !result.success) throw new Error('Invalid goal list')
  return result.data
}

export async function createGoal(
  goal: {
    goal_type: string
    title: string
    target: string
    target_date?: string
  },
  expected_user_id: string
): Promise<UserGoal> {
  const res = await apiClient.post<{ success: boolean; data: UserGoal }>('/goals', goal, {
    params: { expected_user_id },
  })
  return res.data.data
}

export async function achieveGoal(goalId: string, expected_user_id: string): Promise<void> {
  await apiClient.post(`/goals/${encodeURIComponent(goalId)}/achieve`, undefined, {
    params: { expected_user_id },
  })
}

export async function deleteGoal(goalId: string, expected_user_id: string): Promise<void> {
  await apiClient.delete(`/goals/${encodeURIComponent(goalId)}`, { params: { expected_user_id } })
}

// =============================================
// Goal Draft API 函式（目標變更草稿卡）
// 票證（approval_token / undo_token）只在使用者端與 API 間傳遞，不 log、不寫入聊天歷史
// =============================================

export interface ConfirmGoalDraftRequest {
  approval_token: string
  payload: GoalDraft
}

/** 確認草稿（套用目標變更），成功回 goal_id 與 undo_token */
export async function confirmGoalDraft(
  draftId: string,
  request: ConfirmGoalDraftRequest
): Promise<GoalDraftConfirmation> {
  const response = await apiClient.post<{ success: boolean; data: GoalDraftConfirmation }>(
    `/goals/drafts/${encodeURIComponent(draftId)}/confirm`,
    request
  )
  return response.data.data
}

export function checkGoalDraftOutcome(
  owner: string,
  id: string,
  action: 'undo' | 'discard',
  error: unknown
) {
  return matchesGoalDraftOutcome(
    apiClient,
    owner,
    id,
    action === 'undo' ? 'undone' : 'discarded',
    getApiErrorStatus(error)
  )
}

export async function discardGoalDraft(draftId: string, approvalToken: string): Promise<void> {
  await apiClient.post(`/goals/drafts/${encodeURIComponent(draftId)}/discard`, {
    approval_token: approvalToken,
  })
}

export async function undoGoalDraft(draftId: string, undoToken: string): Promise<void> {
  await apiClient.post(`/goals/drafts/${encodeURIComponent(draftId)}/undo`, {
    undo_token: undoToken,
  })
}

// 草稿操作失敗時取 HTTP 狀態碼，由呼叫端對應成在地化文案（後端 message 不直接顯示給使用者）
export function getApiErrorStatus(error: unknown): number | null {
  const status = (error as { response?: { status?: unknown } } | null)?.response?.status
  return typeof status === 'number' ? status : null
}

// =============================================
// Coaching Analysis API
// =============================================

export interface CoachingExercise {
  nameZh: string
  reps: string
  sets: [number, number]
  sessionsPerWeek: [number, number]
}

export interface CoachingWeakness {
  id: string
  description: string
  exercises: string[]
}

export interface CoachingPersonality {
  code: string
  nameZh: string
  nameEn: string
  keywords: string[]
  strengths: string[]
  blindSpots: string[]
  trainingSchool: string
  schoolDescription: string
}

export interface CoachingLevelRecommendation {
  label: string
  daysPerWeek: [number, number]
  focusAreas: string[]
  avoid: string[]
  exercises: CoachingExercise[]
}

export interface CoachingTrainingProgress {
  completed: number
  total: number
  completionRate: number
  lastCompleted: { week: number; day: number } | null
}

export interface CoachingGoal {
  title: string
  target: string
  currentProgress: string | null
  status: string
}

export interface CoachingAnalysis {
  level: string
  totalAscents: number
  uniqueCrags: number
  personality: CoachingPersonality | null
  weaknesses: CoachingWeakness[]
  levelRecommendation: CoachingLevelRecommendation | null
  trainingProgress: CoachingTrainingProgress | null
  goals: CoachingGoal[]
}

export async function getCoachingAnalysis(
  owner: string,
  signal?: AbortSignal
): Promise<CoachingAnalysis> {
  if (!owner) {
    throw new Error('coaching_owner_changed')
  }
  const res = await apiClient.get<{ success: boolean; data: CoachingAnalysis }>(
    '/coaching/analysis',
    { params: { expected_user_id: owner }, signal, timeout: 30000 }
  )
  return res.data.data
}

export function useCoachingAnalysis(owner: string) {
  return useQuery({
    queryKey: ['coaching-analysis', owner],
    enabled: !!owner,
    queryFn: ({ signal }) => getCoachingAnalysis(owner, signal),
    placeholderData: () => undefined,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  })
}
