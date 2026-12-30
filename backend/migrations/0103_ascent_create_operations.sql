-- 重送僅查找本人同一次新增。刪除攀登紀錄後暫留識別碼，避免舊請求重新建立。
-- 不保存筆記或照片。刪帳時連動清除，其餘由排程按有效期限清理。
CREATE TABLE IF NOT EXISTS ascent_create_operations (
  ascent_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE (user_id, operation_id)
);
CREATE INDEX IF NOT EXISTS idx_ascent_create_operations_expiry ON ascent_create_operations(expires_at);
