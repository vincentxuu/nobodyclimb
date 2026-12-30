-- 只索引有非公開評分的路線，讓正常寫入快速略過保護。
CREATE INDEX IF NOT EXISTS idx_private_ascent_ratings ON user_route_ascents(route_id)
WHERE is_public IS NOT 1 AND rating IS NOT NULL;

-- 修正 0092 執行後被舊版重新寫錯的路線，不改攀登紀錄或其他路線。
UPDATE routes SET community_rating_avg = public_avg, community_rating_count = public_count
FROM (
  SELECT route_id, AVG(rating) FILTER (WHERE is_public = 1) AS public_avg,
         COUNT(rating) FILTER (WHERE is_public = 1) AS public_count
  FROM user_route_ascents
  WHERE route_id IN (SELECT route_id FROM user_route_ascents WHERE is_public IS NOT 1 AND rating IS NOT NULL)
  GROUP BY route_id
)
WHERE id = route_id AND (community_rating_avg, community_rating_count) IS NOT (public_avg, public_count);

-- D1 先升級，舊版 Worker 仍可能把非公開評分算進去。先限單一路線，再篩公開評分。
-- 只修正不一致的值，包含無評分的 NULL。即使開啟遞迴觸發器也不會重複寫入。
CREATE TRIGGER IF NOT EXISTS protect_public_route_ratings
AFTER UPDATE OF community_rating_avg, community_rating_count ON routes
WHEN EXISTS (
  SELECT 1 FROM user_route_ascents WHERE route_id = NEW.id AND is_public IS NOT 1 AND rating IS NOT NULL
)
BEGIN
  UPDATE routes SET community_rating_avg = public_avg, community_rating_count = public_count
  FROM (
    SELECT AVG(rating) FILTER (WHERE is_public = 1) AS public_avg,
           COUNT(rating) FILTER (WHERE is_public = 1) AS public_count
    FROM user_route_ascents WHERE route_id = NEW.id
  )
  WHERE id = NEW.id AND (NEW.community_rating_avg, NEW.community_rating_count) IS NOT (public_avg, public_count);
END;
