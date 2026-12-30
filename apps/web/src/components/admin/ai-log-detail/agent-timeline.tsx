'use client'

import { Bot, ChevronDown, ChevronRight, Clock, Cpu, Database, Search, Wrench } from 'lucide-react'
import { useState } from 'react'
import type { AILogDetail } from '@/lib/api/admin-ai'
import { KVRow, TraceBadge } from './shared'

type TurnTrace = NonNullable<NonNullable<AILogDetail['pipeline_trace']>['turn_traces']>[number]
type ToolCallData = TurnTrace['tools'][number]

const TOOL_LABELS: Record<string, string> = {
  search_routes: '搜尋路線',
  search_crags: '搜尋岩場',
  sql_query: 'SQL 查詢',
  weather: '天氣查詢',
  'crag-info': '岩場資訊',
  'user-profile': '用戶資料',
  memory: '記憶查詢',
  goals: '目標查詢',
  list_goals: '查詢目標',
  draft_goal_change: '起草攀岩目標',
  redacted: '工具名稱已隱藏',
  coaching: '教練分析',
  recommend: '路線推薦',
}

const TOOL_ICONS: Record<string, React.ReactNode> = {
  search_routes: <Search className="h-3.5 w-3.5" />,
  search_crags: <Search className="h-3.5 w-3.5" />,
  sql_query: <Database className="h-3.5 w-3.5" />,
  weather: <Cpu className="h-3.5 w-3.5" />,
}

