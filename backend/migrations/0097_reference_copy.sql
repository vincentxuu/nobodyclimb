ALTER TABLE bucket_list_references ADD COLUMN copy_item_id TEXT REFERENCES bucket_list_items(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_bucket_reference_copy ON bucket_list_references(copy_item_id);

-- 舊資料缺少副本關聯，不以標題或時間推測引用者的公開意願。
CREATE VIEW IF NOT EXISTS public_bucket_references AS
SELECT r.id, r.source_item_id, r.target_biography_id, r.created_at, b.user_id AS actor_id,
       b.name AS referencer_name, b.avatar_url AS referencer_avatar, b.slug AS referencer_slug
FROM bucket_list_references r
JOIN bucket_list_items copy ON copy.id = r.copy_item_id AND copy.biography_id = r.target_biography_id
JOIN biographies b ON b.id = r.target_biography_id
JOIN users u ON u.id = b.user_id
JOIN climber_privacy_settings p ON p.user_id = b.user_id
WHERE copy.is_public = 1 AND b.visibility = 'public' AND u.is_active = 1 AND p.age_band = 'adult';
