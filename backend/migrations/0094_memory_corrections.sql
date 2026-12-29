ALTER TABLE user_ai_memory ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE user_ai_memory ADD COLUMN source TEXT NOT NULL DEFAULT 'automatic' CHECK (source IN ('automatic', 'manual'));
ALTER TABLE user_ai_memory ADD COLUMN source_message_id TEXT REFERENCES chat_messages(id) ON DELETE SET NULL;
ALTER TABLE user_ai_memory ADD COLUMN observed_at TEXT;

-- 只記錄變更的時間、版本和方式，刪除記憶時一併清除，不留舊內容。
CREATE TABLE IF NOT EXISTS ai_memory_changes (
  memory_id TEXT NOT NULL REFERENCES user_ai_memory(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  source TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  PRIMARY KEY (memory_id, revision)
);

CREATE TRIGGER IF NOT EXISTS ai_memory_changed
AFTER UPDATE OF revision ON user_ai_memory
WHEN NEW.revision > OLD.revision
BEGIN
  INSERT INTO ai_memory_changes (memory_id, revision, source, changed_at)
  VALUES (NEW.id, NEW.revision, NEW.source, NEW.updated_at);
END;

-- 每個帳號與記憶類別最多一筆刪除時間，防止較早啟動的背景工作重建記憶。
CREATE TABLE IF NOT EXISTS ai_memory_deletions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  memory_key TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  PRIMARY KEY (user_id, memory_key)
);
CREATE TRIGGER IF NOT EXISTS ai_memory_deleted
AFTER DELETE ON user_ai_memory
WHEN EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id)
BEGIN
  INSERT INTO ai_memory_deletions (user_id, memory_key, deleted_at)
  VALUES (OLD.user_id, OLD.memory_key, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ON CONFLICT(user_id, memory_key) DO UPDATE SET deleted_at = excluded.deleted_at;
END;
