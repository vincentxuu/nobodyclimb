import {
  type GoalDraft,
  type GoalDraftCard,
  type GoalDraftConfirmation,
  goalDraftCardSchema,
  goalDraftSchema,
  type PendingGoalDraft,
} from '@nobodyclimb/schemas'
import type { GoalDraftOutcome } from '@nobodyclimb/types'
import { aiRequestIssuedAt } from '@nobodyclimb/utils'
import { generateId } from '../../utils/id'
import { taipeiToday } from '../../utils/taipei-date'
import { retainGoalDraftOutcome } from '../agent/trace'
import { adultTrainingGuard, restrictedTraining, visibleGoals } from './goal-training'

/** 草稿票證有效期（24 小時） */
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000
/** 復原票證有效期（24 小時） */
const UNDO_TTL_MS = 24 * 60 * 60 * 1000

const CLOCK_SKEW_MS = 5 * 60 * 1000

// 只在找不到原草稿、準備新增時檢查。最早可建立時間為送出時間減去時鐘誤差。
// 因此新建窗口必須在最早可能清理前關閉，不必在清理後保留帳號操作紀錄。
function checkNewOperation(operationId: string, now: number) {
  const issuedAt = aiRequestIssuedAt(operationId.split(':', 1)[0])
  if (issuedAt === undefined) return // 舊客戶端的隨機識別碼沒有時間資訊
  if (issuedAt === null || issuedAt > now + CLOCK_SKEW_MS) {
    throw new GoalDraftError(400, 'InvalidRequestTime', '請確認裝置時間後重新送出')
  }
  if (now >= issuedAt - CLOCK_SKEW_MS + Math.min(DRAFT_TTL_MS, UNDO_TTL_MS)) {
    throw new GoalDraftError(410, 'Gone', '草稿已過期')
  }
}

export class GoalDraftError extends Error {
  constructor(
    readonly status: number,
    readonly error: string,
    message: string
  ) {
    super(message)
    this.name = 'GoalDraftError'
  }
}

interface GoalDraftRow {
  recovery_id: string | null
  id: string
  user_id: string
  action: GoalDraft['action']
  goal_id: string | null
  payload: string
  operation_id: string | null
  query_log_id: string | null
  goal_title: string | null
  approval_token_hash: string
  undo_token_hash: string | null
  status: 'pending' | 'confirmed' | 'discarded' | 'undone'
  expires_at: string
  undo_expires_at: string | null
  snapshot: string | null
  goal_revision: string | null
  created_at: string
  confirmed_at: string | null
  discarded_at: string | null
  undone_at: string | null
}

interface GoalRow {
  id: string
  user_id: string
  goal_type: string
  title: string
  target: string
  current_value: string | null
  status: string
  notes: string | null
  target_date: string | null
  achieved_at: string | null
  created_at: string
  updated_at: string
}

/** 目標的可比對快照，用於 undo 時確認沒有後續修改 */
interface GoalSnapshot {
  goal_type: string
  title: string
  target: string
  current_value: string | null
  status: string
  notes: string | null
  target_date: string | null
  achieved_at: string | null
  created_at: string
  updated_at: string
}

interface UndoSnapshot {
  action: GoalDraft['action']
  goal_id: string
  before: GoalSnapshot | null
  after: GoalSnapshot
}

const GOAL_MATCH_SQL = `goal_type IS ? AND title IS ? AND target IS ? AND current_value IS ? AND status IS ? AND notes IS ? AND target_date IS ? AND achieved_at IS ? AND created_at IS ? AND updated_at IS ?`

// 寫入時同時核對帳號，避免通過 JWT 後到 D1 交易前遭停用。
const ACTIVE_OWNER_SQL =
  'EXISTS (SELECT 1 FROM users WHERE users.id = goal_drafts.user_id AND users.is_active = 1)'
// 在交易第一個寫入點檢查 D1 時間。第二句依前句的實際變更判斷，避免跨越期限時只完成一半。
const DB_NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"
const PENDING_DRAFT_SQL = `${ACTIVE_OWNER_SQL} AND payload = ? AND id = ? AND user_id = ? AND approval_token_hash = ? AND status = 'pending' AND expires_at > ? AND action = ? AND goal_id IS ?`

