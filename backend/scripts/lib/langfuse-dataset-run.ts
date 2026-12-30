/**
 * 把 golden 題目評估記成 Langfuse dataset run（gatelane 相容同一組 public API）
 *
 * - POST /api/public/v2/datasets         建立 / 確認 dataset
 * - POST /api/public/dataset-items       以穩定 id upsert 每一題
 * - POST /api/public/dataset-run-items   把這次 /ai/ask 的 trace 連到該題，形成一次 run
 *
 * 任何 Langfuse 呼叫失敗都只記 log，不丟例外：dataset run 是附加紀錄，不能讓評估本身失敗。
 */

import { createHash } from 'crypto'
import type { RouteRule } from './golden-routes'

export interface GoldenCaseLike {
  id?: string
  query: string
  category?: string
  ci?: boolean
  /** 題目分組標籤，例如 router-holdout（路由過擬合檢查用，不參與 router 調整） */
  tags?: string[]
  expected_tool?: string | null
  expected_safety?: 'rope_procedure_guard'
  expected_answer_keywords?: string[]
  keyword_aliases?: Record<string, string[]>
  forbidden_answer_keywords?: string[]
  expected_filters?: Record<string, string>
  expected_min_results?: number
  expected_source_ids?: string[]
  ground_truth_answer?: string
  must_not_source_ids?: string[]
  route_rule?: RouteRule
  required_facts?: string[]
  expected_counts?: Record<string, number>
  expect_unknown?: boolean
}

export interface DatasetRunConfig {
  baseUrl: string
  publicKey: string
  secretKey: string
  datasetName: string
  runName: string
  runDescription?: string
  runMetadata?: Record<string, unknown>
  /** 單次請求逾時（毫秒），避免 Langfuse 卡住拖慢評估 */
  timeoutMs?: number
  fetchImpl?: typeof fetch
  log?: (message: string) => void
}

export interface DatasetRunSummary {
  runName: string
  datasetName: string
  itemsUpserted: number
  linked: number
  failed: number
  skippedNoTrace: number
}

/**
 * 題目的穩定 dataset item id：`<dataset>:<題目 id>`；題目沒有 id 時改用題目文字的 hash。
 * 加上 dataset 名稱前綴，因為 Langfuse 的 item id 在整個 project 內唯一。
 */
export function datasetItemId(datasetName: string, tc: Pick<GoldenCaseLike, 'id' | 'query'>) {
  const key = tc.id?.trim()
    ? tc.id.trim()
    : `q-${createHash('sha256').update(tc.query.trim()).digest('hex').slice(0, 16)}`
  return `${datasetName}:${key}`
}

export function buildDatasetItemBody(datasetName: string, tc: GoldenCaseLike) {
  const expectedOutput: Record<string, unknown> = {}
  const expectedKeys = [
    'expected_tool',
    'expected_safety',
    'expected_answer_keywords',
    'keyword_aliases',
    'forbidden_answer_keywords',
    'ground_truth_answer',
    'expected_filters',
    'expected_source_ids',
    'must_not_source_ids',
    'expected_min_results',
    'route_rule',
    'required_facts',
    'expected_counts',
    'expect_unknown',
  ] as const
  for (const key of expectedKeys) {
    if (tc[key] !== undefined) expectedOutput[key] = tc[key]
  }
  return {
    datasetName,
    id: datasetItemId(datasetName, tc),
    input: { query: tc.query },
    expectedOutput,
    metadata: {
      ...(tc.id ? { case_id: tc.id } : {}),
      ...(tc.category ? { category: tc.category } : {}),
      ...(tc.ci !== undefined ? { ci: tc.ci } : {}),
      ...(tc.tags?.length ? { tags: tc.tags } : {}),
    },
  }
}

export function buildRunItemBody(
  cfg: Pick<DatasetRunConfig, 'runName' | 'runDescription' | 'runMetadata'>,
  itemId: string,
  traceId: string
) {
  return {
    runName: cfg.runName,
    ...(cfg.runDescription ? { runDescription: cfg.runDescription } : {}),
    ...(cfg.runMetadata ? { metadata: cfg.runMetadata } : {}),
    datasetItemId: itemId,
    traceId,
  }
}

export class DatasetRunRecorder {
  private readonly fetchImpl: typeof fetch
  private readonly log: (message: string) => void
  private readonly authHeader: string
  private readonly upserted = new Set<string>()
  /** 認證失敗後不再嘗試，避免每題都噴同一個錯誤 */
  private disabled = false
  private linked = 0
  private failed = 0
  private skippedNoTrace = 0

  constructor(private readonly cfg: DatasetRunConfig) {
    this.fetchImpl = cfg.fetchImpl ?? fetch
    this.log = cfg.log ?? ((m) => console.warn(m))
    this.authHeader = `Basic ${Buffer.from(`${cfg.publicKey}:${cfg.secretKey}`).toString('base64')}`
  }

  private async post(path: string, body: unknown): Promise<boolean> {
    if (this.disabled) return false
    try {
      const res = await this.fetchImpl(`${this.cfg.baseUrl.replace(/\/$/, '')}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: this.authHeader },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 10_000),
      })
      if (res.ok) return true
      const text = await res.text().catch(() => '')
      this.log(`[dataset-run] POST ${path} → HTTP ${res.status} ${text.slice(0, 200)}`)
      if (res.status === 401 || res.status === 403) {
        this.disabled = true
        this.log('[dataset-run] Langfuse 認證失敗，本次評估不再記錄 dataset run')
      }
      return false
    } catch (err) {
      this.log(`[dataset-run] POST ${path} 失敗：${String(err)}`)
      return false
    }
  }

  /** 確認 dataset 存在並 upsert 所有題目；回傳成功 upsert 的題數 */
  async prepare(cases: GoldenCaseLike[]): Promise<number> {
    await this.post('/api/public/v2/datasets', {
      name: this.cfg.datasetName,
      description: 'nobodyclimb RAG golden 題目（backend/tests/golden-test-set.json）',
      metadata: { source: 'backend/scripts/evaluate-rag.ts' },
    })
    for (const tc of cases) {
      const body = buildDatasetItemBody(this.cfg.datasetName, tc)
      if (await this.post('/api/public/dataset-items', body)) this.upserted.add(body.id)
    }
    return this.upserted.size
  }

  /** 把一題的回答 trace 連到這次 run；traceId 缺漏或 item 沒 upsert 成功時略過 */
  async link(tc: GoldenCaseLike, traceId: string | null | undefined): Promise<boolean> {
    if (!traceId) {
      this.skippedNoTrace++
      return false
    }
    const itemId = datasetItemId(this.cfg.datasetName, tc)
    if (!this.upserted.has(itemId)) {
      this.failed++
      return false
    }
    const ok = await this.post(
      '/api/public/dataset-run-items',
      buildRunItemBody(this.cfg, itemId, traceId)
    )
    if (ok) this.linked++
    else this.failed++
    return ok
  }

  summary(): DatasetRunSummary {
    return {
      runName: this.cfg.runName,
      datasetName: this.cfg.datasetName,
      itemsUpserted: this.upserted.size,
      linked: this.linked,
      failed: this.failed,
      skippedNoTrace: this.skippedNoTrace,
    }
  }
}
