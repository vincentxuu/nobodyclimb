import {
  type ConsentChange,
  type ConsentScope,
  type ConsentShare,
  PT_RESOURCES,
} from '@nobodyclimb/schemas'
import { generateId } from '../utils/id'

type Decision = {
  pt_resources: string
  scope: ConsentScope
  granted: number
  revision: number
  updated_at: string
}
export async function isConsentAccountActive(db: D1Database, owner: string) {
  return !!(await db.prepare('SELECT 1 FROM users WHERE id=? AND is_active=1').bind(owner).first())
}

export function currentDecisions(db: D1Database, owner: string) {
  return db
    .prepare(`SELECT scope, granted, revision, updated_at, pt_resources FROM consent_records AS c
 WHERE user_id=? AND EXISTS (SELECT 1 FROM users WHERE id=c.user_id AND is_active=1) AND revision=(SELECT MAX(revision) FROM consent_records WHERE user_id=c.user_id AND scope=c.scope)`)
    .bind(owner)
    .all<Decision>()
}

// 在同一條 SQL 比對版本與寫入，舊分頁或重送不得蓋過新決定。
export function appendDecision(
  db: D1Database,
  owner: string,
  scope: ConsentScope,
  change: ConsentChange
) {
  // 固定序列化順序，換序或同值重送都不能建立新版本。
  const resources = JSON.stringify(PT_RESOURCES.filter((r) => change.pt_resources?.includes(r)))
  return db
    .prepare(`WITH latest AS (
    SELECT revision,granted,pt_resources FROM consent_records WHERE user_id=? AND scope=? ORDER BY revision DESC LIMIT 1
  )
  INSERT INTO consent_records(id,user_id,scope,revision,granted,pt_resources)
  SELECT ?,?,?,?,?,?
  WHERE ?=COALESCE((SELECT revision FROM latest),0)
    AND (?<>COALESCE((SELECT granted FROM latest),0) OR ?<>COALESCE((SELECT pt_resources FROM latest),'[]'))
    AND EXISTS (SELECT 1 FROM users WHERE id=? AND is_active=1)
  RETURNING scope,granted,revision,updated_at,pt_resources`)
    .bind(
      owner,
      scope,
      generateId(),
      owner,
      scope,
      change.revision + 1,
      Number(change.granted),
      resources,
      change.revision,
      Number(change.granted),
      resources,
      owner
    )
    .first<Decision>()
}

// 以最新一次「決定」為準，不可只找最新一次「同意」。
function activeRevision(scope: string) {
  return `(SELECT CASE WHEN granted=1 THEN revision END FROM consent_records WHERE user_id=s.user_id AND scope=${scope} ORDER BY revision DESC LIMIT 1)`
}
// 取消勾選時由觸發器撤銷該類別的舊連結。其餘連結仍以最新勾選範圍重驗。
// 新增分享仍須持最新版本，健康類資料另驗健康同意。
const active = `s.revoked_at IS NULL AND julianday(s.expires_at)>julianday('now')
 AND (s.resource_type<>'ascent' OR EXISTS (
    SELECT 1 FROM user_route_ascents a WHERE a.id=s.resource_id AND a.user_id=s.user_id
 ))
 AND EXISTS (SELECT 1 FROM users WHERE id=s.user_id AND is_active=1)
 AND EXISTS (SELECT 1 FROM users WHERE id=s.recipient_id AND is_active=1)
 AND (
    (s.scope<>'pt' AND s.revision=${activeRevision('s.scope')})
    OR (s.scope='pt' AND EXISTS (
      SELECT 1 FROM consent_records c, json_each(c.pt_resources) r
      WHERE c.user_id=s.user_id AND c.scope='pt' AND c.revision=${activeRevision("'pt'")}
        AND c.revision>=s.revision AND r.value=s.resource_type
    ))
 )
 AND (s.health_revision IS NULL OR s.health_revision=${activeRevision("'health'")})`