/** 產出 256-bit 隨機票證（僅回傳給呼叫端／使用者，不寫入 DB 或 log） */
function generateSecretToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function snapshotFromRow(row: GoalRow): GoalSnapshot {
  return {
    goal_type: row.goal_type,
    title: row.title,
    target: row.target,
    current_value: row.current_value ?? null,
    status: row.status,
    notes: row.notes ?? null,
    target_date: row.target_date ?? null,
    achieved_at: row.achieved_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

function snapshotParams(snapshot: GoalSnapshot): Array<string | null> {
  return [
    snapshot.goal_type,
    snapshot.title,
    snapshot.target,
    snapshot.current_value,
    snapshot.status,
    snapshot.notes,
    snapshot.target_date,
    snapshot.achieved_at,
    snapshot.created_at,
    snapshot.updated_at,
  ]
}

function approvalHash(id: string, userId: string, payload: string, token: string) {
  return sha256Hex(JSON.stringify([id, userId, payload, token]))
}

async function findOwnedDraft(
  db: D1Database,
  draftId: string,
  userId: string
): Promise<GoalDraftRow | null> {
  return db
    .prepare('SELECT * FROM goal_drafts WHERE id = ? AND user_id = ?')
    .bind(draftId, userId)
    .first<GoalDraftRow>()
}

async function findOwnedActiveGoal(
  db: D1Database,
  goalId: string,
  userId: string
): Promise<GoalRow | null> {
  return db
    .prepare(
      `SELECT id, user_id, goal_type, title, target, current_value, status, notes,
              target_date, achieved_at, created_at, updated_at
       FROM user_goals
       WHERE id = ? AND user_id = ? AND status = 'active'`
    )
    .bind(goalId, userId)
    .first<GoalRow>()
}

/** 新目標的日期不可早於台灣時間今天（模型曾把「明年六月」換算成已過去的年份） */
function assertTargetDateNotPast(draft: GoalDraft): void {
  if (draft.action !== 'create' || !draft.target_date) return
  const today = taipeiToday()
  if (draft.target_date < today) {
    throw new GoalDraftError(400, 'Bad Request', `目標日期不可早於今天（${today}）`)
  }
}

const CLEANUP_BATCH_SIZE = 100

function expiredGoalDrafts(db: D1Database, now: string) {
  return db
    .prepare(`DELETE FROM goal_drafts WHERE id IN (
      SELECT id FROM goal_drafts WHERE COALESCE(undo_expires_at, expires_at) <= ?
      ORDER BY COALESCE(undo_expires_at, expires_at) LIMIT ?
    )`)
    .bind(now, CLEANUP_BATCH_SIZE)
}

// 沿用每日排程，沒有新草稿時也會清掉過期資料。單次限制五批以免長時間佔用 D1。
export async function cleanupExpiredGoalDrafts(db: D1Database): Promise<void> {
  const now = new Date().toISOString()
  for (let batch = 0; batch < 5; batch++) {
    const { meta } = await expiredGoalDrafts(db, now).run()
    if (meta.changes < CLEANUP_BATCH_SIZE) break
  }
}

/**
 * 建立一張目標變更草稿卡。
 * progress / achieve 僅允許針對本人且仍為 active 的目標建立。
 *
 * operationId：同一次操作的識別碼（PRD §5.1 重送規則）。
 * - 同帳號同 operationId 已有待確認草稿 → 沿用同一筆，換新內容與票證（舊票證失效），不會多一張有效草稿
 * - 已確認、捨棄或復原 → 409，重送不得再次產生
 * - 未提供 → 每次都是新的操作（刻意重複新增仍可建立）
 */
export async function createGoalDraft(
  db: D1Database,
  userId: string,
  payload: GoalDraft,
  operationId?: string
): Promise<GoalDraftCard> {
  const draft = goalDraftSchema.parse(payload)
  assertTargetDateNotPast(draft)
  const { goalId, goalRevision, goalTitle, preview, snapshot } = await describeProposal(
    db,
    userId,
    draft
  )
  const restricted = restrictedTraining(draft, snapshot)
  const approvalToken = generateSecretToken()
  const serialized = JSON.stringify(draft)
  const now = new Date()
  const createdAt = now.toISOString()
  const expiresAt = new Date(now.getTime() + DRAFT_TTL_MS).toISOString()
  const card = (id: string, deadline = expiresAt): GoalDraftCard => ({
    id,
    module: 'goals',
    operation_id: operationId ?? id,
    payload: draft,
    approval_token: approvalToken,
    expires_at: deadline,
    goal_title: goalTitle,
    ...(preview ? { preview } : {}),
  })

  // 隨建立新草稿分批清掉到期資料，避免長期留存目標快照。
  const cleanup = expiredGoalDrafts(db, createdAt)

  if (operationId) {
    const existing = await db
      .prepare(
        'SELECT id, status, action, goal_id, expires_at, goal_revision FROM goal_drafts WHERE user_id = ? AND operation_id = ?'
      )
      .bind(userId, operationId)
      .first<
        Pick<GoalDraftRow, 'id' | 'status' | 'action' | 'goal_id' | 'expires_at' | 'goal_revision'>
      >()
    if (existing) {
      // 同一操作必須是同一種變更、同一個目標，否則不沿用，避免改寫成別的草稿
      if (existing.action !== draft.action || existing.goal_id !== goalId) {
        throw new GoalDraftError(409, 'Conflict', '操作識別碼已用於其他變更')
      }
      if (existing.status !== 'pending') {
        throw new GoalDraftError(409, 'Conflict', '此操作已處理，不會重複建立草稿')
      }
      // 重送可更換提案內容與票證，但不能延長期限或跳過原始版本檢查。
      if (existing.expires_at <= createdAt) {
        throw new GoalDraftError(410, 'Gone', '草稿已過期')
      }
      if (existing.goal_revision !== goalRevision) {
        throw new GoalDraftError(409, 'GoalChanged', '目標已變更，請重新預覽')
      }
      const approvalTokenHash = await approvalHash(existing.id, userId, serialized, approvalToken)
      const result = await db
        .prepare(
          `UPDATE goal_drafts
           SET payload = ?, goal_title = ?, approval_token_hash = ?
           WHERE ${ACTIVE_OWNER_SQL} AND id = ? AND user_id = ? AND operation_id = ? AND status = 'pending'
             AND action = ? AND goal_id IS ? AND goal_revision IS ? AND expires_at > ? AND expires_at > ${DB_NOW_SQL}
             ${restricted ? adultTrainingGuard('goal_drafts.user_id') : ''}`
        )
        .bind(
          serialized,
          goalTitle,
          approvalTokenHash,
          existing.id,
          userId,
          operationId,
          draft.action,
          goalId,
          goalRevision,
          new Date().toISOString()
        )
        .run()
      if (!result.meta.changes) {
        throw new GoalDraftError(409, 'Conflict', '此操作已處理，不會重複建立草稿')
      }
      return card(existing.id, existing.expires_at)
    }
    checkNewOperation(operationId, now.getTime())
  }

  const id = generateId()
  const approvalTokenHash = await approvalHash(id, userId, serialized, approvalToken)
  try {
    const [, inserted] = await db.batch([
      cleanup,
      db
        .prepare(
          `INSERT INTO goal_drafts (
           id, user_id, action, goal_id, payload, operation_id, goal_title, approval_token_hash,
           status, expires_at, created_at, goal_revision
         ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?
         WHERE EXISTS(SELECT 1 FROM users WHERE id = ? AND is_active = 1
           ${restricted ? adultTrainingGuard('users.id') : ''})`
        )
        .bind(
          id,
          userId,
          draft.action,
          goalId,
          serialized,
          operationId ?? null,
          goalTitle,
          approvalTokenHash,
          expiresAt,
          createdAt,
          goalRevision,
          userId
        ),
    ])
    if (inserted.meta.changes !== 1) {
      if (restricted) throw new GoalDraftError(409, 'Conflict', '目前的年齡設定不適用此訓練')
      throw new GoalDraftError(404, 'Not Found', '找不到可用帳號')
    }
  } catch (error) {
    // 兩個重送同時建立：唯一索引擋下後者，回報衝突而不是多一張
    if (operationId && String(error).includes('UNIQUE')) {
      throw new GoalDraftError(409, 'Conflict', '同一操作的草稿正在建立，請稍候再試')
    }
    throw error
  }

  return card(id)
}

// 每張卡的核准票證由伺服器隨機產生。將復原票證綁定到本人、卡片、
// 實際確認的欄位及寫入快照，讓同一請求可取回原票證，資料庫仍只存雜湊。
async function confirmationToken(
  approvalToken: string,
  userId: string,
  draftId: string,
  payload: GoalDraft,
  snapshot: string
) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(approvalToken),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const context = JSON.stringify(['goals/undo/v1', userId, draftId, payload, snapshot])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(context))
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join(
    ''
  )
}

