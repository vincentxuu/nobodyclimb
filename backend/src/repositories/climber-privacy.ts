import type { ClimberPrivacy, ClimberPrivacyChange } from '@nobodyclimb/schemas'
import { generateId } from '../utils/id'

// 年齡由帳號本人填寫。未設定、未知或停權都不符合成年條件。
export const ACTIVE_ADULTS_SQL = `SELECT p.user_id,p.revision
 FROM climber_privacy_settings p JOIN users u ON u.id=p.user_id
 WHERE p.age_band='adult' AND u.is_active=1`

// M7／M10 陌生人接觸的必要條件。兩個參數依序為發送者、接收者。
// 模組需在同一條寫入中套用，保存雙方版本，收件、通知和接受時重驗。
// 此處不授予聯絡權限，仍要另驗資源、封鎖、同意與身分。互追不視為認識。
export const STRANGER_CONTACT_SQL = `SELECT sender.user_id AS sender_id, recipient.user_id AS recipient_id,
 sender.revision AS sender_revision, recipient.revision AS recipient_revision
 FROM (${ACTIVE_ADULTS_SQL}) sender JOIN (${ACTIVE_ADULTS_SQL}) recipient
 ON sender.user_id<>recipient.user_id
 WHERE sender.user_id=? AND recipient.user_id=?`

// inbox 是模組的邀請表別名。每次讀取、排程通知與接受時，在同一條 SQL 內比對收件人和原版本。
export const CURRENT_CONTACT_SQL = `EXISTS (SELECT 1 FROM (${STRANGER_CONTACT_SQL}) eligible
 WHERE eligible.sender_id=inbox.sender_id AND eligible.recipient_id=inbox.recipient_id
 AND eligible.sender_revision=inbox.sender_revision AND eligible.recipient_revision=inbox.recipient_revision)`

// 約爬查詢另加此條件。post.user_id 為貼文作者，參數為已驗證的閱覽者。
export const STRANGER_LISTING_SQL = `EXISTS (
 SELECT 1 FROM (${ACTIVE_ADULTS_SQL}) viewer JOIN (${ACTIVE_ADULTS_SQL}) author
 ON author.user_id<>viewer.user_id
 WHERE viewer.user_id=? AND author.user_id=post.user_id
)`

// 建立紀錄時直接在 INSERT 中讀取當下設定，避免覆用其他分頁的過期偏好。
export const ASCENT_DEFAULT_SQL = `COALESCE((SELECT age_band='adult' AND ascent_visibility<>'private'
  FROM climber_privacy_settings WHERE user_id=?),0)`

export async function readClimberPrivacy(
  db: D1Database,
  userId: string
): Promise<ClimberPrivacy | null> {
  const row = await db
    .prepare(`SELECT COALESCE(p.age_band,'unknown') AS age_band,
 COALESCE(p.ascent_visibility,'default') AS ascent_visibility,COALESCE(p.revision,0) AS revision,
 ${ASCENT_DEFAULT_SQL} AS default_is_public
 FROM users u LEFT JOIN climber_privacy_settings p ON p.user_id=u.id
 WHERE u.id=? AND u.is_active=1`)
    .bind(userId, userId)
    .first<ClimberPrivacyChange & { default_is_public: number }>()
  return row ? { ...row, default_is_public: row.default_is_public === 1 } : null
}

export async function changeClimberPrivacy(
  db: D1Database,
  userId: string,
  change: ClimberPrivacyChange
) {
  const { age_band, ascent_visibility, revision } = change
  const updated =
    revision === 0
      ? await db
          .prepare(`INSERT INTO climber_privacy_settings(id,user_id,age_band,ascent_visibility)
 SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1)
 ON CONFLICT(user_id) DO NOTHING RETURNING id`)
          .bind(generateId(), userId, age_band, ascent_visibility, userId)
          .first()
      : await db
          .prepare(`UPDATE climber_privacy_settings SET age_band=?,ascent_visibility=?,revision=revision+1
 WHERE user_id=? AND revision=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1) RETURNING id`)
          .bind(age_band, ascent_visibility, userId, revision, userId)
          .first()
  // 寫入時用同一條 SQL 檢查帳號。回讀時再區分停權和版本衝突。
  const current = await readClimberPrivacy(db, userId)
  if (!current) return null
  return updated ? current : 'conflict'
}
