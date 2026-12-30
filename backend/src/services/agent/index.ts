import { getMemoriesSummary } from '../../repositories/memory'
import type { AiLocale, Env } from '../../types'
import { privateTurn } from '../../utils/ai-privacy'
import { buildAgentBasePrompt, buildGeneralKnowledgePrompt } from '../../utils/ai-prompts'
import type { LangfuseParent } from '../../utils/langfuse'
import { buildTodayDirective } from '../../utils/taipei-date'
import { injectRouteLinks } from '../core/documents'
import { limitRouteRecommendations } from '../core/recommendation-count'
import { equipmentGuide } from '../domain/equipment-guide'
import {
  buildAscentContext,
  buildPersonalizedSystemPrompt,
  estimateAbilityLevel,
  getRecentAscents,
} from '../domain/personalization'
import { createProvider } from '../orchestrators/ai-graph/providers'
import type { ProviderName as LegacyProviderName } from '../orchestrators/ai-graph/providers/types'
import { isOtherUsersRecordQuery, OTHER_USERS_RECORD_MESSAGE } from '../tools/parse-query'
import { runAgentLoop } from './agent-loop'
import { KVAgentCache } from './cache'
import { classifyQuery, GREETING_RESPONSE, SYSTEM_RESPONSE } from './classifier'
import { singleGradeTarget, trackGradeRequest } from './grade-request'
import { createBuiltinHooks } from './hooks/builtins'
import { HookBus } from './hooks/bus'
import { isHookEnabled, loadHookRecords } from './hooks/loader'
import { registerMCPTools } from './mcp/registry'
import { buildProactivePromptSection, gatherProactiveContext } from './proactive'
import { recordSkillInvocation, SkillResolver } from './skills/resolver'
import { normalizeGatheredContext } from './sub-agents/types'
import { createDBToolRegistry, updateToolStats } from './tools/db-registry'
import { hasYearOnlyGoal } from './tools/goals'
import { toAISource } from './tools/route-sources'
import { summarizeGuard } from './trace'
import { DefaultTokenTracker } from './tracker'
import type {
  AgentGuardTrace,
  AgentResult,
  ModelConfig,
  ModelMap,
  ProgressEvent,
  ProviderName,
  ToolContext,
} from './types'
import { truncateProgressOutput } from './types'

// ---------------------------------------------------------------------------
// Default Model Map
// ---------------------------------------------------------------------------

const DEFAULT_MODEL_MAP: ModelMap = {
  orchestrator: {
    provider: 'workers-ai',
    model: '@cf/zai-org/glm-4.7-flash',
    temperature: 0.3,
    maxTokens: 1024,
    fallback: {
      provider: 'workers-ai',
      model: '@cf/qwen/qwen3-4b',
      temperature: 0.3,
      maxTokens: 1024,
    },
  },
  hyde: { provider: 'workers-ai', model: '@cf/zai-org/glm-4.7-flash' },
  multiQuery: { provider: 'workers-ai', model: '@cf/zai-org/glm-4.7-flash' },
  textToSql: { provider: 'workers-ai', model: '@cf/zai-org/glm-4.7-flash' },
  rerank: { provider: 'workers-ai', model: '@cf/baai/bge-reranker-v2-m3' },
  judge: { provider: 'workers-ai', model: '@cf/qwen/qwen3-30b-a3b-fp8' },
  embedding: { provider: 'workers-ai', model: '@cf/baai/bge-m3' },
}

type PartialModelConfig = Partial<ModelConfig> & {
  fallback?: PartialModelConfig
}

