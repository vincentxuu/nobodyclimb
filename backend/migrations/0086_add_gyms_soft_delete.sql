-- 岩館營業狀態與軟刪除
-- status：active 營業中 / closed 已歇業 / suspended 暫停開放 / unverified 待確認
-- 已歇業（status = 'closed'）與已刪除（deleted_at 有值）的岩館不在前台顯示，只有後台看得到
ALTER TABLE gyms ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('active', 'closed', 'suspended', 'unverified'));
ALTER TABLE gyms ADD COLUMN closed_at TEXT;
ALTER TABLE gyms ADD COLUMN status_note TEXT;
ALTER TABLE gyms ADD COLUMN status_checked_at TEXT;
ALTER TABLE gyms ADD COLUMN deleted_at TEXT;

CREATE INDEX IF NOT EXISTS idx_gyms_visibility ON gyms(deleted_at, status);