// 回應遺失後只讀取原結果，不延長期限、不換票、不重做目標異動。
async function replayConfirmation(
  db: D1Database,
  row: GoalDraftRow,
  approvalToken: string,
  parsed: GoalDraft
): Promise<GoalDraftConfirmation> {
  const conflict = new GoalDraftError(409, 'Conflict', '草稿已處理或目標已更新')
  if (!row.snapshot || !row.goal_id || !row.undo_token_hash || !row.undo_expires_at) throw conflict
  const now = new Date().toISOString()
  if (row.expires_at <= now || row.undo_expires_at <= now)
    throw new GoalDraftError(410, 'Gone', '草稿或復原票證已過期')
  const undoToken = await confirmationToken(
    approvalToken,
    row.user_id,
    row.id,
    parsed,
    row.snapshot
  )
  const hash = await sha256Hex(undoToken)
  if (hash !== row.undo_token_hash) throw conflict
  const snapshot: UndoSnapshot = JSON.parse(row.snapshot)
  if (snapshot.goal_id !== row.goal_id || snapshot.action !== row.action) throw conflict
  // 同一查詢重驗撤權、到期和正式版本，避免取票途中發生復原或手動修改。
  const valid = await db
    .prepare(`SELECT 1 FROM goal_drafts
    WHERE id=? AND user_id=? AND status='confirmed' AND goal_id=? AND approval_token_hash=?
      AND undo_token_hash=? AND snapshot=? AND expires_at > ${DB_NOW_SQL} AND undo_expires_at > ${DB_NOW_SQL}
      AND ${ACTIVE_OWNER_SQL}
      AND EXISTS (SELECT 1 FROM user_goals WHERE id=goal_drafts.goal_id AND user_id=goal_drafts.user_id AND ${GOAL_MATCH_SQL})`)
    .bind(
      row.id,
      row.user_id,
      row.goal_id,
      row.approval_token_hash,
      hash,
      row.snapshot,
      ...snapshotParams(snapshot.after)
    )
    .first()
  if (!valid) throw conflict
  return { goal_id: row.goal_id, undo_token: undoToken }
}