function normalizeModelConfig(
  value: PartialModelConfig | undefined,
  fallback: ModelConfig,
  allowDecision = false
): ModelConfig {
  if ((value?.provider as string | undefined) === 'github') return fallback
  if (value?.provider === 'opencode-go' && !allowDecision) return fallback
  return {
    provider: value?.provider ?? fallback.provider,
    model: value?.model ?? (value?.provider === 'opencode-go' ? 'jev-1.14' : fallback.model),
    temperature: value?.temperature ?? fallback.temperature,
    maxTokens: value?.maxTokens ?? fallback.maxTokens,
    // admin 可在 agent_models JSON 加 "thinking": true 重新開啟推理模型的 thinking
    thinking: value?.thinking ?? fallback.thinking,
    fallback: value?.fallback
      ? normalizeModelConfig(value.fallback, fallback.fallback ?? fallback)
      : fallback.fallback,
  }
}

// ---------------------------------------------------------------------------
// Load Model Map from DB
// ---------------------------------------------------------------------------

export async function loadModelMap(db: D1Database): Promise<ModelMap> {
  // 新 key 優先，fallback 到舊 key
  const row = await db
    .prepare(
      "SELECT value FROM ai_config WHERE key IN ('agent_models', 'react_models') ORDER BY CASE key WHEN 'agent_models' THEN 0 ELSE 1 END LIMIT 1"
    )
    .first<{ value: string }>()

  if (!row?.value) return DEFAULT_MODEL_MAP

  try {
    const parsed = JSON.parse(row.value) as Partial<Record<keyof ModelMap, PartialModelConfig>>
    return {
      orchestrator: normalizeModelConfig(parsed.orchestrator, DEFAULT_MODEL_MAP.orchestrator),
      hyde: normalizeModelConfig(parsed.hyde, DEFAULT_MODEL_MAP.hyde),
      multiQuery: normalizeModelConfig(parsed.multiQuery, DEFAULT_MODEL_MAP.multiQuery),
      textToSql: normalizeModelConfig(parsed.textToSql, DEFAULT_MODEL_MAP.textToSql),
      rerank: normalizeModelConfig(parsed.rerank, DEFAULT_MODEL_MAP.rerank),
      judge: normalizeModelConfig(parsed.judge, DEFAULT_MODEL_MAP.judge, true),
      embedding: normalizeModelConfig(parsed.embedding, DEFAULT_MODEL_MAP.embedding),
    }
  } catch {
    return DEFAULT_MODEL_MAP
  }
}

// ---------------------------------------------------------------------------
// 共用：建立 mini HookBus 跑 post_loop gates（供快速路徑使用）
// ---------------------------------------------------------------------------

async function runPostLoopGuards(
  answer: string,
  query: string,
  env: Env,
  models: ModelMap,
  hookRecords?: import('./hooks/types').HookRecord[]
): Promise<{ answer: string; guard?: AgentGuardTrace }> {
  const records = hookRecords ?? (await loadHookRecords(env.DB))
  const hooks = createBuiltinHooks({ env, userId: null, models, hookRecords: records })
  const bus = new HookBus()
  for (const hook of hooks) {
    if (hook.event === 'post_loop' && isHookEnabled(records, hook.id)) {
      bus.register(hook)
    }
  }
  const result = await bus.runGates('post_loop', { answer, query, models, env })
  return { answer: result.replacement ?? answer, guard: summarizeGuard(result, answer.length) }
}

// ---------------------------------------------------------------------------
// Load Agent Config
// ---------------------------------------------------------------------------

interface AgentConfig {
  maxTurns: number
  tokenBudget: number
  usdToTwd: number
}

async function loadAgentConfig(db: D1Database): Promise<AgentConfig> {
  // 新 key（agent_*）優先，fallback 到舊 key（react_*）以相容未跑 migration 的環境
  const rows = await db
    .prepare(
      "SELECT key, value FROM ai_config WHERE key IN ('agent_max_turns', 'agent_token_budget', 'agent_usd_to_twd', 'react_max_turns', 'react_token_budget', 'react_usd_to_twd')"
    )
    .all<{ key: string; value: string }>()
  const cfg: Record<string, string> = Object.fromEntries(
    (rows.results ?? []).map((r) => [r.key, r.value])
  )
  return {
    maxTurns: parseInt(cfg['agent_max_turns'] ?? cfg['react_max_turns'] ?? '3', 10) || 3,
    tokenBudget:
      parseInt(cfg['agent_token_budget'] ?? cfg['react_token_budget'] ?? '8000', 10) || 8000,
    usdToTwd: parseFloat(cfg['agent_usd_to_twd'] ?? cfg['react_usd_to_twd'] ?? '32.0') || 32.0,
  }
}

