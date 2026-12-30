-- 僅記住成功建立的操作。接收人刪帳會刪除分享，但不得讓原操作再次生效。
-- 因此 share_id 不連動刪除，分享者刪帳時才清除操作紀錄。
CREATE TABLE IF NOT EXISTS consent_share_operations (
  share_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation_id TEXT NOT NULL CHECK (length(trim(operation_id)) > 0 AND operation_id = trim(operation_id)),
  UNIQUE (user_id, operation_id)
);
