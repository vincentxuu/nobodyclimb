-- 攀岩目標模組的草稿（PRD §5.1：草稿歸業務模組管理，非集中式 AI 草稿表）
-- operation_id：同一次操作的識別碼，重送時沿用，避免產生多張有效草稿
-- 目標草稿操作紀錄（只存票證雜湊、草稿與 undo 必要快照，不存對話與原始票證）
-- approval_token_hash / undo_token_hash 皆為隨機高熵票證的 SHA-256 雜湊
-- status: pending 待確認 / confirmed 已套用 / discarded 已捨棄 / undone 已復原
CREATE TABLE IF NOT EXISTS goal_drafts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('create', 'progress', 'achieve')),
  goal_id TEXT,
  payload TEXT NOT NULL,
  operation_id TEXT,
  goal_title TEXT,
  approval_token_hash TEXT NOT NULL,
  undo_token_hash TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'discarded', 'undone')),
  expires_at TEXT NOT NULL,
  undo_expires_at TEXT,
  snapshot TEXT,
  goal_revision TEXT,
  created_at TEXT NOT NULL,
  confirmed_at TEXT,
  discarded_at TEXT,
  undone_at TEXT,
  CHECK (action = 'create' OR goal_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_goal_drafts_user ON goal_drafts(user_id);
CREATE INDEX IF NOT EXISTS idx_goal_drafts_expiry ON goal_drafts(COALESCE(undo_expires_at, expires_at));
CREATE UNIQUE INDEX IF NOT EXISTS idx_goal_drafts_operation ON goal_drafts(user_id, operation_id) WHERE operation_id IS NOT NULL;