export function currentShares(db: D1Database, owner: string) {
  return db
    .prepare(`SELECT s.id,s.scope,s.recipient_id,s.resource_type,s.expires_at FROM consent_shares s
 WHERE s.user_id=? AND ${active} ORDER BY s.expires_at,s.id`)
    .bind(owner)
    .all<ConsentShare>()
}
export function revokeShare(db: D1Database, owner: string, id: string) {
  return db
    .prepare(
      "UPDATE consent_shares SET revoked_at=datetime('now') WHERE user_id=? AND id=? AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM users WHERE id=consent_shares.user_id AND is_active=1) RETURNING id"
    )
    .bind(owner, id)
    .first()
}

// 僅由持有資源的模組於驗證所有權與接收人資格後呼叫，沒有通用的建立分享 API。
export interface ShareRequest {
  // 同一次明確確認的重送沿用此值，重新分享須以新值發起。
  operationId: string
  owner: string
  recipient: string
  scope: 'pt' | 'location' | 'reflection'
  resourceType: ConsentShare['resource_type']
  resourceId: string
  revision: number
  healthRevision?: number
  expiresAt: string
}
const canGrant = `${active} AND s.revision=${activeRevision('s.scope')}`

export async function insertShare(db: D1Database, request: ShareRequest) {
  const {
    operationId,
    owner,
    recipient,
    scope,
    resourceType,
    resourceId,
    revision,
    healthRevision,
    expiresAt,
  } = request
  const id = generateId()
  const details = [
    recipient,
    scope,
    revision,
    healthRevision ?? null,
    resourceType,
    resourceId,
    expiresAt,
  ]
  // 同一交易中只為成功的新分享保留操作。重送不寫入，仍重驗整筆內容及最新同意。
  const [, , result] = await db.batch<{ id: string }>([
    db
      .prepare(`WITH candidate AS (SELECT ? AS id,? AS user_id,? AS recipient_id,? AS scope,? AS revision,
      ? AS health_revision,? AS resource_type,? AS resource_id,? AS expires_at,NULL AS revoked_at)
      INSERT INTO consent_shares(id,user_id,recipient_id,scope,revision,health_revision,resource_type,resource_id,expires_at)
      SELECT id,user_id,recipient_id,scope,revision,health_revision,resource_type,resource_id,expires_at FROM candidate s
      WHERE NOT EXISTS (SELECT 1 FROM consent_share_operations WHERE user_id=s.user_id AND operation_id=?)
        AND ${canGrant}`)
      .bind(id, owner, ...details, operationId),
    db
      .prepare(`INSERT INTO consent_share_operations(share_id,user_id,operation_id)
      SELECT ?,?,? WHERE changes()=1`)
      .bind(id, owner, operationId),
    db
      .prepare(`SELECT s.id FROM consent_share_operations o
      JOIN consent_shares s ON s.id=o.share_id AND s.user_id=o.user_id
      WHERE o.user_id=? AND o.operation_id=?
        AND s.recipient_id=? AND s.scope=? AND s.revision=? AND s.health_revision IS ?
        AND s.resource_type=? AND s.resource_id=? AND s.expires_at=? AND ${canGrant}`)
      .bind(owner, operationId, ...details),
  ])
  return result.results[0] ?? null
}

export function resolveShare(db: D1Database, id: string, recipient: string) {
  return db
    .prepare(`SELECT user_id,scope,resource_type,resource_id FROM consent_shares s
 WHERE id=? AND recipient_id=? AND ${active}`)
    .bind(id, recipient)
    .first<{
      user_id: string
      scope: ConsentScope
      resource_type: ConsentShare['resource_type']
      resource_id: string
    }>()
}

// 模組仍須核實接收人資格。取內容和檢查同意使用同一個資料庫快照，
// 不可用先前 resolveShare 的結果換取完整紀錄或讀取筆記、地點和照片。
export function readSharedAscent(db: D1Database, id: string, recipient: string) {
  return db
    .prepare(`SELECT a.ascent_type,a.attempts_count FROM consent_shares s
 JOIN user_route_ascents a ON a.id=s.resource_id AND a.user_id=s.user_id
 WHERE s.id=? AND s.recipient_id=? AND s.scope='pt' AND s.resource_type='ascent' AND ${active}`)
    .bind(id, recipient)
    .first<{ ascent_type: string; attempts_count: number | null }>()
}