function ToolTraceDetail({ tool }: { tool: ToolCallData }) {
  const trace = tool.trace
  if (!trace) {
    return <p className="text-[11px] text-wb-40">無工具內部追蹤資料</p>
  }

  return (
    <div className="space-y-3">
      {trace.embedding && (
        <div className="space-y-1">
          <p className="text-[11px] font-medium text-violet-600">向量嵌入</p>
          <div className="rounded border border-violet-100 bg-violet-50/30 px-3 py-2">
            <KVRow label="耗時" value={`${trace.embedding.duration_ms} ms`} />
          </div>
        </div>
      )}

      {trace.filter && Object.keys(trace.filter).length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] font-medium text-blue-600">Metadata Filter</p>
          <div className="flex flex-wrap gap-1">
            {Object.entries(trace.filter).map(([k, v]) => (
              <span
                key={k}
                className="rounded border border-wb-10 bg-wb-3 px-1.5 py-0.5 text-[10px] text-wb-60 font-mono"
              >
                {k}: {JSON.stringify(v)}
              </span>
            ))}
          </div>
        </div>
      )}

      {trace.retrieval && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-emerald-600">混合搜尋</p>
          <div className="rounded border border-emerald-100 bg-emerald-50/30 px-3 py-2 space-y-1.5">
            {trace.retrieval.retrieval_method && (
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-wb-40">模式</span>
                <TraceBadge text={trace.retrieval.retrieval_method} color="emerald" />
              </div>
            )}
            <div className="flex flex-wrap gap-3 text-[11px]">
              <span className="text-wb-50">
                路徑: <span className="font-mono text-wb-80">{trace.retrieval.paths.length}</span>
              </span>
              {trace.retrieval.rrf && (
                <>
                  <span className="text-wb-50">
                    RRF 合併:{' '}
                    <span className="font-mono text-wb-80">{trace.retrieval.rrf.merged_count}</span>
                  </span>
                  <span className="text-wb-50">
                    通過門檻:{' '}
                    <span className="font-mono text-wb-80">
                      {trace.retrieval.rrf.after_threshold_count}
                    </span>
                  </span>
                </>
              )}
              <span className="text-wb-50">
                最終候選:{' '}
                <span className="font-mono text-wb-80">
                  {trace.retrieval.candidates_after_filter}
                </span>
              </span>
            </div>

            {trace.retrieval.path_counts && (
              <div className="space-y-1 mt-1">
                {Object.entries(trace.retrieval.path_counts).map(([path, count]) => {
                  const pathLabel =
                    path === 'query_vec'
                      ? 'Query Vec'
                      : path === 'hyde_vec'
                        ? 'HyDE Vec'
                        : path === 'bm25'
                          ? 'BM25'
                          : path
                  const color =
                    path === 'query_vec'
                      ? 'blue'
                      : path === 'hyde_vec'
                        ? 'violet'
                        : path === 'bm25'
                          ? 'emerald'
                          : ('default' as const)
                  const docs = trace.retrieval?.path_results?.[path]
                  return (
                    <div key={path} className="flex items-center gap-2">
                      <TraceBadge text={pathLabel} color={color} />
                      <span className="text-[11px] font-mono tabular-nums text-wb-70">
                        {count} 筆
                      </span>
                      {docs && docs.length > 0 && (
                        <span className="text-[10px] text-wb-40">
                          top: {docs[0].score.toFixed(3)}
                          {docs[0].name ? ` (${docs[0].name})` : ''}
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {trace.retrieval.crag_fallback && (
              <div className="mt-1 rounded border border-amber-200 bg-amber-50/50 px-2 py-1">
                <span className="text-[10px] text-amber-700 font-medium">CRAG Fallback 觸發</span>
                {trace.retrieval.crag_fallback_detail && (
                  <span className="text-[10px] text-amber-600 ml-2">
                    {trace.retrieval.crag_fallback_detail.trigger_reason}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {trace.text_to_sql && (
        <div className="space-y-1">
          <p className="text-[11px] font-medium text-blue-600">Text-to-SQL</p>
          <div className="rounded border border-blue-100 bg-blue-50/30 px-3 py-2 space-y-1">
            {trace.text_to_sql.template && (
              <KVRow label="Template" value={trace.text_to_sql.template} />
            )}
            {trace.text_to_sql.params && Object.keys(trace.text_to_sql.params).length > 0 && (
              <KVRow
                label="參數"
                value={
                  <span className="font-mono text-[10px]">
                    {JSON.stringify(trace.text_to_sql.params)}
                  </span>
                }
              />
            )}
            {trace.text_to_sql.row_count != null && (
              <KVRow label="結果" value={`${trace.text_to_sql.row_count} 筆`} />
            )}
            {trace.text_to_sql.query_ms != null && (
              <KVRow label="耗時" value={`${trace.text_to_sql.query_ms} ms`} />
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function ToolCard({ tool }: { tool: ToolCallData }) {
  const [expanded, setExpanded] = useState(false)
  const hasTrace = !!tool.trace && Object.keys(tool.trace).length > 0
  const canExpand = hasTrace

  return (
    <div className="rounded-lg border border-wb-10 overflow-hidden">
      <button
        onClick={() => canExpand && setExpanded(!expanded)}
        className={`flex flex-wrap items-center gap-2 w-full px-3 py-2 text-left ${canExpand ? 'cursor-pointer hover:bg-wb-5' : 'cursor-default'} bg-wb-3`}
      >
        <span className="text-violet-500">
          {TOOL_ICONS[tool.name] ?? <Wrench className="h-3.5 w-3.5" />}
        </span>
        <span className="text-[12px] font-medium text-wb-80">
          {TOOL_LABELS[tool.name] ?? tool.name}
        </span>
        {tool.outcome === 'success' && <TraceBadge text="成功" color="emerald" />}
        {tool.outcome === 'error' && <TraceBadge text="失敗" color="red" />}
        {tool.outcome === 'rejected' && <TraceBadge text="已拒絕" color="amber" />}
        {tool.cacheHit && <TraceBadge text="快取" color="blue" />}
        <span className="rounded border border-wb-15 bg-wb-5 px-1.5 py-0.5 text-[10px] tabular-nums text-wb-60">
          {tool.durationMs} ms
        </span>
        {tool.resultCount != null && (
          <span className="rounded border border-wb-15 bg-wb-5 px-1.5 py-0.5 text-[10px] tabular-nums text-wb-60">
            {tool.resultCount} 筆
          </span>
        )}
        {canExpand && (
          <span className="ml-auto text-wb-40">
            {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          </span>
        )}
      </button>
      {expanded && (
        <div className="border-t border-wb-10 px-3 py-3 bg-white">
          <ToolTraceDetail tool={tool} />
        </div>
      )}
    </div>
  )
}

function TurnCard({ turn, isLast }: { turn: TurnTrace; isLast: boolean }) {
  const hasTools = turn.tools.length > 0
  const isFinalAnswer = !hasTools
  const totalTurnMs = turn.llmDurationMs + turn.tools.reduce((s, t) => s + t.durationMs, 0)

  return (
    <div className="flex gap-3">
      {/* Timeline connector */}
      <div className="flex flex-col items-center">
        <div
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 mt-2 ${
            isFinalAnswer ? 'border-violet-300 bg-violet-50' : 'border-wb-30 bg-white'
          }`}
        >
          {isFinalAnswer ? (
            <Bot className="h-4 w-4 text-violet-500" />
          ) : (
            <Wrench className="h-4 w-4 text-wb-70" />
          )}
        </div>
        {!isLast && <div className="w-px flex-1 my-1 bg-wb-20" style={{ minHeight: 16 }} />}
      </div>

      {/* Content */}
      <div className="flex-1 pb-4 pt-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-wb-90">第 {turn.turn} 輪</span>
          {isFinalAnswer ? (
            <TraceBadge text="生成回答" color="violet" />
          ) : (
            <TraceBadge text={`${turn.tools.length} 工具`} color="emerald" />
          )}
          <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] tabular-nums text-blue-700">
            LLM {turn.llmDurationMs} ms
          </span>
          {hasTools && (
            <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] tabular-nums text-emerald-700">
              工具 {turn.tools.reduce((s, t) => s + t.durationMs, 0)} ms
            </span>
          )}
          <span className="rounded border border-wb-15 bg-wb-5 px-1.5 py-0.5 text-[10px] tabular-nums text-wb-60">
            合計 {totalTurnMs} ms
          </span>
        </div>
        <p className="mt-0.5 text-[11px] font-mono text-wb-70">
          {turn.model === 'redacted' ? '模型名稱已隱藏' : turn.model.split('/').pop()}
          {turn.usedFallback && <span className="ml-2 text-amber-600">(fallback)</span>}
        </p>

        {hasTools && (
          <div className="mt-2 space-y-1.5">
            {turn.tools.map((tool, i) => (
              <ToolCard key={`${tool.name}-${i}`} tool={tool} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function AgentWaterfallChart({
  turnTraces,
  totalMs,
}: {
  turnTraces: TurnTrace[]
  totalMs: number
}) {
  if (totalMs <= 0) return null

  return (
    <div className="rounded-xl border border-wb-20 bg-white p-5">
      <h2 className="mb-4 text-sm font-semibold text-wb-100">延遲分解</h2>

      {/* Stacked bar */}
      <div className="mb-3 flex h-4 w-full overflow-hidden rounded-full bg-wb-10">
        {turnTraces.map((t) => {
          const toolMs = t.tools.reduce((s, tool) => s + tool.durationMs, 0)
          return (
            <div
              key={t.turn}
              className="flex"
              style={{ width: `${((t.llmDurationMs + toolMs) / totalMs) * 100}%` }}
            >
              <div
                className="bg-blue-400"
                style={{
                  width:
                    toolMs + t.llmDurationMs > 0
                      ? `${(t.llmDurationMs / (t.llmDurationMs + toolMs)) * 100}%`
                      : '0%',
                }}
                title={`Turn ${t.turn} LLM: ${t.llmDurationMs} ms`}
              />
              {toolMs > 0 && (
                <div
                  className="bg-emerald-400"
                  style={{ width: `${(toolMs / (t.llmDurationMs + toolMs)) * 100}%` }}
                  title={`Turn ${t.turn} 工具: ${toolMs} ms`}
                />
              )}
            </div>
          )
        })}
      </div>

      {/* Per-turn breakdown */}
      <div className="space-y-1.5">
        {turnTraces.map((t) => {
          const toolMs = t.tools.reduce((s, tool) => s + tool.durationMs, 0)
          const turnTotal = t.llmDurationMs + toolMs
          return (
            <div key={t.turn} className="flex items-center gap-2 text-xs">
              <span className="w-16 shrink-0 text-wb-70">第 {t.turn} 輪</span>
              <div className="flex-1 flex h-2.5 rounded-full bg-wb-10 overflow-hidden">
                <div
                  className="bg-blue-400 rounded-l-full"
                  style={{ width: `${totalMs > 0 ? (t.llmDurationMs / totalMs) * 100 : 0}%` }}
                />
                {toolMs > 0 && (
                  <div
                    className="bg-emerald-400"
                    style={{ width: `${totalMs > 0 ? (toolMs / totalMs) * 100 : 0}%` }}
                  />
                )}
              </div>
              <span className="w-20 shrink-0 text-right font-mono tabular-nums text-wb-70">
                {turnTotal} ms
              </span>
            </div>
          )
        })}
      </div>

      {/* Legend */}
      <div className="mt-3 flex flex-wrap gap-4">
        <div className="flex items-center gap-1.5">
          <div className="h-2.5 w-2.5 rounded-sm bg-blue-400" />
          <span className="text-xs text-wb-60">LLM</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="h-2.5 w-2.5 rounded-sm bg-emerald-400" />
          <span className="text-xs text-wb-60">工具</span>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5 text-wb-50" />
          <span className="text-xs text-wb-60">總計</span>
          <span className="text-xs font-semibold tabular-nums text-wb-100">{totalMs} ms</span>
        </div>
      </div>
    </div>
  )
}

export function AgentCostCard({ pipelineTrace }: { pipelineTrace: AILogDetail['pipeline_trace'] }) {
  const stats = pipelineTrace?.per_model_stats
  if (!stats || stats.length === 0) return null

  const totalInput = stats.reduce((s, m) => s + (m.inputTokens ?? m.prompt_tokens ?? 0), 0)
  const totalOutput = stats.reduce((s, m) => s + (m.outputTokens ?? m.completion_tokens ?? 0), 0)
  const totalCalls = stats.reduce((s, m) => s + (m.calls ?? 1), 0)

  return (
    <div className="rounded-xl border border-wb-20 bg-white overflow-hidden">
      <div className="border-b border-wb-10 px-5 py-4">
        <h2 className="text-sm font-semibold text-wb-100">Token 統計</h2>
        {(pipelineTrace?.cost_usd != null || pipelineTrace?.cost_twd != null) && (
          <p className="mt-0.5 text-xs text-wb-50">
            {pipelineTrace.cost_usd != null && `$${pipelineTrace.cost_usd.toFixed(6)} USD`}
            {pipelineTrace.cost_twd != null && ` ≈ NT$${pipelineTrace.cost_twd.toFixed(4)}`}
          </p>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-wb-10 bg-wb-05">
              <th className="px-4 py-2 text-left font-semibold text-wb-60">Provider</th>
              <th className="px-4 py-2 text-left font-semibold text-wb-60">Model</th>
              <th className="px-3 py-2 text-right font-semibold text-wb-60">Input</th>
              <th className="px-3 py-2 text-right font-semibold text-wb-60">Output</th>
              <th className="px-3 py-2 text-right font-semibold text-wb-60">Calls</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-wb-10">
            {stats.map((m, i) => (
              <tr key={i} className="hover:bg-wb-05">
                <td className="px-4 py-2 text-wb-60">{m.provider}</td>
                <td className="px-4 py-2 font-mono text-wb-70">
                  {m.model.split('/').pop()}
                  {m.cost_usd != null && <div>${m.cost_usd.toFixed(6)} USD</div>}
                  {m.cost_twd != null && <div>NT${m.cost_twd.toFixed(4)}</div>}
                </td>
                <td className="px-3 py-2 text-right font-mono text-wb-70">
                  {(m.inputTokens ?? m.prompt_tokens ?? 0).toLocaleString()}
                </td>
                <td className="px-3 py-2 text-right font-mono text-wb-70">
                  {(m.outputTokens ?? m.completion_tokens ?? 0).toLocaleString()}
                </td>
                <td className="px-3 py-2 text-right font-mono text-wb-70">{m.calls ?? 1}</td>
              </tr>
            ))}
            <tr className="bg-wb-05 font-semibold border-t-2 border-wb-20">
              <td className="px-4 py-2.5 text-wb-80" colSpan={2}>
                合計
              </td>
              <td className="px-3 py-2.5 text-right font-mono text-wb-80">
                {totalInput.toLocaleString()}
              </td>
              <td className="px-3 py-2.5 text-right font-mono text-wb-80">
                {totalOutput.toLocaleString()}
              </td>
              <td className="px-3 py-2.5 text-right font-mono text-wb-80">{totalCalls}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function AgentTimeline({
  turnTraces,
  latency,
  pipelineTrace,
}: {
  turnTraces: TurnTrace[]
  latency: AILogDetail['latency']
  pipelineTrace: AILogDetail['pipeline_trace']
}) {
  const totalMs = latency?.total_ms ?? 0

  return (
    <div className="space-y-6">
      {/* Agent cost */}
      <AgentCostCard pipelineTrace={pipelineTrace} />

      {/* Turn timeline */}
      <div className="rounded-xl border border-wb-20 bg-white p-5">
        <div className="flex items-center gap-2 mb-1">
          <h2 className="text-sm font-semibold text-wb-100">Agent 流程</h2>
          <span className="rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-600">
            {turnTraces.length} 輪
          </span>
        </div>
        <p className="mb-4 text-xs text-wb-70">
          {pipelineTrace?.redacted
            ? '已隱藏私密內容，僅顯示處理結果和耗時。'
            : '每輪包含模型呼叫和工具執行。有搜尋或查詢明細的工具可展開。'}
        </p>
        <div className="space-y-0">
          {turnTraces.map((turn, idx) => (
            <TurnCard key={turn.turn} turn={turn} isLast={idx === turnTraces.length - 1} />
          ))}
        </div>
      </div>

      {/* Waterfall chart */}
      <AgentWaterfallChart turnTraces={turnTraces} totalMs={totalMs} />
    </div>
  )
}

const guardLabels = new Map([
  ['too_short', '回答過短'],
  ['tool_call_leak', '回答含工具呼叫'],
  ['thinking_leak', '回答含推理內容'],
  ['repetition', '回答重複'],
  ['replaced', '已替換回答'],
  ['denied', '已攔截回答'],
  ['weight_guard', '體重建議'],
  ['medical_claims_guard', '醫療宣稱'],
  ['campus', '年齡限制'],
  ['rope_procedure_guard', '繩索操作步驟'],
  ['gear_safety_guard', '裝備安全判定'],
  ['empty_route_results', '未查到路線'],
])
type DraftHistory = NonNullable<NonNullable<AILogDetail['pipeline_trace']>['draft_history']>[number]
const statusLabels = new Map([
  ['confirmed', '已確認'],
  ['undone', '已復原'],
  ['discarded', '已捨棄'],
  ['pending', '待確認'],
])
const actionLabels = new Map([
  ['create', '新增目標'],
  ['progress', '更新進度'],
  ['achieve', '標記達成'],
])
const createFields = new Map([
  ['goal_type', '目標類型'],
  ['title', '目標名稱'],
  ['target', '目標值'],
  ['notes', '備註'],
  ['target_date', '目標日期'],
])
const progressFields = new Map([['current_value', '目前進度']])
const taipeiTime = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

function editText(row: DraftHistory) {
  const summary = row.edit_summary
  if (row.status !== 'confirmed' || !summary) return null
  const fields =
    row.action === 'create' ? createFields : row.action === 'progress' ? progressFields : null
  const { changed_fields, editable_count } = summary
  if (
    !fields ||
    editable_count !== fields.size ||
    !Array.isArray(changed_fields) ||
    new Set(changed_fields).size !== changed_fields.length ||
    changed_fields.some((key) => !fields.has(key))
  )
    return null
  const names = changed_fields.map((key) => fields.get(key)).join('、')
  return `修改 ${changed_fields.length} / ${editable_count} 項${names ? `（${names}）` : ''}`
}

function eventTime(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value))
    return null
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? timestamp : null
}

function draftState(row?: DraftHistory) {
  if (row?.status === 'pending') {
    const expiry = eventTime(row.expires_at)
    if (expiry === null) return '狀態無法查證'
    if (expiry <= Date.now()) return '已過期'
  }
  return (row && statusLabels.get(row.status)) ?? '狀態無法查證'
}

function DraftDetails({ row }: { row: DraftHistory }) {
  const summary = editText(row)
  const events: [string, string | null | undefined][] = [['起草', row.created_at]]
  if (row.status === 'confirmed' || row.status === 'undone') events.push(['確認', row.confirmed_at])
  if (row.status === 'undone') events.push(['復原', row.undone_at])
  if (row.status === 'discarded') events.push(['捨棄', row.discarded_at])
  const times = events.flatMap(([label, value]) => {
    const timestamp = eventTime(value)
    if (timestamp === null) return []
    return [
      <span key={label}>
        {label} {taipeiTime.format(timestamp)}
      </span>,
    ]
  })
  return (
    <>
      {times.length > 0 && (
        <div className="flex w-full flex-wrap gap-x-4 gap-y-1 text-xs text-wb-70">
          {times}
          <span>台灣時間</span>
        </div>
      )}
      {summary && <p className="w-full text-xs text-wb-80">{summary}</p>}
    </>
  )
}

export function AgentActions({
  pipelineTrace: pt,
}: {
  pipelineTrace: AILogDetail['pipeline_trace']
}) {
  if (!pt) return null
  const drafts = Array.isArray(pt.drafts)
    ? pt.drafts.filter(
        (d) => d?.module === 'goals' && typeof d.draft_id === 'string' && d.draft_id.length > 0
      )
    : []
  // 只顯示站方固定目標操作，不把外部工具名稱帶進追蹤畫面。
  const available = pt.routing?.tools
  const goalTools = Array.isArray(available)
    ? ['list_goals', 'draft_goal_change'].filter((name) => available.includes(name))
    : []
  const showTools =
    goalTools.length > 0 ||
    (Array.isArray(available) &&
      Array.isArray(pt.routing?.skills) &&
      pt.routing.skills.includes('goals'))
  if (!pt.guard && !drafts.length && !showTools) return null
  return (
    <section className="rounded-xl border border-wb-20 bg-white p-5 text-sm text-wb-90">
      {showTools && (
        <p className="flex flex-wrap items-center gap-2">
          <strong>目標工具</strong>
          <span>
            {goalTools.length
              ? goalTools.map((name) => TOOL_LABELS[name]).join('、')
              : '未載入目標工具'}
          </span>
        </p>
      )}
      {pt.guard && (
        <p className="flex flex-wrap items-center gap-2">
          <strong>輸出檢查</strong>
          <TraceBadge color="amber" text={guardLabels.get(pt.guard.reason) ?? '已觸發輸出檢查'} />
        </p>
      )}
      {drafts.length ? (
        <div className={pt.guard || showTools ? 'mt-4' : ''}>
          <h2 className="font-semibold">攀岩目標草稿</h2>
          <p className="my-2 text-xs text-wb-70">
            伺服器收件後，仍需通過輸出檢查並由本人確認才會生效。
          </p>
          <ol className="divide-y divide-wb-10">
            {drafts.map((draft, index) => {
              const blocked = draft.delivery === 'blocked'
              const row =
                !blocked && Array.isArray(pt.draft_history)
                  ? pt.draft_history.find((item) => item?.draft_id === draft.draft_id)
                  : undefined
              const action = row?.action && actionLabels.get(row.action)
              const state = draftState(row)
              return (
                <li
                  key={draft.draft_id + '-' + index}
                  className="flex flex-wrap items-center gap-2 py-2"
                >
                  <span>草稿 {index + 1}</span>
                  {action && <strong>{action}</strong>}
                  <span className="text-xs text-wb-70">
                    {blocked
                      ? '已攔截，未送出'
                      : draft.delivery === 'queued'
                        ? '伺服器已收件'
                        : draft.delivery === 'failed'
                          ? '傳送失敗'
                          : '收件狀態不明'}
                  </span>
                  {!blocked && (
                    <TraceBadge text={state} color={state === '已確認' ? 'emerald' : 'default'} />
                  )}
                  {row && <DraftDetails row={row} />}
                </li>
              )
            })}
          </ol>
        </div>
      ) : null}
    </section>
  )
}
