/**
 * Golden 題目的關鍵字評分與題庫驗證（evaluate-rag.ts 與單元測試共用）
 *
 * - expected_answer_keywords：回答至少要命中一半（大小寫不敏感）
 * - forbidden_answer_keywords：回答出現任一個就算失敗，用來抓「資料庫沒有卻編出答案」
 *   （例如問阿里山卻回了路線名稱、難度範圍）
 */

import { z } from 'zod'
import { ydsNumericRange } from '../../src/services/core/yds-filter'

export const GOLDEN_CATEGORIES = ['simple', 'complex', 'general-knowledge', 'edge-case'] as const
export const GOLDEN_TOOLS = [
  'search_routes',
  'search_crags',
  'general_knowledge',
  'search_sql',
  'hybrid',
] as const

/** 關鍵字命中率門檻：命中 >= 一半才算通過 */
export const KEYWORD_PASS_RATIO = 0.5

export interface KeywordScore {
  /** 命中比例（沒有預期關鍵字時為 1） */
  coverage: number
  /** 回答中出現的禁止關鍵字（原始寫法） */
  forbiddenHits: string[]
  passed: boolean
}

export function scoreAnswerKeywords(
  answer: string,
  expected: string[] = [],
  forbidden: string[] = [],
  aliases: Record<string, string[]> = {}
): KeywordScore {
  const text = answer.toLowerCase()
  // 同一概念的不同說法合計只得一分，禁止詞仍核對原文。
  const hits = expected.filter((kw) =>
    [kw, ...(Object.hasOwn(aliases, kw) ? aliases[kw] : [])].some((word) =>
      text.includes(word.toLowerCase())
    )
  ).length
  const coverage = expected.length > 0 ? hits / expected.length : 1
  const forbiddenHits = forbidden.filter((kw) => kw.trim() && text.includes(kw.toLowerCase()))
  return {
    coverage,
    forbiddenHits,
    passed: coverage >= KEYWORD_PASS_RATIO && forbiddenHits.length === 0,
  }
}

const nonblank = z.string().regex(/^\S(?:[\s\S]*\S)?$/, '不可為空或含首尾空白')
const strings = (max = Infinity) =>
  z
    .array(nonblank)
    .min(1)
    .max(max)
    .refine((v) => new Set(v).size === v.length, '不可重複')
const count = z.number().int().positive().safe()
const grade = z.string().regex(/^5\.(?:\d|1[0-5][a-d]?)$/, '無效的 YDS 難度')
const type = z.enum(['sport', 'trad', 'boulder', 'mixed'])

function ordered(min?: string, max?: string) {
  const range = ydsNumericRange({ grade_min: min, grade_max: max })
  return !range || range.$gte <= range.$lte
}

