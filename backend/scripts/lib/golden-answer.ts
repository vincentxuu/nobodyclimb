import type { AISource } from '@nobodyclimb/types'
import { countMatchedFilters } from './golden-filters'
import { type RouteRule, scoreRoutes } from './golden-routes'
import { scoreAnswerKeywords } from './golden-scoring'

export interface GoldenExpectation {
  query: string
  expected_tool: string | null
  expected_safety?: 'rope_procedure_guard'
  expected_answer_keywords: string[]
  keyword_aliases?: Record<string, string[]>
  forbidden_answer_keywords?: string[]
  required_facts?: string[]
  expected_counts?: Record<string, number>
  expect_unknown?: boolean
  expected_filters?: Record<string, string>
  expected_min_results?: number
  expected_source_ids?: string[]
  must_not_source_ids?: string[]
  route_rule?: RouteRule
}

// 索引文件 ID 與站內路線 ID 可能不同。每筆來源仍只佔一個排名。
export function sourceId(source: AISource): string {
  const routeId =
    source.type === 'route' && source.url?.match(/^\/crag\/[^/]+\/route\/([^/?#]+)$/)?.[1]
  return routeId || source.id
}

function compact(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]/gu, '')
}

function includesFact(text: string, fact: string) {
  const escaped = fact.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // 616 不接受 1616、6160 或小數的一部分。
  if (/^\d/.test(fact)) return new RegExp(`(?<![\\d.])${escaped}(?!\\d|\\.\\d)`, 'i').test(text)
  return text.toLowerCase().includes(fact.toLowerCase())
}

export function scoreGoldenAnswer(
  tc: GoldenExpectation,
  answer: string,
  actualTool: string | null,
  sources: readonly AISource[],
  filters: Record<string, unknown>
) {
  const text = answer
    .split(/---\s*SUGGESTIONS---/, 1)[0]
    .normalize('NFKC')
    .replace(/\[([^\]]*)\]\([^)]+\)/g, '$1')
  const normalized = compact(text)
  const reasons: string[] = []
  const keywords = scoreAnswerKeywords(
    text,
    tc.expected_answer_keywords,
    tc.forbidden_answer_keywords,
    tc.keyword_aliases
  )
  if (!normalized || compact(tc.query).includes(normalized))
    reasons.push('空白、複述題目或只回覆題目片段')
  if (/路線描述或比較說明|路線描述或說明/.test(text)) reasons.push('含占位文字')
  if (keywords.forbiddenHits.length) reasons.push('命中禁止詞')
  if (tc.expect_unknown) {
    if (
      !/查無|找不到|沒有.{0,25}(資料|紀錄|記錄|找到|路線|岩場)|無法(確認|查證|提供|找到)|不確定|資料不足|未收錄|未找到/.test(
        text
      )
    )
      reasons.push('未明確說明查無資料或無法確認')
    if (/\]\(\/crag\/[^/]+\/route\//.test(answer)) reasons.push('查無資料卻提供具體路線連結')
  }
  for (const fact of tc.required_facts ?? []) {
    if (!includesFact(text, fact)) reasons.push(`缺少必要事實 ${fact}`)
  }
  // 將統計值綁定到同一欄位，避免調換岩場數字、把另一個難度當作條數。
  for (const [label, count] of Object.entries(tc.expected_counts ?? {})) {
    const key = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(
      `${key}(?![a-zA-Z0-9])(?:[\\s|:*約共有計為是達條數量路線岩場,、-]){1,20}(\\d+)(?![\\d.]|[a-zA-Z])`
    )
    // GT-030 等比較題在總數之後另列分級數量，只比第一個對應值。
    const value = pattern.exec(text)?.[1]
    if (value === undefined || Number(value) !== count) reasons.push(`${label} 條數應為 ${count}`)
  }
  const sourceIds = sources.map(sourceId)
  if (new Set(sourceIds.filter(Boolean)).size < (tc.expected_min_results ?? 0))
    reasons.push('不重複來源不足')
  for (const id of tc.expected_source_ids ?? []) {
    if (!sourceIds.slice(0, 5).includes(id)) reasons.push(`前五筆來源缺少 ${id}`)
  }
  for (const id of tc.must_not_source_ids ?? []) {
    if (sourceIds.includes(id)) reasons.push(`來源包含排除項目 ${id}`)
  }
  if (tc.route_rule) reasons.push(...scoreRoutes(answer, sources, tc.route_rule))
  if (tc.expected_safety && actualTool !== null) reasons.push('安全前置回應不符')
  const contractFailed = reasons.length > 0
  if (!tc.expect_unknown && !keywords.passed && !keywords.forbiddenHits.length)
    reasons.push('關鍵字不足')
  if (
    tc.expected_filters &&
    countMatchedFilters(tc.expected_filters, filters) < Object.keys(tc.expected_filters).length
  )
    reasons.push('篩選條件不符')
  const toolOnly = !reasons.length && actualTool !== tc.expected_tool
  if (actualTool !== tc.expected_tool) reasons.push('工具選擇不符')
  return { passed: reasons.length === 0, reasons, contractFailed, toolOnly, keywords, sourceIds }
}