/**
 * 確認草稿並套用變更。
 * 允許修改欄位，但 action 與 goal_id 必須與原草稿一致。
 * 透過 D1 batch 與條件寫入確保不會重複套用或只寫一半。
 */
export async function confirmGoalDraft(
  db: D1Database,
  userId: string,
  draftId: string,
  approvalToken: string,
  payload: GoalDraft
): Promise<GoalDraftConfirmation> {
  const parsed = goalDraftSchema.parse(payload)

  const now = new Date()
  const nowIso = now.toISOString()

  const row = await findOwnedDraft(db, draftId, userId)
  const tokenHash = await approvalHash(draftId, userId, row?.payload ?? '', approvalToken)
  if (!row || row.approval_token_hash !== tokenHash) {
    throw new GoalDraftError(404, 'Not Found', '找不到草稿或票證無效')
  }
  if (row.status === 'confirmed') return replayConfirmation(db, row, approvalToken, parsed)
  if (row.status !== 'pending') {
    throw new GoalDraftError(409, 'Conflict', '草稿已處理')
  }
  if (row.expires_at <= nowIso) {
    throw new GoalDraftError(410, 'Gone', '草稿已過期')
  }

  // 只在首次寫入時檢查目標日期。跨日重送仍須能在原期限內取回已確認的收據。
  assertTargetDateNotPast(parsed)
  if (parsed.action !== row.action) {
    throw new GoalDraftError(400, 'Bad Request', '不可變更草稿的 action')
  }
  if (row.action === 'create') {
    if (row.goal_id !== null) {
      throw new GoalDraftError(409, 'Conflict', '草稿內容不一致')
    }
  } else if (parsed.action === 'create' || parsed.goal_id !== row.goal_id) {
    throw new GoalDraftError(400, 'Bad Request', '不可變更草稿的 goal_id')
  }

  const undoExpiresAt = new Date(now.getTime() + UNDO_TTL_MS).toISOString()
  const attemptAt = nowIso

  // 同時檢查最初交付、本人編輯和被修改的正式目標。年齡在批次寫入前仍可能變更。
  const original = goalDraftSchema.parse(JSON.parse(row.payload))
  const pendingExistsSql = (goal: GoalSnapshot | null) => `EXISTS (
    SELECT 1 FROM goal_drafts WHERE ${PENDING_DRAFT_SQL} AND expires_at > ${DB_NOW_SQL}
    ${restrictedTraining(original, parsed, goal) ? adultTrainingGuard('goal_drafts.user_id') : ''}
  )`
  const pendingParams: Array<string | null> = [
    row.payload,
    row.id,
    userId,
    tokenHash,
    nowIso,
    row.action,
    row.goal_id,
  ]

  let mutationStatement: D1PreparedStatement
  let after: GoalSnapshot
  let goalId: string
  let before: GoalSnapshot | null = null

  if (parsed.action === 'create') {
    goalId = generateId()
    after = {
      goal_type: parsed.goal_type,
      title: parsed.title,
      target: parsed.target,
      current_value: null,
      status: 'active',
      notes: parsed.notes ?? null,
      target_date: parsed.target_date ?? null,
      achieved_at: null,
      created_at: attemptAt,
      updated_at: attemptAt,
    }

    mutationStatement = db
      .prepare(
        `INSERT INTO user_goals (
           id, user_id, goal_type, title, target, current_value, status, notes,
           target_date, achieved_at, created_at, updated_at
         )
         SELECT ?, ?, ?, ?, ?, NULL, 'active', ?, ?, NULL, ?, ?
         WHERE ${pendingExistsSql(before)}`
      )
      .bind(
        goalId,
        userId,
        parsed.goal_type,
        parsed.title,
        parsed.target,
        parsed.notes ?? null,
        parsed.target_date ?? null,
        attemptAt,
        attemptAt,
        ...pendingParams
      )
  } else {
    const targetGoalId = parsed.goal_id
    const goal = await findOwnedActiveGoal(db, targetGoalId, userId)
    if (!goal) {
      throw new GoalDraftError(404, 'Not Found', '找不到本人進行中的目標')
    }

    goalId = targetGoalId
    before = snapshotFromRow(goal)
    if (row.goal_revision !== (await sha256Hex(JSON.stringify(before)))) {
      throw new GoalDraftError(409, 'Conflict', '目標已更新，請重新產生草稿')
    }
    after =
      parsed.action === 'progress'
        ? { ...before, current_value: parsed.current_value, updated_at: attemptAt }
        : {
            ...before,
            status: 'achieved',
            achieved_at: attemptAt,
            updated_at: attemptAt,
          }

    if (parsed.action === 'progress') {
      mutationStatement = db
        .prepare(
          `UPDATE user_goals
           SET current_value = ?, updated_at = ?
           WHERE id = ? AND user_id = ? AND status = 'active'
             AND ${GOAL_MATCH_SQL}
             AND ${pendingExistsSql(before)}`
        )
        .bind(
          parsed.current_value,
          attemptAt,
          goalId,
          userId,
          ...snapshotParams(before),
          ...pendingParams
        )
    } else {
      mutationStatement = db
        .prepare(
          `UPDATE user_goals
           SET status = 'achieved', achieved_at = ?, updated_at = ?
           WHERE id = ? AND user_id = ? AND status = 'active'
             AND ${GOAL_MATCH_SQL}
             AND ${pendingExistsSql(before)}`
        )
        .bind(attemptAt, attemptAt, goalId, userId, ...snapshotParams(before), ...pendingParams)
    }
  }

  const snapshot: UndoSnapshot = {
    action: parsed.action,
    goal_id: goalId,
    before,
    after,
  }

  // 確認目標已套用本次變更後才消耗草稿。
  // 兩句在同一 D1 batch 交易中，任何一句失敗都會整批回滾。
  const serializedSnapshot = JSON.stringify(snapshot)
  const undoToken = await confirmationToken(
    approvalToken,
    userId,
    draftId,
    parsed,
    serializedSnapshot
  )
  const undoTokenHash = await sha256Hex(undoToken)
  const claimStatement = db
    .prepare(
      `UPDATE goal_drafts
       SET status = 'confirmed', goal_id = ?, confirmed_at = ?, undo_token_hash = ?,
           undo_expires_at = ?, snapshot = ?
       WHERE changes() = 1 AND ${PENDING_DRAFT_SQL}
         AND EXISTS (
           SELECT 1 FROM user_goals
           WHERE id = ? AND user_id = ? AND ${GOAL_MATCH_SQL}
         )`
    )
    .bind(
      goalId,
      attemptAt,
      undoTokenHash,
      undoExpiresAt,
      serializedSnapshot,
      ...pendingParams,
      goalId,
      userId,
      ...snapshotParams(after)
    )

  const [mutation, claim] = await db.batch([mutationStatement, claimStatement])
  if (mutation.meta.changes !== 1 || claim.meta.changes !== 1) {
    throw new GoalDraftError(409, 'Conflict', '草稿狀態已變更或目標已更新，請重試')
  }

  await retainGoalDraftOutcome(db, userId, draftId, row.query_log_id)
  return { goal_id: goalId, undo_token: undoToken }
}

