-- 只升級 0076 的原始內建版本。保留已發布版本、釘選、管理員版本與停用設定。
INSERT INTO skill_version (
  id, skill_id, version_number, name, description, allowed_tools, content_hash, status, published_at
)
SELECT
  sv.id || '_g5', s.id, 2, sv.name, sv.description,
  json_insert(sv.allowed_tools, '$[#]', CASE s.slug WHEN 'coaching' THEN 'suggest_training' ELSE 'recommend' END),
  'seed-g5-' || s.slug, 'published', datetime('now')
FROM skill s JOIN skill_version sv ON sv.id = s.latest_version_id AND sv.skill_id = s.id
WHERE s.source = 'builtin' AND s.tenant_id = 'default' AND s.scope = 'org'
  AND sv.content_hash = 'seed' AND sv.status = 'published' AND sv.version_number = 1
  AND sv.body IS NULL AND sv.metadata IS NULL
  AND ((s.id = 'sk_coaching' AND s.slug = 'coaching' AND sv.id = 'skv_coaching_1' AND sv.allowed_tools = '["coaching_agent"]')
    OR (s.id = 'sk_recommend' AND s.slug = 'recommend' AND sv.id = 'skv_recommend_1' AND sv.allowed_tools = '["recommend_agent"]'))
  AND NOT EXISTS (SELECT 1 FROM skill_version v WHERE v.skill_id = s.id AND v.version_number > 1);

UPDATE skill SET latest_version_id = latest_version_id || '_g5'
WHERE id IN ('sk_coaching', 'sk_recommend')
  AND latest_version_id IN ('skv_coaching_1', 'skv_recommend_1')
  AND EXISTS (
    SELECT 1 FROM skill_version v WHERE v.id = skill.latest_version_id || '_g5'
      AND v.skill_id = skill.id AND v.status = 'published' AND v.content_hash = 'seed-g5-' || skill.slug
  );
