'use client'

import {
  Bot,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  Play,
  Power,
  RotateCcw,
  Zap,
} from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { useAIConfig, useAILogDetail, useUpdateAIConfig } from '@/lib/api/admin-ai'
import { askAI } from '@/lib/api/ai'

// =============================================
// 狀態面板
// =============================================

function StatusPanel() {
  const { data: config, isLoading } = useAIConfig()
  const { mutate: updateConfig, isPending } = useUpdateAIConfig()
  const [saved, setSaved] = useState(false)

  const isReact = config?.['rag_strategy'] === 'react'

  const toggle = useCallback(() => {
    const next = isReact ? 'baseline' : 'react'
    updateConfig(
      { rag_strategy: next },
      {
        onSuccess: () => {
          setSaved(true)
          setTimeout(() => setSaved(false), 2500)
        },
      }
    )
  }, [isReact, updateConfig])

  // 解析 orchestrator 模型
  let orchestratorModel = '@cf/meta/llama-4-scout-17b-16e-instruct'
  try {
    const models = JSON.parse(config?.['agent_models'] ?? '{}') as Record<
      string,
      { model?: string }
    >
    if (models.orchestrator?.model) orchestratorModel = models.orchestrator.model
  } catch {
    /* fallback */
  }

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-wb-20 bg-white px-5 py-4">
        <Loader2 className="h-4 w-4 animate-spin text-wb-40" />
        <span className="text-sm text-wb-50">載入設定中…</span>
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-wb-20 bg-white overflow-hidden">
      <div className="border-b border-wb-10 px-5 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Bot className="h-5 w-5 text-wb-60" />
          <div>
            <h2 className="text-sm font-semibold text-wb-100">Agent 狀態</h2>
            <p className="mt-0.5 text-xs text-wb-50">當前 RAG 策略設定</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {saved && (
            <span className="flex items-center gap-1.5 text-sm text-emerald-600">
              <CheckCircle className="h-4 w-4" />
              已套用
            </span>
          )}
          <button
            onClick={toggle}
            disabled={isPending}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50 ${
              isReact
                ? 'bg-red-50 border border-red-200 text-red-600 hover:bg-red-100'
                : 'bg-emerald-50 border border-emerald-200 text-emerald-700 hover:bg-emerald-100'
            }`}
          >
            {isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Power className="h-4 w-4" />
            )}
            {isReact ? '停用 Agent' : '啟用 Agent'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-4 divide-x divide-wb-10">
        <StatCell
          label="目前策略"
          value={config?.['rag_strategy'] ?? 'baseline'}
          accent={isReact ? 'emerald' : 'gray'}
        />
        <StatCell label="最大 Turn 數" value={config?.['agent_max_turns'] ?? '3'} mono />
        <StatCell label="Token 預算" value={config?.['agent_token_budget'] ?? '8000'} mono />
        <StatCell
          label="Orchestrator 模型"
          value={orchestratorModel.split('/').pop() ?? orchestratorModel}
          mono
          title={orchestratorModel}
        />
      </div>
    </div>
  )
}

function StatCell({
  label,
  value,
  accent,
  mono,
  title,
}: {
  label: string
  value: string
  accent?: 'emerald' | 'gray'
  mono?: boolean
  title?: string
}) {
  return (
    <div className="px-5 py-4">
      <p className="text-xs text-wb-50">{label}</p>
      <p
        className={`mt-1 text-sm font-semibold truncate ${
          accent === 'emerald'
            ? 'text-emerald-600'
            : accent === 'gray'
              ? 'text-wb-50'
              : 'text-wb-100'
        } ${mono ? 'font-mono' : ''}`}
        title={title}
      >
        {value}
      </p>
    </div>
  )
}

// =============================================
// 模型設定面板
// =============================================

const AGENT_MODEL_ROLES = [
  {
    key: 'orchestrator',
    label: 'Orchestrator',
    description: '主決策模型（tool selection）',
    category: 'text',
  },
  { key: 'hyde', label: 'HyDE / 改寫', description: '假設文件生成、查詢改寫', category: 'text' },
  { key: 'multiQuery', label: 'Multi-Query', description: '多查詢擴展', category: 'text' },
  { key: 'textToSql', label: 'Text-to-SQL', description: '自然語言轉 SQL', category: 'text' },
  {
    key: 'judge',
    label: 'Judge',
    description: '品質評估（應與 orchestrator 不同家族）',
    category: 'text',
  },
  { key: 'rerank', label: 'Reranker', description: '搜尋結果重排序', category: 'rerank' },
  {
    key: 'embedding',
    label: 'Embedding',
    description: '向量嵌入（語義搜尋）',
    category: 'embedding',
  },
] as const

const PIPELINE_MODEL_ROLES = [
  {
    key: 'llm_model',
    label: 'Pipeline 主 LLM',
    description: '回答生成（Pipeline 模式）',
    category: 'text',
  },
  {
    key: 'lightweight_model',
    label: '輕量模型',
    description: '分類、壓縮、Pipeline judge',
    category: 'text',
  },
  { key: 'simple_model', label: '簡單查詢模型', description: '簡單問題直接回答', category: 'text' },
] as const

const TEXT_MODELS = [
  '@cf/zai-org/glm-5.3-flash',
  '@cf/zai-org/glm-5.3',
  '@cf/zai-org/glm-5.2',
  '@cf/zai-org/glm-4.7-flash',
  '@cf/deepseek-ai/deepseek-v4-pro-0813',
  '@cf/deepseek-ai/deepseek-v4-flash-0731',
  '@cf/moonshotai/kimi-k2.7-code',
  '@cf/moonshotai/kimi-k2.6',
  '@cf/qwen/qwen3.8-27b',
  '@cf/qwen/qwen3-30b-a3b-fp8',
  '@cf/qwen/qwen2.5-coder-32b-instruct',
  '@cf/nvidia/nemotron-3-120b-a12b',
  '@cf/openai/gpt-oss-120b',
  '@cf/openai/gpt-oss-20b',
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/mistralai/mistral-small-3.1-24b-instruct',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
]

const RERANK_MODELS = ['@cf/baai/bge-reranker-v2-m3']

const EMBEDDING_MODELS = [
  '@cf/baai/bge-m3',
  '@cf/baai/bge-large-en-v1.5',
  '@cf/baai/bge-base-en-v1.5',
  '@cf/baai/bge-small-en-v1.5',
]

const MODEL_OPTIONS: Record<string, string[]> = {
  text: TEXT_MODELS,
  rerank: RERANK_MODELS,
  embedding: EMBEDDING_MODELS,
}

const AGENT_TEXT_PROVIDERS = [
  { value: 'workers-ai', label: 'Cloudflare Workers AI' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'google', label: 'Google Gemini' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'opencode', label: 'OpenCode Zen' },
]

function ModelSettingsPanel() {
  const { data: config, isLoading } = useAIConfig()
  const { mutate: updateConfig, isPending } = useUpdateAIConfig()
  const [expanded, setExpanded] = useState(false)
  const [saved, setSaved] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, { provider: string; model: string }>>({})

  const currentModels: Record<string, { model?: string; provider?: string }> = (() => {
    try {
      return JSON.parse(config?.['agent_models'] ?? '{}')
    } catch {
      return {}
    }
  })()

  const defaults: Record<string, string> = {
    orchestrator: '@cf/zai-org/glm-5.3-flash',
    hyde: '@cf/zai-org/glm-4.7-flash',
    multiQuery: '@cf/zai-org/glm-4.7-flash',
    textToSql: '@cf/zai-org/glm-4.7-flash',
    judge: '@cf/qwen/qwen3-30b-a3b-fp8',
    rerank: '@cf/baai/bge-reranker-v2-m3',
    embedding: '@cf/baai/bge-m3',
    llm_model: '@cf/zai-org/glm-5.3-flash',
    lightweight_model: '@cf/zai-org/glm-4.7-flash',
    simple_model: '@cf/zai-org/glm-4.7-flash',
  }

  const handleAgentModelChange = useCallback(
    (roleKey: string, model: string, provider?: string) => {
      const updated = {
        ...currentModels,
        [roleKey]: {
          ...currentModels[roleKey],
          model,
          ...(provider ? { provider } : {}),
        },
      }
      updateConfig(
        { agent_models: JSON.stringify(updated) },
        {
          onSuccess: () => {
            setSaved(true)
            setTimeout(() => setSaved(false), 2500)
          },
        }
      )
    },
    [currentModels, updateConfig]
  )

  const handlePipelineModelChange = useCallback(
    (key: string, model: string) => {
      updateConfig(
        { [key]: model },
        {
          onSuccess: () => {
            setSaved(true)
            setTimeout(() => setSaved(false), 2500)
          },
        }
      )
    },
    [updateConfig]
  )

  if (isLoading) return null

  return (
    <div className="rounded-xl border border-wb-20 bg-white overflow-hidden">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center justify-between px-5 py-4 hover:bg-wb-05 transition-colors"
      >
        <div className="flex items-center gap-3">
          <Zap className="h-5 w-5 text-wb-60" />
          <div className="text-left">
            <h2 className="text-sm font-semibold text-wb-100">模型設定</h2>
            <p className="mt-0.5 text-xs text-wb-50">每個 Agent 角色可獨立選擇模型</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {saved && (
            <span className="flex items-center gap-1.5 text-sm text-emerald-600">
              <CheckCircle className="h-4 w-4" />
              已儲存
            </span>
          )}
          {expanded ? (
            <ChevronDown className="h-4 w-4 text-wb-40" />
          ) : (
            <ChevronRight className="h-4 w-4 text-wb-40" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-wb-10">
          <div className="px-5 py-2 bg-wb-05">
            <p className="text-xs font-semibold text-wb-60 uppercase tracking-wide">Agent 模式</p>
          </div>
          <div className="divide-y divide-wb-10">
            {AGENT_MODEL_ROLES.map(({ key, label, description, category }) => {
              const current = currentModels[key]?.model ?? defaults[key] ?? ''
              const options = MODEL_OPTIONS[category] ?? TEXT_MODELS
              if (key === 'orchestrator' || key === 'hyde' || key === 'judge') {
                const providers =
                  key === 'judge'
                    ? [
                        AGENT_TEXT_PROVIDERS[0],
                        { value: 'opencode-go', label: 'OpenCode Go (Decision)' },
                      ]
                    : AGENT_TEXT_PROVIDERS
                const configuredProvider = currentModels[key]?.provider ?? 'workers-ai'
                const normalizedProvider =
                  configuredProvider === 'cloudflare' ? 'workers-ai' : configuredProvider
                const supported = providers.some((p) => p.value === normalizedProvider)
                const configured = {
                  provider: supported ? normalizedProvider : 'workers-ai',
                  model: supported ? current : defaults[key],
                }
                const draft = drafts[key] ?? configured
                const cloudflare = draft.provider === 'workers-ai'
                const setDraft = (value: { provider: string; model: string }) =>
                  setDrafts((previous) => ({ ...previous, [key]: value }))
                return (
                  <div
                    key={key}
                    className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="text-sm font-medium text-wb-100">{label}</p>
                      <p className="text-xs text-wb-50">{description}</p>
                      {!supported && (
                        <p className="text-xs text-wb-60">原供應商已不支援，請儲存新的模型設定。</p>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <select
                        aria-label={label + ' 供應商'}
                        value={draft.provider}
                        disabled={isPending}
                        onChange={(e) =>
                          setDraft({
                            provider: e.target.value,
                            model:
                              e.target.value === 'workers-ai'
                                ? defaults[key]
                                : e.target.value === 'opencode-go'
                                  ? 'jev-1.14'
                                  : '',
                          })
                        }
                        className="rounded-lg border border-wb-20 bg-white px-3 py-1.5 text-xs text-wb-80"
                      >
                        {providers.map((provider) => (
                          <option key={provider.value} value={provider.value}>
                            {provider.label}
                          </option>
                        ))}
                      </select>
                      {cloudflare ? (
                        <select
                          aria-label={label + ' 模型'}
                          value={draft.model}
                          disabled={isPending}
                          onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                          className="max-w-full rounded-lg border border-wb-20 bg-white px-3 py-1.5 text-xs font-mono text-wb-80"
                        >
                          {[...new Set([...options, draft.model])].map((model) => (
                            <option key={model} value={model}>
                              {model.split('/').pop()}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          aria-label={label + ' 模型 ID'}
                          placeholder="模型 ID"
                          value={draft.model}
                          disabled={isPending}
                          onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                          className="min-w-0 max-w-full rounded-lg border border-wb-20 bg-white px-3 py-1.5 text-xs font-mono text-wb-80"
                        />
                      )}
                      <button
                        type="button"
                        disabled={
                          isPending ||
                          !draft.model.trim() ||
                          (supported &&
                            draft.provider === configured.provider &&
                            draft.model.trim() === configured.model)
                        }
                        onClick={() =>
                          handleAgentModelChange(key, draft.model.trim(), draft.provider)
                        }
                        className="rounded-lg border border-wb-20 px-3 py-1.5 text-xs text-wb-80 disabled:opacity-50"
                      >
                        儲存
                      </button>
                    </div>
                  </div>
                )
              }
              return (
                <div key={key} className="flex items-center justify-between px-5 py-3">
                  <div>
                    <p className="text-sm font-medium text-wb-100">{label}</p>
                    <p className="text-xs text-wb-50">{description}</p>
                  </div>
                  <select
                    value={current}
                    onChange={(e) => handleAgentModelChange(key, e.target.value)}
                    disabled={isPending}
                    className="rounded-lg border border-wb-20 bg-white px-3 py-1.5 text-xs font-mono text-wb-80 disabled:opacity-50"
                  >
                    {options.map((m) => (
                      <option key={m} value={m}>
                        {m.split('/').pop()}
                      </option>
                    ))}
                  </select>
                </div>
              )
            })}
          </div>
          <div className="px-5 py-2 bg-wb-05 border-t border-wb-10">
            <p className="text-xs font-semibold text-wb-60 uppercase tracking-wide">
              Pipeline 模式
            </p>
          </div>
          <div className="divide-y divide-wb-10">
            {PIPELINE_MODEL_ROLES.map(({ key, label, description, category }) => {
              const current = (config?.[key] as string) ?? defaults[key] ?? ''
              const options = MODEL_OPTIONS[category] ?? TEXT_MODELS
              return (
                <div key={key} className="flex items-center justify-between px-5 py-3">
                  <div>
                    <p className="text-sm font-medium text-wb-100">{label}</p>
                    <p className="text-xs text-wb-50">{description}</p>
                  </div>
                  <select
                    value={current}
                    onChange={(e) => handlePipelineModelChange(key, e.target.value)}
                    disabled={isPending}
                    className="rounded-lg border border-wb-20 bg-white px-3 py-1.5 text-xs font-mono text-wb-80 disabled:opacity-50"
                  >
                    {options.map((m) => (
                      <option key={m} value={m}>
                        {m.split('/').pop()}
                      </option>
                    ))}
                  </select>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

// =============================================
// React Trace 顯示
// =============================================

interface ReactTraceProps {
  logId: string
}

function ReactTrace({ logId }: ReactTraceProps) {
  const { data: log, isLoading } = useAILogDetail(logId)
  const [expanded, setExpanded] = useState(true)

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-wb-50">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        載入 trace…
      </div>
    )
  }

  const pt = log?.pipeline_trace
  const isReact = pt?.strategy === 'react'
  const strategy = pt?.strategy ?? log?.pipeline?.query_parsing?.query_type ?? '—'

  return (
    <div className="rounded-xl border border-wb-20 bg-white overflow-hidden">
      <button
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between px-5 py-3 hover:bg-wb-05 transition-colors"
      >
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-wb-50" />
          <span className="text-sm font-medium text-wb-80">執行 Trace</span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
              isReact ? 'bg-emerald-100 text-emerald-700' : 'bg-wb-10 text-wb-60'
            }`}
          >
            {strategy}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={`/admin/ai/logs/${logId}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-1 text-xs text-wb-50 hover:text-wb-80 transition-colors"
          >
            完整日誌
            <ExternalLink className="h-3 w-3" />
          </a>
          {expanded ? (
            <ChevronDown className="h-4 w-4 text-wb-40" />
          ) : (
            <ChevronRight className="h-4 w-4 text-wb-40" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-wb-10 px-5 py-4 space-y-4">
          {isReact ? (
            <>
              {/* ReAct 核心指標 */}
              <div className="grid grid-cols-3 gap-3">
                <TraceMetric
                  label="Turn 數"
                  value={String(pt?.turn_count ?? '—')}
                  desc="orchestrator 呼叫次數"
                />
                <TraceMetric
                  label="Tool 呼叫"
                  value={String(pt?.tool_call_count ?? '—')}
                  desc="工具執行次數"
                />
                <TraceMetric
                  label="總延遲"
                  value={log?.latency?.total_ms ? `${log.latency.total_ms}ms` : '—'}
                  desc="end-to-end"
                />
              </div>

              {/* Per Model Stats */}
              {pt?.per_model_stats && pt.per_model_stats.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-medium text-wb-60">各模型用量</p>
                  <div className="rounded-lg border border-wb-15 overflow-hidden">
                    <div className="grid grid-cols-[1fr_80px_80px_90px_90px] gap-0 bg-wb-05 px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-wb-50">
                      <span>模型</span>
                      <span className="text-right">Input</span>
                      <span className="text-right">Output</span>
                      <span className="text-right">USD</span>
                      <span className="text-right">TWD</span>
                    </div>
                    <div className="divide-y divide-wb-10">
                      {pt.per_model_stats.map((s, i) => (
                        <div
                          key={i}
                          className="grid grid-cols-[1fr_80px_80px_90px_90px] gap-0 px-4 py-2.5 text-xs items-center"
                        >
                          <div>
                            <p className="font-mono text-wb-80 truncate" title={s.model}>
                              {s.model.split('/').pop() ?? s.model}
                            </p>
                            <p className="text-[10px] text-wb-40">{s.provider}</p>
                          </div>
                          <span className="text-right font-mono text-wb-70">
                            {(s.inputTokens ?? s.prompt_tokens ?? 0).toLocaleString()}
                          </span>
                          <span className="text-right font-mono text-wb-70">
                            {(s.outputTokens ?? s.completion_tokens ?? 0).toLocaleString()}
                          </span>
                          <span className="text-right font-mono text-wb-70">
                            ${(s.cost_usd ?? 0).toFixed(6)}
                          </span>
                          <span className="text-right font-mono text-wb-70">
                            NT${(s.cost_twd ?? 0).toFixed(4)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            // 非 react 策略
            <div className="grid grid-cols-3 gap-3">
              <TraceMetric
                label="查詢類型"
                value={log?.pipeline?.query_parsing?.query_type ?? '—'}
                desc="query type"
              />
              <TraceMetric
                label="Token"
                value={log?.pipeline?.generation?.token_count?.toLocaleString() ?? '—'}
                desc="total tokens"
              />
              <TraceMetric
                label="延遲"
                value={log?.latency?.total_ms ? `${log.latency.total_ms}ms` : '—'}
                desc="end-to-end"
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function TraceMetric({ label, value, desc }: { label: string; value: string; desc: string }) {
  return (
    <div className="rounded-lg border border-wb-10 bg-wb-05 px-4 py-3">
      <p className="text-xs text-wb-50">{label}</p>
      <p className="mt-1 text-base font-bold font-mono text-wb-100">{value}</p>
      <p className="mt-0.5 text-[10px] text-wb-40">{desc}</p>
    </div>
  )
}

// =============================================
// 測試查詢面板
// =============================================

interface QueryResult {
  answer: string
  logId: string | null
}

function TestQueryPanel() {
  const [query, setQuery] = useState('')
  const [isRunning, setIsRunning] = useState(false)
  const [result, setResult] = useState<QueryResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const handleRun = useCallback(async () => {
    if (!query.trim() || isRunning) return
    setIsRunning(true)
    setResult(null)
    setError(null)

    try {
      const res = await askAI({ query: query.trim(), no_cache: true })
      setResult({
        answer: res.answer,
        logId: res.query_id ?? null,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : '查詢失敗，請稍後再試')
    } finally {
      setIsRunning(false)
    }
  }, [query, isRunning])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      void handleRun()
    }
  }

  const handleReset = () => {
    setQuery('')
    setResult(null)
    setError(null)
    textareaRef.current?.focus()
  }

  return (
    <div className="space-y-4">
      {/* 輸入區 */}
      <div className="rounded-xl border border-wb-20 bg-white overflow-hidden">
        <div className="border-b border-wb-10 px-5 py-4">
          <h2 className="text-sm font-semibold text-wb-100">測試查詢</h2>
          <p className="mt-0.5 text-xs text-wb-50">
            以管理員身份直接呼叫 AI 問答 API，不受配額限制。按 ⌘Enter 送出。
          </p>
        </div>
        <div className="px-5 py-4 space-y-3">
          <textarea
            ref={textareaRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="例如：台灣有哪些適合初學者的攀岩路線？"
            rows={3}
            className="w-full rounded-lg border border-wb-20 bg-white px-3 py-2.5 text-sm text-wb-100 placeholder:text-wb-40 outline-hidden focus:border-wb-50 focus:ring-1 focus:ring-wb-50 transition-colors resize-none"
          />
          <div className="flex items-center justify-between">
            <p className="text-xs text-wb-40">{query.length > 0 && `${query.length} 字元`}</p>
            <div className="flex items-center gap-2">
              {(result || error) && (
                <button
                  onClick={handleReset}
                  className="flex items-center gap-1.5 rounded-lg border border-wb-20 px-3 py-2 text-sm text-wb-60 hover:bg-wb-05 transition-colors"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  重置
                </button>
              )}
              <button
                onClick={handleRun}
                disabled={!query.trim() || isRunning}
                className="flex items-center gap-2 rounded-xl bg-wb-100 px-5 py-2 text-sm font-medium text-white hover:bg-wb-90 disabled:opacity-40 transition-colors"
              >
                {isRunning ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                {isRunning ? '執行中…' : '執行查詢'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 錯誤 */}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-5 py-4">
          <p className="text-sm font-medium text-red-700">查詢失敗</p>
          <p className="mt-1 text-xs text-red-600">{error}</p>
        </div>
      )}

      {/* 結果 */}
      {result && (
        <div className="space-y-4">
          {/* 回答 */}
          <div className="rounded-xl border border-wb-20 bg-white overflow-hidden">
            <div className="border-b border-wb-10 px-5 py-3 flex items-center gap-2">
              <Bot className="h-4 w-4 text-wb-50" />
              <span className="text-sm font-medium text-wb-80">回答</span>
            </div>
            <div className="px-5 py-4">
              <p className="whitespace-pre-wrap text-sm text-wb-90 leading-relaxed">
                {result.answer}
              </p>
            </div>
          </div>

          {/* Trace */}
          {result.logId && <ReactTrace logId={result.logId} />}
        </div>
      )}
    </div>
  )
}

// =============================================
// Main Page
// =============================================

export default function AgentPage() {
  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-xl font-bold text-wb-100">Agent</h1>
        <p className="mt-1 text-sm text-wb-60">啟用 / 停用 Agent 策略，並在此直接測試查詢效果</p>
      </div>

      <StatusPanel />
      <ModelSettingsPanel />
      <TestQueryPanel />
    </div>
  )
}