/** 捨棄尚未確認的草稿。 */
export async function discardGoalDraft(
  db: D1Database,
  userId: string,
  draftId: string,
  approvalToken: string,
  reason: 'user' | 'safety' = 'user'
): Promise<void> {
  const nowIso = new Date().toISOString()

  const row = await findOwnedDraft(db, draftId, userId)
  const tokenHash = await approvalHash(draftId, userId, row?.payload ?? '', approvalToken)
  if (!row || row.approval_token_hash !== tokenHash) {
    throw new GoalDraftError(404, 'Not Found', '找不到草稿或票證無效')
  }
  if (row.status !== 'pending') {
    throw new GoalDraftError(409, 'Conflict', '草稿已處理')
  }
  if (row.expires_at <= nowIso) {
    throw new GoalDraftError(410, 'Gone', '草稿已過期')
  }

  // 尚未交付的受阻提案只留防重送所需狀態。不可清除別的分頁已接手的版本。
  const withheld = reason === 'safety'
  const result = await db
    .prepare(
      `UPDATE goal_drafts
       SET status = 'discarded', discarded_at = ?
       ${withheld ? ", payload = '{}', goal_title = NULL, goal_revision = NULL" : ''}
       WHERE ${ACTIVE_OWNER_SQL} AND id = ? AND user_id = ? AND approval_token_hash = ? AND status = 'pending'
         ${withheld ? 'AND recovery_id IS NULL' : ''}
         AND expires_at > ? AND expires_at > ${DB_NOW_SQL}`
    )
    .bind(nowIso, draftId, userId, tokenHash, nowIso)
    .run()

  if (result.meta.changes !== 1) {
    throw new GoalDraftError(409, 'Conflict', '草稿狀態已變更')
  }
  if (!withheld) await retainGoalDraftOutcome(db, userId, draftId, row.query_log_id)
}