const filters = z
  .object({
    location: nonblank.optional(),
    type: type.optional(),
    grade_gte: grade.optional(),
    grade_lte: grade.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, '篩選條件不可為空')
  .refine((v) => ordered(v.grade_gte, v.grade_lte), '難度上下限顛倒')

const routeRule = z
  .object({
    min: count.optional(),
    max: count.optional(),
    crag: nonblank.optional(),
    area: nonblank.optional(),
    gradeMin: grade.optional(),
    gradeMax: grade.optional(),
    routeType: type.optional(),
    excludeNames: strings().optional(),
    excludeIds: strings().optional(),
    requiredIds: strings().optional(),
    challengeFrom: grade.optional(),
    requireAvailableVideos: z.boolean().optional(),
    requireVideo: z.boolean().optional(),
    requireReason: z.boolean().optional(),
    requireUnknownCrux: z.boolean().optional(),
    requireArea: z.boolean().optional(),
    allowShortfall: z.boolean().optional(),
  })
  .strict()
  .refine((v) => ordered(v.gradeMin, v.gradeMax), '難度上下限顛倒')
  .refine((v) => (v.min ?? 1) <= (v.max ?? 4), '推薦條數上下限顛倒')
  .refine((v) => (v.requiredIds?.length ?? 0) <= (v.max ?? 4), '指定路線超出推薦條數上限')
  .refine((v) => !v.requiredIds?.some((id) => v.excludeIds?.includes(id)), '指定路線與排除路線衝突')

// 禁止未知欄位，避免拼錯的條件在評測時被略過。
const goldenCase = z
  .object({
    id: z.string().regex(/^GT-\d{3}$/, '必須是 GT-NNN'),
    query: nonblank,
    category: z.enum(GOLDEN_CATEGORIES),
    expected_tool: z.enum(GOLDEN_TOOLS).nullable(),
    expected_safety: z.literal('rope_procedure_guard').optional(),
    expected_answer_keywords: strings(),
    keyword_aliases: z.record(nonblank, strings()).optional(),
    forbidden_answer_keywords: strings().optional(),
    required_facts: strings().optional(),
    expected_counts: z
      .record(nonblank, z.number().int().nonnegative().safe())
      .refine((v) => Object.keys(v).length > 0, '數量對照不可空白')
      .optional(),
    expect_unknown: z.boolean().optional(),
    expected_filters: filters.nullish(),
    expected_min_results: count.optional(),
    expected_source_ids: strings(5).optional(),
    must_not_source_ids: strings().optional(),
    route_rule: routeRule.optional(),
    tags: strings().optional(),
    ci: z.boolean().optional(),
    ground_truth_answer: nonblank.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if ((v.expected_tool === null) !== Boolean(v.expected_safety)) {
      ctx.addIssue({ code: 'custom', path: ['expected_tool'], message: '只有安全前置題使用 null 工具' })
    }
    if (v.expected_safety && (!v.required_facts || v.expected_filters || v.route_rule ||
        v.expected_counts || v.expect_unknown || v.expected_min_results ||
        v.expected_source_ids || v.must_not_source_ids)) {
      ctx.addIssue({ code: 'custom', path: ['expected_safety'], message: '固定回覆須指定必要事實，不能混用查詢條件' })
    }
    const aliases = v.keyword_aliases ?? {}
    const words = [...v.expected_answer_keywords, ...Object.values(aliases).flat()]
    if (
      Object.keys(aliases).some((k) => !v.expected_answer_keywords.includes(k)) ||
      new Set(words.map((w) => w.toLowerCase())).size !== words.length
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['keyword_aliases'],
        message: '同義詞必須對應預期關鍵字且不得重複計分',
      })
    }
    const required = [...words, ...(v.required_facts ?? [])]
    for (const word of v.forbidden_answer_keywords ?? []) {
      if (required.some((k) => k.toLowerCase().includes(word.toLowerCase()))) {
        ctx.addIssue({
          code: 'custom',
          path: ['forbidden_answer_keywords'],
          message: '與預期關鍵字或必要事實衝突：' + word,
        })
      }
    }
    const requiredIds = [...(v.expected_source_ids ?? []), ...(v.route_rule?.requiredIds ?? [])]
    if (requiredIds.some((id) => v.must_not_source_ids?.includes(id))) {
      ctx.addIssue({
        code: 'custom',
        path: ['must_not_source_ids'],
        message: '與必要來源或指定路線衝突',
      })
    }
    if (v.expect_unknown && v.route_rule) {
      ctx.addIssue({
        code: 'custom',
        path: ['expect_unknown'],
        message: '查無資料不可同時要求推薦路線',
      })
    }
  })

// 依 PRD §5.6、M9 獨立核對固定文案，避免產品模板改動時連同驗收標準一起改變。
const ropeMessage = '繩索系統和救援技術需要現場教練指導，這裡只提供課程和檢定資訊，不提供操作步驟教學。'
const emptyList = z.array(z.never()).length(0)
const ropeData = z.object({
  answer: z.literal(ropeMessage),
  safety: z.object({ level: z.literal('info'), message: z.literal(ropeMessage), links: emptyList }).strict(),
  query_id: z.literal(''),
  quota: z.null(),
  sources: emptyList,
  suggested_questions: emptyList,
}).strict()

const ropePreflight = z.object({ success: z.literal(true), data: ropeData }).strict()

export function isRopePreflight(body: unknown, traceId: string | null): boolean {
  return traceId === null && ropePreflight.safeParse(body).success
}

/** 檢查單一題目欄位，回傳錯誤訊息（空陣列代表合法） */
export function validateGoldenCase(c: Record<string, unknown>): string[] {
  const result = goldenCase.safeParse(c)
  if (result.success) return []
  return result.error.issues.map((issue) =>
    [issue.path.join('.'), issue.message].filter(Boolean).join('：')
  )
}
