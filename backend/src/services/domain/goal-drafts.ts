import {
  type GoalDraft,
  type GoalDraftCard,
  type GoalDraftConfirmation,
  goalDraftSchema,
} from '@nobodyclimb/schemas'
import { generateId } from '../../utils/id'
import { taipeiToday } from '../../utils/taipei-date'

/** 草稿票證有效期（24 小時） */
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000
/** 復原票證有效期（24 小時） */
const UNDO_TTL_MS = 24 * 60 * 60 * 1000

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
  id: string
  user_id: string
  action: GoalDraft['action']
  goal_id: string | null
  payload: string
  operation_id: string | null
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

const PENDING_DRAFT_SQL = `payload = ? AND id = ? AND user_id = ? AND approval_token_hash = ? AND status = 'pending' AND expires_at > ? AND action = ? AND goal_id IS ?`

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
  let goalId: string | null = null
  let goalRevision: string | null = null
  let goalTitle: string

  if (draft.action === 'create') {
    goalTitle = draft.title
  } else {
    const goal = await findOwnedActiveGoal(db, draft.goal_id, userId)
    if (!goal) {
      throw new GoalDraftError(404, 'Not Found', '找不到本人進行中的目標')
    }
    goalId = goal.id
    goalRevision = await sha256Hex(JSON.stringify(snapshotFromRow(goal)))
    goalTitle = goal.title
  }

  const approvalToken = generateSecretToken()
  const serialized = JSON.stringify(draft)
  const now = new Date()
  const createdAt = now.toISOString()
  const expiresAt = new Date(now.getTime() + DRAFT_TTL_MS).toISOString()
  const card = (id: string): GoalDraftCard => ({
    id,
    module: 'goals',
    operation_id: operationId ?? id,
    payload: draft,
    approval_token: approvalToken,
    expires_at: expiresAt,
    goal_title: goalTitle,
  })

  // 隨建立新草稿分批清掉到期資料，避免長期留存目標快照。
  const cleanup = db
    .prepare(`DELETE FROM goal_drafts WHERE id IN (
      SELECT id FROM goal_drafts WHERE COALESCE(undo_expires_at, expires_at) <= ? LIMIT 100
    )`)
    .bind(createdAt)

  if (operationId) {
    const existing = await db
      .prepare(
        'SELECT id, status, action, goal_id FROM goal_drafts WHERE user_id = ? AND operation_id = ?'
      )
      .bind(userId, operationId)
      .first<Pick<GoalDraftRow, 'id' | 'status' | 'action' | 'goal_id'>>()
    if (existing) {
      // 同一操作必須是同一種變更、同一個目標，否則不沿用，避免改寫成別的草稿
      if (existing.action !== draft.action || existing.goal_id !== goalId) {
        throw new GoalDraftError(409, 'Conflict', '操作識別碼已用於其他變更')
      }
      if (existing.status !== 'pending') {
        throw new GoalDraftError(409, 'Conflict', '此操作已處理，不會重複建立草稿')
      }
      const approvalTokenHash = await approvalHash(existing.id, userId, serialized, approvalToken)
      // 只更新仍待確認的同一筆：確認與重送同時發生時只有一方成功
      const result = await db
        .prepare(
          `UPDATE goal_drafts
           SET action = ?, goal_id = ?, payload = ?, goal_title = ?, approval_token_hash = ?,
               expires_at = ?, goal_revision = ?
           WHERE id = ? AND user_id = ? AND operation_id = ? AND status = 'pending'
             AND action = ? AND goal_id IS ?`
        )
        .bind(
          draft.action,
          goalId,
          serialized,
          goalTitle,
          approvalTokenHash,
          expiresAt,
          goalRevision,
          existing.id,
          userId,
          operationId,
          draft.action,
          goalId
        )
        .run()
      if (!result.meta.changes) {
        throw new GoalDraftError(409, 'Conflict', '此操作已處理，不會重複建立草稿')
      }
      return card(existing.id)
    }
  }

  const id = generateId()
  const approvalTokenHash = await approvalHash(id, userId, serialized, approvalToken)
  try {
    await db.batch([
      cleanup,
      db
        .prepare(
          `INSERT INTO goal_drafts (
           id, user_id, action, goal_id, payload, operation_id, goal_title, approval_token_hash,
           status, expires_at, created_at, goal_revision
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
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
          goalRevision
        ),
    ])
  } catch (error) {
    // 兩個重送同時建立：唯一索引擋下後者，回報衝突而不是多一張
    if (operationId && String(error).includes('UNIQUE')) {
      throw new GoalDraftError(409, 'Conflict', '同一操作的草稿正在建立，請稍候再試')
    }
    throw error
  }

  return card(id)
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
  assertTargetDateNotPast(parsed)

  const now = new Date()
  const nowIso = now.toISOString()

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

  const undoToken = generateSecretToken()
  const undoTokenHash = await sha256Hex(undoToken)
  const undoExpiresAt = new Date(now.getTime() + UNDO_TTL_MS).toISOString()
  const attemptAt = nowIso

  const pendingExistsSql = `EXISTS (
    SELECT 1 FROM goal_drafts WHERE ${PENDING_DRAFT_SQL}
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
         WHERE ${pendingExistsSql}`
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
             AND ${pendingExistsSql}`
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
             AND ${pendingExistsSql}`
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
  const claimStatement = db
    .prepare(
      `UPDATE goal_drafts
       SET status = 'confirmed', goal_id = ?, confirmed_at = ?, undo_token_hash = ?,
           undo_expires_at = ?, snapshot = ?
       WHERE ${PENDING_DRAFT_SQL}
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
      JSON.stringify(snapshot),
      ...pendingParams,
      goalId,
      userId,
      ...snapshotParams(after)
    )

  const [mutation, claim] = await db.batch([mutationStatement, claimStatement])
  if (mutation.meta.changes !== 1 || claim.meta.changes !== 1) {
    throw new GoalDraftError(409, 'Conflict', '草稿狀態已變更或目標已更新，請重試')
  }

  return { goal_id: goalId, undo_token: undoToken }
}

/** 捨棄尚未確認的草稿。 */
export async function discardGoalDraft(
  db: D1Database,
  userId: string,
  draftId: string,
  approvalToken: string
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

  const result = await db
    .prepare(
      `UPDATE goal_drafts
       SET status = 'discarded', discarded_at = ?
       WHERE id = ? AND user_id = ? AND approval_token_hash = ? AND status = 'pending'
         AND expires_at > ?`
    )
    .bind(nowIso, draftId, userId, tokenHash, nowIso)
    .run()

  if (result.meta.changes !== 1) {
    throw new GoalDraftError(409, 'Conflict', '草稿狀態已變更')
  }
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

  const draftPredicate = `id = ? AND user_id = ? AND undo_token_hash = ? AND status = 'confirmed' AND undo_expires_at > ?`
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
             SELECT 1 FROM goal_drafts WHERE ${draftPredicate}
           )`
      )
      .bind(goalId, userId, ...snapshotParams(snapshot.after), ...draftParams)

    claimStatement = db
      .prepare(
        `UPDATE goal_drafts
         SET status = 'undone', undone_at = ?
         WHERE ${draftPredicate}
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
             SELECT 1 FROM goal_drafts WHERE ${draftPredicate}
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
         SET status = 'undone', undone_at = ?
         WHERE ${draftPredicate}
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
}