/**
 * 復原已確認的操作。
 * 僅在目標仍與確認當下的快照完全一致時才還原，避免覆蓋後續修改。
 */
export async function undoGoalDraft(
  db: D1Database,
  userId: string,
  draftId: string,
  undoToken: string
): Promise<void> {
  const tokenHash = await sha256Hex(undoToken)
  const nowIso = new Date().toISOString()

  const row = await db
    .prepare('SELECT * FROM goal_drafts WHERE id = ? AND undo_token_hash = ? AND user_id = ?')
    .bind(draftId, tokenHash, userId)
    .first<GoalDraftRow>()

  if (!row) {
    throw new GoalDraftError(404, 'Not Found', '找不到可復原的操作')
  }
  if (row.status !== 'confirmed') {
    throw new GoalDraftError(409, 'Conflict', '此操作已處理或已復原')
  }
  if (!row.undo_expires_at || row.undo_expires_at <= nowIso) {
    throw new GoalDraftError(410, 'Gone', '復原期限已過')
  }
  if (!row.snapshot) {
    throw new GoalDraftError(409, 'Conflict', '找不到可復原的快照')
  }

  let snapshot: UndoSnapshot
  try {
    snapshot = JSON.parse(row.snapshot) as UndoSnapshot
  } catch {
    throw new GoalDraftError(409, 'Conflict', '復原快照無效')
  }
  if (
    !snapshot ||
    snapshot.action !== row.action ||
    snapshot.goal_id !== row.goal_id ||
    !snapshot.after
  ) {
    throw new GoalDraftError(409, 'Conflict', '復原快照無效')
  }

  // 移除剛建立的目標仍可復原，但不能把已不適用的舊訓練寫回去。
  const restoreGuard = restrictedTraining(snapshot.before)
    ? adultTrainingGuard('goal_drafts.user_id')
    : ''
  const draftPredicate = `${ACTIVE_OWNER_SQL} ${restoreGuard} AND id = ? AND user_id = ? AND undo_token_hash = ? AND status = 'confirmed' AND undo_expires_at > ?`
  const draftParams: string[] = [row.id, userId, tokenHash, nowIso]
  const goalId = snapshot.goal_id

  let mutationStatement: D1PreparedStatement
  let claimStatement: D1PreparedStatement

  if (snapshot.action === 'create') {
    mutationStatement = db
      .prepare(
        `DELETE FROM user_goals
         WHERE id = ? AND user_id = ? AND ${GOAL_MATCH_SQL}
           AND EXISTS (
             SELECT 1 FROM goal_drafts WHERE ${draftPredicate} AND undo_expires_at > ${DB_NOW_SQL}
           )`
      )
      .bind(goalId, userId, ...snapshotParams(snapshot.after), ...draftParams)

    claimStatement = db
      .prepare(
        `UPDATE goal_drafts
         SET status = 'undone', undone_at = ?, snapshot = NULL, undo_token_hash = NULL
         WHERE ${draftPredicate}
           AND (changes() = 1 OR undo_expires_at > ${DB_NOW_SQL})
           AND NOT EXISTS (
             SELECT 1 FROM user_goals WHERE id = ? AND user_id = ?
           )`
      )
      .bind(nowIso, ...draftParams, goalId, userId)
  } else {
    if (!snapshot.before) {
      throw new GoalDraftError(409, 'Conflict', '復原快照無效')
    }

    mutationStatement = db
      .prepare(
        `UPDATE user_goals
         SET goal_type = ?, title = ?, target = ?, current_value = ?, status = ?,
             notes = ?, target_date = ?, achieved_at = ?, created_at = ?, updated_at = ?
         WHERE id = ? AND user_id = ? AND ${GOAL_MATCH_SQL}
           AND EXISTS (
             SELECT 1 FROM goal_drafts WHERE ${draftPredicate} AND undo_expires_at > ${DB_NOW_SQL}
           )`
      )
      .bind(
        ...snapshotParams(snapshot.before),
        goalId,
        userId,
        ...snapshotParams(snapshot.after),
        ...draftParams
      )

    claimStatement = db
      .prepare(
        `UPDATE goal_drafts
         SET status = 'undone', undone_at = ?, snapshot = NULL, undo_token_hash = NULL
         WHERE changes() = 1 AND ${draftPredicate}
           AND EXISTS (
             SELECT 1 FROM user_goals
             WHERE id = ? AND user_id = ? AND ${GOAL_MATCH_SQL}
           )`
      )
      .bind(nowIso, ...draftParams, goalId, userId, ...snapshotParams(snapshot.before))
  }

  // 先條件式還原／刪除目標，再條件式把草稿標成 undone。
  // 目標已有後續修改時兩句都不會生效，整批等於沒發生。
  const [mutation, claim] = await db.batch([mutationStatement, claimStatement])
  // 復原「新增」時目標若已被使用者刪除，草稿仍會標成 undone：結果與復原一致，視為成功
  const goalAlreadyGone = snapshot.action === 'create' && mutation.meta.changes === 0
  if ((mutation.meta.changes !== 1 && !goalAlreadyGone) || claim.meta.changes !== 1) {
    throw new GoalDraftError(409, 'Conflict', '目標已有後續修改或操作已處理，無法復原')
  }
  await retainGoalDraftOutcome(db, userId, draftId, row.query_log_id)
}

