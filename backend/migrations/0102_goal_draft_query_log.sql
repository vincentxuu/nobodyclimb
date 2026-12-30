-- 僅交付新卡時綁定伺服器的查詢 ID。舊草稿無法核實來源，不回填或延長保留期限。
-- 日誌可能先清理或寫入失敗，不讓日誌的存續影響草稿。
ALTER TABLE goal_drafts ADD COLUMN query_log_id TEXT;

-- 重送換票時一併解除舊查詢綁定。本人續編會同時更換 recovery_id，仍歸原提案。
DROP TRIGGER IF EXISTS invalidate_goal_draft_recovery;
CREATE TRIGGER IF NOT EXISTS invalidate_goal_draft_recovery
AFTER UPDATE OF approval_token_hash, payload ON goal_drafts
WHEN OLD.recovery_id IS NOT NULL AND NEW.recovery_id IS OLD.recovery_id
  AND (NEW.approval_token_hash IS NOT OLD.approval_token_hash OR NEW.payload IS NOT OLD.payload)
BEGIN
  UPDATE goal_drafts SET recovery_id=NULL, query_log_id=NULL WHERE id=NEW.id;
END;
