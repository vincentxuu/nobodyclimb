-- 保留舊工具的設定與停用狀態。統計留在原列，不複製到草稿工具。
-- 已發佈的 skill_version 不可改寫，舊 allowed_tools 名稱由 db-registry 展開。
INSERT OR IGNORE INTO tools (id, name, description, parameters, enabled, category, tags,
                   description_override, config, source, requires_auth)
SELECT hex(randomblob(16)), 'draft_goal_change', '起草攀岩目標變更，等待本人確認',
       '{}', enabled, category, tags, description_override, config, source, 1
FROM tools WHERE name = 'manage_goals' AND source = 'builtin';

UPDATE tools
SET name = 'list_goals', description = '查詢攀岩目標與進度',
    requires_auth = 1, updated_at = datetime('now')
WHERE name = 'manage_goals' AND source = 'builtin';
