-- 年齡段與公開個人資料分開，避免公開查詢連帶回傳。
CREATE TABLE IF NOT EXISTS climber_privacy_settings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  age_band TEXT NOT NULL DEFAULT 'unknown' CHECK (age_band IN ('unknown','under_18','adult')),
  ascent_visibility TEXT NOT NULL DEFAULT 'default' CHECK (ascent_visibility IN ('default','private','public')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  CHECK (age_band = 'adult' OR ascent_visibility <> 'public')
);

-- 只重算含非公開評分的路線，不修改使用者既有的公開選擇。
UPDATE routes SET
  community_rating_avg = (SELECT AVG(rating) FROM user_route_ascents WHERE route_id = routes.id AND is_public = 1),
  community_rating_count = (SELECT COUNT(rating) FROM user_route_ascents WHERE route_id = routes.id AND is_public = 1)
WHERE id IN (SELECT route_id FROM user_route_ascents WHERE is_public IS NOT 1 AND rating IS NOT NULL);
