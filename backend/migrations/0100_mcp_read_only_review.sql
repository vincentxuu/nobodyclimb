ALTER TABLE mcp_server ADD COLUMN config_revision INTEGER NOT NULL DEFAULT 0 CHECK (config_revision >= 0);
-- 伺服器的唯讀提示不代表管理員已核准。舊快照需重新探索，預設一律停用工具呼叫。
ALTER TABLE tool_snapshot ADD COLUMN read_only_hint INTEGER NOT NULL DEFAULT 0 CHECK (read_only_hint IN (0, 1));
ALTER TABLE tool_snapshot ADD COLUMN read_only_approved_at TEXT;
ALTER TABLE tool_snapshot ADD COLUMN read_only_revision INTEGER NOT NULL DEFAULT 0;

-- 管理員可能分頁檢視伺服器與工具。版本綁定畫面上的設定，健康檢查不影響版本。
CREATE TRIGGER IF NOT EXISTS advance_mcp_server_config_revision
AFTER UPDATE OF tenant_id, name, description, url, transport, auth_type, secret_ref, enabled, source_plugin_id ON mcp_server
WHEN (OLD.tenant_id, OLD.name, OLD.description, OLD.url, OLD.transport, OLD.auth_type, OLD.secret_ref, OLD.enabled, OLD.source_plugin_id)
  IS NOT (NEW.tenant_id, NEW.name, NEW.description, NEW.url, NEW.transport, NEW.auth_type, NEW.secret_ref, NEW.enabled, NEW.source_plugin_id)
BEGIN
  UPDATE mcp_server SET config_revision = OLD.config_revision + 1 WHERE id = NEW.id;
END;

-- 連線目標或權限變更後，先前探索到的工具不代表新服務，不能沿用舊核准。
CREATE TRIGGER IF NOT EXISTS retire_mcp_snapshots_on_server_change
AFTER UPDATE OF tenant_id, name, url, transport, auth_type, secret_ref ON mcp_server
WHEN (OLD.tenant_id, OLD.name, OLD.url, OLD.transport, OLD.auth_type, OLD.secret_ref)
  IS NOT (NEW.tenant_id, NEW.name, NEW.url, NEW.transport, NEW.auth_type, NEW.secret_ref)
BEGIN
  UPDATE tool_snapshot SET removed_at = datetime('now')
  WHERE server_id = OLD.id AND removed_at IS NULL;
END;

CREATE TRIGGER IF NOT EXISTS revoke_mcp_reviews_on_disable
AFTER UPDATE OF enabled ON mcp_server
WHEN OLD.enabled IS NOT NEW.enabled AND NEW.enabled IS NOT 1
BEGIN
  UPDATE tool_snapshot SET read_only_approved_at = NULL, read_only_revision = read_only_revision + 1
  WHERE server_id = OLD.id AND removed_at IS NULL;
END;

-- 相同內容定期更新 last_seen_at 不影響核准。每次撤回都推進版本，舊分頁不得重新啟用。
CREATE TRIGGER IF NOT EXISTS revoke_mcp_review_on_tool_change
AFTER UPDATE OF server_id, tool_name, qualified_key, description, input_schema, schema_hash, removed_at, read_only_hint ON tool_snapshot
WHEN (OLD.server_id, OLD.tool_name, OLD.qualified_key, OLD.description, OLD.input_schema, OLD.schema_hash, OLD.removed_at, OLD.read_only_hint)
  IS NOT (NEW.server_id, NEW.tool_name, NEW.qualified_key, NEW.description, NEW.input_schema, NEW.schema_hash, NEW.removed_at, NEW.read_only_hint)
BEGIN
  UPDATE tool_snapshot SET read_only_approved_at = NULL, read_only_revision = read_only_revision + 1
  WHERE id = NEW.id;
END;