// ---------------------------------------------------------------------------
// Create Provider for ModelConfig
// ---------------------------------------------------------------------------

function createProviderForConfig(provider: ProviderName, env: Env) {
  // 將 agent 的 ProviderName 對應到 factory 接受的名稱
  const factoryName = provider === 'workers-ai' ? 'cloudflare' : provider
  return createProvider(factoryName as LegacyProviderName, env)
}

// ---------------------------------------------------------------------------
// Locale helpers
// ---------------------------------------------------------------------------

/** web locale → ToolContext.locale（tools 以 'zh-TW' 判斷中文） */
function toContextLocale(locale: AiLocale): string {
  return locale === 'zh' ? 'zh-TW' : locale
}

/** 繁中沿用既有提示，其他介面指定回答語言並保留地名。 */
function buildLanguageDirective(locale: AiLocale): string {
  if (locale === 'zh-CN') {
    return '【回答语言】请使用简体中文回答，即使工具结果或问题使用其他语言。路线、岩场和地名保留原文。'
  }
  if (locale === 'ko') {
    return '【답변 언어】질문이나 도구 결과가 다른 언어로 되어 있어도 항상 한국어로 답변하세요. 루트, 암장, 지명은 원문 그대로 표기하세요.'
  }
  if (locale === 'en') {
    return '【Response language】The user interface is in English. Always reply in English, even if tool results or the question are in Chinese. Keep route, crag and place names in their original form.'
  }
  if (locale === 'ja') {
    return '【回答言語】ユーザーインターフェースは日本語です。ツールの結果や質問が中国語であっても、必ず日本語で回答してください。ルート名・岩場名・地名は原文のまま表記してください。'
  }
  return ''
}

// ---------------------------------------------------------------------------
// runAgent — 主入口
// ---------------------------------------------------------------------------

export interface RunAgentParams {
  query: string
  climbedRouteIds?: string[]
  chatHistory?: Array<{ role: 'user' | 'assistant'; content: string }>
  /** 追問時上一輪回答的來源清單（精簡版），放進 system prompt 讓指代有對象 */
  carryOverContext?: string | null
  userId: string | null
  env: Env
  /** 使用者介面語言（zh / en / ja），決定回答語言；預設 zh */
  locale?: AiLocale
  langfuseTrace?: LangfuseParent | null
  waitUntilCtx?: { waitUntil(promise: Promise<unknown>): void }
  stream?: boolean
  onToken?: (token: string) => Promise<void>
  onDraft?: ToolContext['onDraft']
  /** 前端送出的 client_request_id，作為草稿 operation_id 前綴 */
  draftOperationPrefix?: string
  onTokenReset?: () => Promise<void>
  onProgress?: (event: ProgressEvent) => Promise<void>
  signal?: AbortSignal
  /** 從 DB 動態載入的回答格式規則（format_rules），插入 system prompt 確保與 pipeline 一致 */
  formatRules?: string
}

