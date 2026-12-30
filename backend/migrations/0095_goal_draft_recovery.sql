-- 僅通過整輪輸出檢查的卡片可由目標頁找回。既有列沒有交付證據，維持 NULL。
ALTER TABLE goal_drafts ADD COLUMN recovery_id TEXT;
CREATE INDEX IF NOT EXISTS idx_goal_drafts_recovery ON goal_drafts(user_id,expires_at)
WHERE status='pending' AND recovery_id IS NOT NULL;

-- 模型重送換票後，舊交付狀態立即失效。本人主動續編時會同時換發新的版本識別碼。
CREATE TRIGGER IF NOT EXISTS invalidate_goal_draft_recovery
AFTER UPDATE OF approval_token_hash, payload ON goal_drafts
WHEN OLD.recovery_id IS NOT NULL AND NEW.recovery_id IS OLD.recovery_id
  AND (NEW.approval_token_hash IS NOT OLD.approval_token_hash OR NEW.payload IS NOT OLD.payload)
BEGIN
  UPDATE goal_drafts SET recovery_id=NULL WHERE id=NEW.id;
END;
