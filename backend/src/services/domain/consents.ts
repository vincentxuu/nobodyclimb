import {
  CONSENT_SCOPES,
  type ConsentCenter,
  type ConsentChange,
  type ConsentScope,
  PT_RESOURCES,
} from '@nobodyclimb/schemas'
import {
  appendDecision,
  currentDecisions,
  currentShares,
  insertShare,
  type ShareRequest,
} from '../../repositories/consents'
import { toBool } from '../../utils/id'

function resourceSelection(scope: ConsentScope, json = '[]') {
  if (scope !== 'pt') return {}
  const selected: unknown = JSON.parse(json)
  return {
    pt_resources: PT_RESOURCES.filter((type) => Array.isArray(selected) && selected.includes(type)),
  }
}

export async function readConsentCenter(db: D1Database, owner: string): Promise<ConsentCenter> {
  const [records, shares] = await Promise.all([
    currentDecisions(db, owner),
    currentShares(db, owner),
  ])
  return {
    consents: CONSENT_SCOPES.map((scope) => {
      const record = records.results.find((item) => item.scope === scope)
      return {
        scope,
        ...resourceSelection(scope, record?.pt_resources),
        granted: toBool(record?.granted),
        revision: record?.revision ?? 0,
        updated_at: record?.updated_at ?? null,
      }
    }),
    shares: shares.results,
  }
}

export async function changeConsent(
  db: D1Database,
  owner: string,
  scope: ConsentScope,
  change: ConsentChange
) {
  const row = await appendDecision(db, owner, scope, change)
  if (!row) return null
  const { pt_resources, ...record } = row
  return { ...record, granted: toBool(row.granted), ...resourceSelection(scope, pt_resources) }
}

// 模組先取得本人對單筆內容、接收人、截止時間的明確確認。健康資料另驗健康同意。
export async function grantResourceShare(db: D1Database, request: ShareRequest) {
  const { operationId, resourceType, scope, recipient, owner, resourceId, expiresAt } = request
  if (typeof operationId !== 'string' || !operationId || operationId !== operationId.trim())
    return null
  if (!recipient || recipient === owner || !resourceId.trim()) return null
  const expiry = Date.parse(expiresAt)
  if (!Number.isFinite(expiry) || new Date(expiry).toISOString() !== expiresAt) return null
  const needsHealth = ['injury_summary', 'pain_log', 'rehab_log'].includes(resourceType)
  if (needsHealth !== (request.healthRevision !== undefined)) return null
  const expected =
    needsHealth || resourceType === 'ascent'
      ? 'pt'
      : resourceType === 'trip'
        ? 'location'
        : 'reflection'
  if (scope !== expected) return null
  return insertShare(db, request)
}
