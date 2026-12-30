-- 逐次記錄本人決定。沒有紀錄等同未同意，重新同意產生新版本。
CREATE TABLE IF NOT EXISTS consent_records (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('health','pt','location','reflection')),
  revision INTEGER NOT NULL CHECK (revision > 0),
  granted INTEGER NOT NULL CHECK (granted IN (0,1)),
  pt_resources TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(pt_resources) AND json_type(pt_resources)='array'
      AND CASE WHEN scope='pt' AND granted=1 THEN json_array_length(pt_resources) BETWEEN 1 AND 4
        ELSE json_array_length(pt_resources)=0 END),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(user_id, scope, revision)
);

-- 一次只授權一項資源給一位已登入的接收人，不在此保存內容。
CREATE TABLE IF NOT EXISTS consent_shares (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  revision INTEGER NOT NULL,
  health_revision INTEGER,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL CHECK (length(trim(resource_id)) > 0),
  expires_at TEXT NOT NULL CHECK (julianday(expires_at) IS NOT NULL),
  revoked_at TEXT,
  CHECK (user_id <> recipient_id),
  CHECK ((scope = 'pt' AND resource_type IN ('injury_summary','pain_log','rehab_log') AND health_revision IS NOT NULL)
      OR (scope = 'pt' AND resource_type = 'ascent' AND health_revision IS NULL)
      OR (scope = 'location' AND resource_type = 'trip' AND health_revision IS NULL)
      OR (scope = 'reflection' AND resource_type = 'reflection' AND health_revision IS NULL)),
  FOREIGN KEY (user_id, scope, revision) REFERENCES consent_records(user_id, scope, revision) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_consent_shares_owner ON consent_shares(user_id, revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_consent_shares_recipient ON consent_shares(recipient_id, revoked_at);

-- 任一方停用時在同一交易撤銷；重新啟用需另行分享。
CREATE TRIGGER IF NOT EXISTS revoke_shares_on_account_disable
AFTER UPDATE OF is_active ON users
WHEN NEW.is_active IS NOT 1
BEGIN
  UPDATE consent_shares SET revoked_at = datetime('now')
  WHERE revoked_at IS NULL AND (user_id = NEW.id OR recipient_id = NEW.id);
END;

-- 僅在決定改變時撤銷已取消的類別，避免每次讀取都掃描完整歷史。
CREATE TRIGGER IF NOT EXISTS revoke_removed_pt_shares
AFTER INSERT ON consent_records
WHEN NEW.scope='pt'
BEGIN
  UPDATE consent_shares SET revoked_at=NEW.updated_at
  WHERE user_id=NEW.user_id AND scope='pt' AND revoked_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM json_each(NEW.pt_resources) r WHERE r.value=consent_shares.resource_type);
END;

-- 同一識別碼再次使用，或曾改變分享欄位，都需要重新分享。
CREATE TRIGGER IF NOT EXISTS revoke_deleted_ascent_shares
AFTER DELETE ON user_route_ascents
BEGIN
  UPDATE consent_shares SET revoked_at=datetime('now')
  WHERE user_id=OLD.user_id AND revoked_at IS NULL AND scope='pt'
    AND resource_type='ascent' AND resource_id=OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS revoke_changed_ascent_shares
AFTER UPDATE OF id,user_id,ascent_type,attempts_count ON user_route_ascents
WHEN OLD.id IS NOT NEW.id OR OLD.user_id IS NOT NEW.user_id
  OR OLD.ascent_type IS NOT NEW.ascent_type OR OLD.attempts_count IS NOT NEW.attempts_count
BEGIN
  UPDATE consent_shares SET revoked_at=datetime('now')
  WHERE user_id=OLD.user_id AND revoked_at IS NULL AND scope='pt'
    AND resource_type='ascent' AND resource_id=OLD.id;
END;