async function describeProposal(db: D1Database, userId: string, draft: GoalDraft) {
  let goalId: string | null = null
  let goalRevision: string | null = null
  let preview: GoalDraftCard['preview']
  let goalTitle: string
  let snapshot: GoalSnapshot | null = null

  if (draft.action === 'create') {
    goalTitle = draft.title
  } else {
    const goal = await findOwnedActiveGoal(db, draft.goal_id, userId)
    if (!goal) {
      throw new GoalDraftError(404, 'Not Found', '找不到本人進行中的目標')
    }
    goalId = goal.id
    snapshot = snapshotFromRow(goal)
    goalRevision = await sha256Hex(JSON.stringify(snapshot))
    goalTitle = goal.title
    const progress = draft.action === 'progress'
    preview = {
      kind: draft.action,
      target_id: goal.id,
      base_version: goalRevision,
      rows: [
        {
          key: progress ? 'current_value' : 'status',
          from: progress ? goal.current_value : 'active',
          to: progress ? draft.current_value : 'achieved',
          reason: draft.action,
          default: 'keep',
        },
      ],
      constraints_note: 'active_unchanged',
    }
  }

  return { goalId, goalRevision, goalTitle, preview, snapshot }
}

const recoveryOwner = 'EXISTS (SELECT 1 FROM users WHERE id=goal_drafts.user_id AND is_active=1)'

// 只為已核准輸出且仍是同一張卡的草稿開啟續編。較晚完成的舊請求不得替新提案解鎖。
export async function enableGoalDraftRecovery(
  db: D1Database,
  userId: string,
  value: unknown,
  queryId?: string
) {
  const parsed = goalDraftCardSchema.safeParse(value)
  if (!parsed.success) return
  const card = parsed.data
  const payload = JSON.stringify(card.payload)
  const hash = await approvalHash(card.id, userId, payload, card.approval_token)
  const guard = restrictedTraining(card.payload, { title: card.goal_title })
    ? adultTrainingGuard('goal_drafts.user_id')
    : ''
  await db
    .prepare(`UPDATE goal_drafts SET recovery_id=?,query_log_id=? WHERE id=? AND user_id=? AND status='pending'
   AND recovery_id IS NULL AND expires_at>? AND expires_at > ${DB_NOW_SQL} AND approval_token_hash=? AND payload=? AND ${recoveryOwner} ${guard} RETURNING id`)
    .bind(generateId(), queryId ?? null, card.id, userId, new Date().toISOString(), hash, payload)
    .first()
}