export async function runAgent(params: RunAgentParams): Promise<AgentResult> {
  const { query, chatHistory, userId, env, langfuseTrace, waitUntilCtx } = params
  const uiLocale: AiLocale = params.locale ?? 'zh'
  const ctxLocale = toContextLocale(uiLocale)
  const languageDirective = buildLanguageDirective(uiLocale)

  // 0. 查詢分類快速路徑（0 LLM call）
  const category = classifyQuery(query)
  let fallback: 'direct' | 'general_knowledge' | undefined
  if (category === 'greeting') {
    return {
      routing: { path: 'greeting', skills: [], tools: [] },
      answer: GREETING_RESPONSE,
      sources: [],
      totalTokens: 0,
      turnCount: 0,
      toolCallCount: 0,
      perModelStats: [],
    }
  }
  if (category === 'system') {
    return {
      routing: { path: 'system', skills: [], tools: [] },
      answer: SYSTEM_RESPONSE,
      sources: [],
      totalTokens: 0,
      turnCount: 0,
      toolCallCount: 0,
      perModelStats: [],
    }
  }

  // 0.2 問其他使用者的完攀紀錄：隱私資料，與 pipeline 回同一則固定訊息
  if (isOtherUsersRecordQuery(query)) {
    return {
      routing: { path: 'privacy', skills: [], tools: [] },
      answer: OTHER_USERS_RECORD_MESSAGE,
      sources: [],
      totalTokens: 0,
      turnCount: 0,
      toolCallCount: 0,
      perModelStats: [],
    }
  }

  // 入門清單不需要生成模型，仍須經過既有的 post_loop 檢查。
  const guide =
    !params.carryOverContext &&
    equipmentGuide({
      query,
      locale: uiLocale,
      chat_history: chatHistory,
      climbed_route_ids: params.climbedRouteIds,
    })
  if (guide) {
    const { answer, guard } = await runPostLoopGuards(guide, query, env, await loadModelMap(env.DB))
    return {
      guard,
      routing: {
        path: 'general_knowledge',
        answerSource: 'equipment-guide',
        skills: [],
        tools: [],
      },
      answer,
      sources: [],
      totalTokens: 0,
      turnCount: 0,
      toolCallCount: 0,
      perModelStats: [],
    }
  }

  // 0.5 通用知識 → 用 hyde 觸點（小模型）直接回答
  if (category === 'general_knowledge') {
    const models = await loadModelMap(env.DB)
    const hydeProvider = createProviderForConfig(models.hyde.provider, env)
    try {
      const response = await hydeProvider.chat(
        [
          {
            role: 'system',
            content: buildGeneralKnowledgePrompt(
              '你是攀岩知識專家，用繁體中文簡潔回答攀岩相關問題。'
            ),
          },
          { role: 'user', content: query },
        ],
        {
          model: models.hyde.model,
          maxTokens: 512,
          temperature: 0.3,
          // 預設關 thinking，admin 可在 agent_models 設 thinking: true 重新開啟
          thinking: models.hyde.thinking ?? false,
        }
      )
      const { answer, guard } = await runPostLoopGuards(response.content, query, env, models)
      const tracker = new DefaultTokenTracker()
      tracker.record(
        models.hyde.provider,
        models.hyde.model,
        response.usage?.prompt_tokens ?? 0,
        response.usage?.completion_tokens ?? 0
      )
      return {
        guard,
        routing: { path: 'general_knowledge', skills: [], tools: [] },
        answer,
        sources: [],
        totalTokens: tracker.getTotalTokens(),
        turnCount: 0,
        toolCallCount: 0,
        perModelStats: tracker.getPerModelStats(),
      }
    } catch (err) {
      fallback = 'general_knowledge'
      console.warn('[agent] general_knowledge hyde failed, falling through to agent loop:', err)
    }
  }

  // 0.8 Skill-based routing — SkillResolver 取代 manifest + detectDirectRoute
  const skillResolver = new SkillResolver()
  await skillResolver.load(env.DB, userId)
  const matchedSkills = skillResolver.resolve(query, !!userId)
  const requiredToolNames = skillResolver.getRequiredTools(matchedSkills)
  const { registry } = await createDBToolRegistry(env.DB, {
    isAuthenticated: !!userId,
    requiredTools: requiredToolNames,
  })
  if (!params.onDraft) registry.removeTool('draft_goal_change')
  // 追問帶著上一輪來源時不走 direct route：sub-agent 收不到 carry-over，指代會沒有對象
  const directSkill = params.carryOverContext
    ? null
    : skillResolver.findDirectRoute(query, !!userId, registry.getToolNames())

  if (directSkill && userId) {
    try {
      const models = await loadModelMap(env.DB)
      const tracker = new DefaultTokenTracker((await loadAgentConfig(env.DB)).usdToTwd)
      const cache = new KVAgentCache(env.CACHE, privateTurn(query, chatHistory))
      const toolCtx: ToolContext = {
        env,
        userId,
        locale: ctxLocale,
        models,
        langfuseTrace,
        tracker,
        cache,
        availableTools: [],
      }

      let subAgent: import('./sub-agents/types').SubAgent | null = null
      if (directSkill.slug === 'coaching') {
        subAgent = (await import('./sub-agents/coaching-agent')).coachingSubAgent
      } else if (directSkill.slug === 'recommend') {
        subAgent = (await import('./sub-agents/recommend-agent')).recommendSubAgent
      }

      if (subAgent) {
        const { prepareDirectSkill } = await import('./skills/loader')
        const directContext = await prepareDirectSkill(
          env.AGENT_STORAGE,
          directSkill.slug,
          subAgent.systemPrompt
        )
        subAgent = { ...subAgent, systemPrompt: directContext.prompt }
        // 子 agent 也要知道今天日期（行程、潮汐、目標都會用到相對日期）
        subAgent = {
          ...subAgent,
          systemPrompt: [subAgent.systemPrompt, buildTodayDirective(), languageDirective]
            .filter(Boolean)
            .join('\n\n'),
        }

        if (params.onProgress) {
          await params.onProgress({
            type: 'progress',
            id: subAgent.name,
            tool: subAgent.name,
            status: 'executing',
            input: { query },
          })
        }

        const subAgentStart = Date.now()
        const gathered = normalizeGatheredContext(await subAgent.gatherContext({ query }, toolCtx))

        if (params.onProgress) {
          await params.onProgress({
            type: 'progress',
            id: subAgent.name,
            tool: subAgent.name,
            status: 'done',
            output: truncateProgressOutput(gathered.context),
            is_error: false,
            duration_ms: Date.now() - subAgentStart,
          })
        }

        const gatherMs = Date.now() - subAgentStart
        const generationStart = Date.now()
        const result = await subAgent.synthesize(query, gathered.context, toolCtx)

        const llmDurationMs = Date.now() - generationStart
        const { answer: guarded, guard } = await runPostLoopGuards(
          result.answer,
          query,
          env,
          models
        )
        // 與 pipeline 一致：後處理注入站內路線連結與影片連結
        const aiSources = gathered.sources.map(toAISource)
        const finalAnswer = limitRouteRecommendations(
          injectRouteLinks(guarded, aiSources),
          query,
          aiSources
        )

        if (waitUntilCtx && userId && !privateTurn(query, chatHistory)) {
          env.requestMemoryExtraction?.()
        }

        const costSummary = tracker.getCostSummary()
        return {
          skillContext: directContext.trace,
          guard,
          turnTraces: [
            {
              turn: 1,
              llmDurationMs,
              provider: models.orchestrator.provider,
              model: models.orchestrator.model,
              usedFallback: false,
              tools: [
                {
                  name: subAgent.name,
                  durationMs: gatherMs,
                  resultCount: gathered.sources.length,
                  outcome: 'success',
                },
              ],
            },
          ],
          routing: { path: 'direct', skills: [directSkill.slug], tools: [subAgent.name], fallback },
          answer: finalAnswer,
          sources: gathered.sources
            .filter((s) => s.url)
            .map((s) => ({
              id: s.id,
              title: s.title,
              url: s.url as string,
              excerpt: s.excerpt,
              type: s.type,
              latestVideoUrl: s.latestVideoUrl,
            })),
          totalTokens: tracker.getTotalTokens(),
          turnCount: 1,
          toolCallCount: 1,
          perModelStats: tracker.getPerModelStats(),
          costUSD: costSummary.totalCostUSD,
          costTWD: costSummary.totalCostTWD,
        }
      }
    } catch (err) {
      fallback = 'direct'
      console.warn(
        `[agent] direct route to skill ${directSkill.slug} failed, falling through to agent loop:`,
        err
      )
    }
  }

  // 1. Load config + personalization + proactive context（並行）
  const personalizationPromise = userId
    ? Promise.all([getMemoriesSummary(userId, env.DB), getRecentAscents(userId, env.DB)])
    : Promise.resolve([null, []] as [string | null, Awaited<ReturnType<typeof getRecentAscents>>])

  const [models, agentCfg, [memorySummary, ascents], proactiveCtx, hookRecords] = await Promise.all(
    [
      loadModelMap(env.DB),
      loadAgentConfig(env.DB),
      personalizationPromise,
      gatherProactiveContext(env.DB, userId),
      loadHookRecords(env.DB),
    ]
  )

  // Build HookBus with DB-controlled enable/disable
  const hookBus = new HookBus()
  const builtinHooks = createBuiltinHooks({ env, userId, models, langfuseTrace, hookRecords })
  for (const hook of builtinHooks) {
    if (isHookEnabled(hookRecords, `builtin:${hook.name}`)) {
      hookBus.register(hook)
    }
  }

  // 2. Create provider + tracker + registry + context
  const orchestratorProvider = createProviderForConfig(models.orchestrator.provider, env)
  const tracker = new DefaultTokenTracker(agentCfg.usdToTwd)
  await registerMCPTools(
    env.DB,
    registry,
    env as unknown as Record<string, unknown>,
    requiredToolNames
  )
  const cache = new KVAgentCache(env.CACHE, privateTurn(query, chatHistory))
  const goalGrade =
    !params.carryOverContext && !chatHistory?.length ? singleGradeTarget(query) : undefined
  const gradeRequest = trackGradeRequest(goalGrade, uiLocale, params.onDraft)
  const toolCtx: ToolContext = {
    env,
    userId,
    locale: ctxLocale,
    models,
    langfuseTrace,
    tracker,
    cache,
    availableTools: registry.getToolNames(),
    onDraft: gradeRequest.onDraft,
    goalYearOnly: hasYearOnlyGoal(query),
    goalGrade,
    // 舊客戶端沒有請求識別時仍在同一輪去重，跨請求重送需由客戶端沿用原識別。
    draftOperations: params.onDraft
      ? { prefix: params.draftOperationPrefix ?? crypto.randomUUID(), seen: {} }
      : undefined,
  }

  // 3. Build personalized system prompt（工具說明動態生成，基於 skill bodies + ctx）
  const ascentContext = buildAscentContext(ascents)
  const abilityLevel = estimateAbilityLevel(ascents)
  const toolsSection = registry.toSystemPromptSection()
  // L2+L3: 載入 matched skills 的 SKILL.md body + resolve @reference()
  const { prompt: capabilitySection, trace: skillContext } =
    await skillResolver.prepareSkillContext(env.AGENT_STORAGE, matchedSkills)
  const baseSystemPrompt = buildPersonalizedSystemPrompt(
    memorySummary,
    ascentContext,
    abilityLevel,
    buildAgentBasePrompt(
      toolsSection,
      capabilitySection,
      params.formatRules,
      !params.carryOverContext &&
        registry.getToolNames().includes('draft_goal_change') &&
        !matchedSkills.some((skill) => skill.slug === 'recommend')
        ? query
        : undefined
    )
  )
  const proactiveSection = buildProactivePromptSection(proactiveCtx)
  const systemPrompt = [
    baseSystemPrompt,
    buildTodayDirective(),
    proactiveSection,
    params.carryOverContext ?? null,
    languageDirective,
  ]
    .filter(Boolean)
    .join('\n\n')

  // 5. Run agent loop
  // 連續失敗會移除工具，在第一輪執行前保留實際可用名單。
  const loadedTools = registry.getToolNames()
  // 目標工具可能被模型寫成純文字。保留串流模型路徑，只在防護檢查後送出回答。
  const deferGoalText = !!params.onToken && loadedTools.includes('draft_goal_change')
  const result = await runAgentLoop(
    {
      provider: orchestratorProvider,
      registry,
      ctx: toolCtx,
      gradeNotice: gradeRequest.notice,
      langfuseParent: langfuseTrace,
      createProvider: (providerName: string) =>
        createProviderForConfig(providerName as ProviderName, env),
    },
    {
      query,
      chatHistory,
      systemPrompt,
      maxTurns: agentCfg.maxTurns,
      tokenBudget: agentCfg.tokenBudget,
      stream: params.stream,
      onToken: deferGoalText ? async () => undefined : params.onToken,
      onTokenReset: deferGoalText ? undefined : params.onTokenReset,
      onProgress: params.onProgress,
      signal: params.signal,
    }
  )

  // 6. Output guards via HookBus（偵測 + 重生成邏輯都在 builtin:output_guard hook 中）
  const postLoopResult = await hookBus.runGates('post_loop', {
    answer: result.answer,
    fixedNotice: result.fixedNotice,
    query,
    models,
    env,
  })
  const guardedAnswer = postLoopResult.replacement ?? result.answer
  const guardTrace =
    summarizeGuard(postLoopResult, result.answer.length) ??
    (result.fixedNotice === 'empty_routes'
      ? { reason: 'empty_route_results', original_answer_length: result.replacedLength ?? 0 }
      : undefined)
  // 與 pipeline 一致：後處理注入站內路線連結與影片連結
  const aiSources = result.sources.map(toAISource)
  const finalAnswer = limitRouteRecommendations(
    injectRouteLinks(guardedAnswer, aiSources),
    query,
    aiSources
  )

  // 7. Async observers + tool stats（非同步，不擋回應）
  if (waitUntilCtx) {
    waitUntilCtx.waitUntil(
      hookBus.runObservers('post_response', {
        query,
        answer: finalAnswer,
        skipMemory:
          privateTurn(query, chatHistory) ||
          result.turnTraces?.some((turn) =>
            turn.tools.some((tool) => tool.name === 'draft_goal_change')
          ),
        userId,
        totalTokens: tracker.getTotalTokens(),
        judgeContext: result.sources
          .filter((source) => source.excerpt)
          .slice(0, 8)
          .map((source) => `${source.title}: ${source.excerpt}`)
          .join('\n')
          .slice(0, 2000),
      })
    )
    waitUntilCtx.waitUntil(updateToolStats(env.DB, tracker.getTurnRecords()))
    waitUntilCtx.waitUntil(hookBus.flushExecutions(env.DB))
    for (const skill of matchedSkills) {
      const outcome = result.toolCallCount > 0 ? 'used' : 'loaded_unused'
      waitUntilCtx.waitUntil(recordSkillInvocation(env.DB, skill.versionId, null, outcome))
    }
  }

  const costSummary = tracker.getCostSummary()
  return {
    skillContext,
    routing: {
      path: 'loop',
      skills: matchedSkills.map((skill) => skill.slug),
      tools: loadedTools,
      fallback,
    },
    answer: finalAnswer,
    sources: result.sources
      .filter((s) => s.url)
      .map((s) => ({
        id: s.id,
        title: s.title,
        url: s.url as string,
        excerpt: s.excerpt,
        type: s.type,
        latestVideoUrl: s.latestVideoUrl,
      })),
    totalTokens: tracker.getTotalTokens(),
    turnCount: result.turnCount,
    toolCallCount: result.toolCallCount,
    perModelStats: tracker.getPerModelStats(),
    turnTraces: result.turnTraces,
    costUSD: costSummary.totalCostUSD,
    costTWD: costSummary.totalCostTWD,
    ...(guardTrace ? { guard: guardTrace } : {}),
  }
}
