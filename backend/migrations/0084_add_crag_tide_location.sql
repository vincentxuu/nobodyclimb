-- Migration: 0084_add_crag_tide_location
-- Description: 岩場對應的 CWA 潮汐預報點代碼（F-A0021-001 的 LocationId），沒有設定的岩場不顯示潮汐

ALTER TABLE crags ADD COLUMN tide_location_id TEXT;

-- 龍洞：潛點龍洞南口水域 C 區（距岩場約 700 公尺）
UPDATE crags SET tide_location_id = 'N00400' WHERE id = 'longdong';
-- 墾丁：潛點船帆石（距岩場約 300 公尺）
UPDATE crags SET tide_location_id = 'N01100' WHERE id = 'kenting';