export async function listPendingGoalDrafts(db: D1Database, userId: string) {
  // 一次讀取候選列與當前目標，在伺服器核對原始快照。清單僅投影必要欄位。
  const rows = await db
    .prepare(`SELECT goal_drafts.id,goal_drafts.action,goal_title,expires_at,recovery_id,goal_revision,goal_drafts.payload,
      g.goal_type,g.title,g.target,g.current_value,g.status,g.notes,g.target_date,g.achieved_at,g.created_at,g.updated_at
    FROM goal_drafts LEFT JOIN user_goals g ON g.id=goal_drafts.goal_id AND g.user_id=goal_drafts.user_id
    WHERE goal_drafts.user_id=? AND goal_drafts.status='pending' AND recovery_id IS NOT NULL AND expires_at>? AND expires_at > ${DB_NOW_SQL}
      AND ${recoveryOwner} AND ((action='create' AND COALESCE(json_extract(goal_drafts.payload,'$.target_date'),'9999-12-31')>=?) OR g.status='active')
    ORDER BY expires_at,goal_drafts.id`)
    .bind(userId, new Date().toISOString(), taipeiToday())
    .all<PendingGoalDraft & GoalRow & { goal_revision: string | null; payload: string }>()
  const eligible = await visibleGoals(db, userId, rows.results, (row) =>
    restrictedTraining(JSON.parse(row.payload) as GoalDraft, row, { title: row.goal_title })
  )
  const visible = await Promise.all(
    eligible.map(async (row) => {
      if (
        row.action !== 'create' &&
        (await sha256Hex(JSON.stringify(snapshotFromRow(row)))) !== row.goal_revision
      )
        return null
      const { id, action, goal_title, expires_at, recovery_id } = row
      return { id, action, goal_title, expires_at, recovery_id }
    })
  )
  return visible.filter((row): row is PendingGoalDraft => row !== null)
}

export async function resumeGoalDraft(
  db: D1Database,
  userId: string,
  id: string,
  recoveryId: string
): Promise<GoalDraftCard> {
  const row = await db
    .prepare(`SELECT * FROM goal_drafts WHERE id=? AND user_id=? AND ${recoveryOwner}`)
    .bind(id, userId)
    .first<GoalDraftRow>()
  if (!row) throw new GoalDraftError(404, 'Not Found', '找不到目標草稿')
  if (row.expires_at <= new Date().toISOString())
    throw new GoalDraftError(410, 'Gone', '草稿已過期')
  const conflict = new GoalDraftError(409, 'Conflict', '草稿已變更，請重新整理')
  if (row.status !== 'pending' || row.recovery_id !== recoveryId) throw conflict
  const draft = goalDraftSchema.parse(JSON.parse(row.payload))
  if (draft.action === 'create' && draft.target_date && draft.target_date < taipeiToday())
    throw conflict
  const { goalId, goalRevision, goalTitle, preview, snapshot } = await describeProposal(
    db,
    userId,
    draft
  )
  if (row.action !== draft.action || row.goal_id !== goalId || row.goal_revision !== goalRevision) {
    throw new GoalDraftError(409, 'GoalChanged', '目標已變更，請重新預覽')
  }
  const token = generateSecretToken()
  const hash = await approvalHash(id, userId, row.payload, token)
  // 版本比對與票證輪替同一條 SQL。保留原截止時間，競爭續編僅允許一方成功。
  const guard = snapshot
    ? `AND EXISTS (SELECT 1 FROM user_goals WHERE id=? AND user_id=? AND ${GOAL_MATCH_SQL})`
    : ''
  const ageGuard = restrictedTraining(draft, snapshot)
    ? adultTrainingGuard('goal_drafts.user_id')
    : ''
  const updated = await db
    .prepare(`UPDATE goal_drafts SET recovery_id=?,approval_token_hash=?
   WHERE id=? AND user_id=? AND status='pending' AND recovery_id=? AND approval_token_hash=?
   AND expires_at>? AND expires_at > ${DB_NOW_SQL} AND payload=? AND goal_revision IS ? AND ${recoveryOwner} ${guard} ${ageGuard}
   RETURNING id`)
    .bind(
      generateId(),
      hash,
      id,
      userId,
      recoveryId,
      row.approval_token_hash,
      new Date().toISOString(),
      row.payload,
      goalRevision,
      ...(snapshot ? [goalId, userId, ...snapshotParams(snapshot)] : [])
    )
    .first()
  if (!updated) throw conflict
  return {
    id,
    module: 'goals',
    operation_id: row.operation_id ?? id,
    goal_title: goalTitle,
    payload: draft,
    approval_token: token,
    expires_at: row.expires_at,
    ...(preview ? { preview } : {}),
  }
}

/** 僅回傳已完成的放棄或復原。已消耗的票證不能用來重做操作。 */
export async function readGoalDraftOutcome(db: D1Database, userId: string, id: string) {
  return db
    .prepare(`SELECT id, status FROM goal_drafts
 WHERE id=? AND user_id=? AND ${ACTIVE_OWNER_SQL} AND (
   (status='discarded' AND discarded_at IS NOT NULL AND expires_at > ${DB_NOW_SQL})
   OR (status='undone' AND undone_at IS NOT NULL AND undo_expires_at > ${DB_NOW_SQL})
 )`)
    .bind(id, userId)
    .first<GoalDraftOutcome>()
}
