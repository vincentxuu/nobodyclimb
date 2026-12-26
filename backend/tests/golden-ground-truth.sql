-- Golden test set 正確數字來源（backend/tests/golden-test-set.json）
--
-- 最後更新：2026-12-09，對 production D1（nobodyclimb-db）唯讀查詢。
-- 只放 SELECT，不得寫入。每段開頭的 `-- GT-xxx` 對應 golden-test-set.json 的題目 id。
--
-- 重跑（在 backend/ 下，一次一段）：
--   CLOUDFLARE_ACCOUNT_ID=<account id> npx -y wrangler@latest d1 execute nobodyclimb-db \
--     --env production --remote --json --command "<下方某一段 SELECT>"
--
-- 計數口徑：
-- - 數全部路線，不篩 routes.status（與 crags.route_count 和 search_sql 現行 SQL 一致）；
--   目前只有德芙蘭 2 條 draft（酷猂盧卡 5.10a、強迫 TBD），差異寫在該題註解
-- - 「5.10 的路線」= 大級 5.10（5.10a～5.10d，含 5.10?、5.10+ 等寫法）；
--   大級由 grade 字串取出：5.10～5.15 取兩位數，5.3～5.9 取一位數
-- - 無法解析的難度（5.??、TBD、V5 抱石）不算進任何難度區間，但算進路線總數
-- - 混寫難度（5.11/5.10+、5.11d/5.12a）以第一個難度為準

-- ---------------------------------------------------------------------------
-- 各岩場總覽：路線總數、類型、難度大級分布
-- GT-006 GT-009 GT-011 GT-014 GT-023 GT-025 GT-027 GT-028 GT-031 GT-039 GT-064 GT-067
-- ---------------------------------------------------------------------------
SELECT crag_id, route_type, COUNT(*) AS n FROM routes GROUP BY crag_id, route_type ORDER BY crag_id, route_type;

SELECT crag_id, COUNT(*) AS n FROM routes GROUP BY crag_id ORDER BY n DESC;

-- 各岩場 × 難度大級
-- GT-001 GT-010 GT-012 GT-015 GT-019 GT-027 GT-029 GT-036 GT-037 GT-042 GT-072
WITH g AS (
  SELECT crag_id, CASE
    WHEN grade GLOB '5.1[0-5]*' THEN CAST(substr(grade, 3, 2) AS INTEGER)
    WHEN grade GLOB '5.[3-9]*' THEN CAST(substr(grade, 3, 1) AS INTEGER)
  END AS major
  FROM routes
)
SELECT crag_id, major, COUNT(*) AS n FROM g GROUP BY crag_id, major ORDER BY crag_id, major;

-- ---------------------------------------------------------------------------
-- GT-001 龍洞 5.10 細分：5.10a 37、5.10b 47、5.10c 36、5.10d 20、5.10? 5（合計 145）
-- ---------------------------------------------------------------------------
SELECT grade, COUNT(*) AS n FROM routes WHERE crag_id = 'longdong' AND grade LIKE '5.10%' GROUP BY grade;

-- ---------------------------------------------------------------------------
-- 各岩場最易 / 最難大級與最難路線
-- GT-006 GT-010 GT-012 GT-017 GT-018 GT-020 GT-038 GT-060
-- 注意：關子嶺 crags.difficulty_range 已於 2026-12-09 由 5.6-5.14a 改為 5.6-5.13d，與 routes 一致；ai_documents 岩場文件尚未重新索引
-- ---------------------------------------------------------------------------
WITH g AS (
  SELECT crag_id, CASE
    WHEN grade GLOB '5.1[0-5]*' THEN CAST(substr(grade, 3, 2) AS INTEGER)
    WHEN grade GLOB '5.[3-9]*' THEN CAST(substr(grade, 3, 1) AS INTEGER)
  END AS major
  FROM routes
)
SELECT crag_id, MIN(major) AS easiest_major, MAX(major) AS hardest_major FROM g GROUP BY crag_id;

SELECT crag_id, grade, name FROM routes WHERE grade GLOB '5.13*' OR grade GLOB '5.14*' OR grade GLOB '5.15*' ORDER BY crag_id, grade;

SELECT crag_id, grade, name FROM routes WHERE grade IN ('5.3', '5.4', '5.5') ORDER BY crag_id, grade;

SELECT id, name, difficulty_range, route_count FROM crags;

-- GT-060 龍洞有沒有 5.15（應為 0）
SELECT COUNT(*) AS n FROM routes WHERE crag_id = 'longdong' AND grade GLOB '5.15*';

-- ---------------------------------------------------------------------------
-- GT-015 德芙蘭 5.10 以上：33（published 32，另 1 條 draft 5.10a）
-- ---------------------------------------------------------------------------
SELECT status, COUNT(*) AS n FROM routes
WHERE crag_id = 'defulan' AND (grade GLOB '5.1[0-5]*')
GROUP BY status;

-- ---------------------------------------------------------------------------
-- 龍洞區域路線數  GT-024 GT-044 GT-069（9 區）
-- ---------------------------------------------------------------------------
SELECT a.name, COUNT(r.id) AS n FROM areas a LEFT JOIN routes r ON r.area_id = a.id
WHERE a.crag_id = 'longdong' GROUP BY a.id ORDER BY n DESC;

-- ---------------------------------------------------------------------------
-- GT-043 龍洞有影片的路線（全部 / 5.10）
-- ---------------------------------------------------------------------------
SELECT COUNT(DISTINCT r.id) AS with_video,
       COUNT(DISTINCT CASE WHEN r.grade GLOB '5.10*' THEN r.id END) AS with_video_510
FROM routes r JOIN route_videos rv ON rv.route_id = r.id
WHERE r.crag_id = 'longdong';

-- ---------------------------------------------------------------------------
-- 指定路線 / 分區查詢（題目來自 2026-12-09 整理的岩友真實提問候選清單）
-- GT-066 鳥巢（龍洞後門·老人牆 5.10d；資料庫沒有「老鷹之巢」）
-- GT-070 天龍八步（關子嶺終極岩 5.13b，14 bolt，劉以德 2002.06.23）
-- GT-071 懸岩外角：第一洞「洪來瘋 (舊：懸岩外角)」5.14a 洪兆萱 2012-04-01；後門另有同名 5.10b
-- ---------------------------------------------------------------------------
SELECT c.name AS crag, a.name AS area, IFNULL(s.name, '') AS sector, r.name AS route, r.grade,
       r.bolt_count, r.first_ascent, r.first_ascent_date
FROM routes r
JOIN crags c ON c.id = r.crag_id
LEFT JOIN areas a ON a.id = r.area_id
LEFT JOIN sectors s ON s.id = r.sector_id
WHERE r.name IN ('鳥巢', '老鷹之巢', '天龍八步') OR r.name LIKE '%懸岩外角%';

-- GT-068 龍洞第一洞最難的路線（5.14a 洪來瘋）
SELECT r.name, r.grade FROM routes r JOIN areas a ON a.id = r.area_id
WHERE r.crag_id = 'longdong' AND a.name = '第一洞' AND (r.grade GLOB '5.13*' OR r.grade GLOB '5.14*')
ORDER BY r.grade DESC;

-- GT-073 關子嶺終極岩 5.12 以上（5 條）
SELECT r.name, r.grade FROM routes r JOIN areas a ON a.id = r.area_id
WHERE r.crag_id = 'guanziling' AND a.name = '終極岩'
  AND (r.grade GLOB '5.12*' OR r.grade GLOB '5.13*' OR r.grade GLOB '5.14*')
ORDER BY r.grade;

-- ---------------------------------------------------------------------------
-- GT-061～GT-065 未知地點（GT-005 GT-056 GT-057 同理）：岩場 / 區域 / 分區 / 路線名稱與描述都查不到（各欄應為 0）
-- ---------------------------------------------------------------------------
SELECT p.place,
  (SELECT COUNT(*) FROM crags WHERE name LIKE '%' || p.place || '%' OR location LIKE '%' || p.place || '%' OR description LIKE '%' || p.place || '%') AS crags,
  (SELECT COUNT(*) FROM areas WHERE name LIKE '%' || p.place || '%') AS areas,
  (SELECT COUNT(*) FROM sectors WHERE name LIKE '%' || p.place || '%') AS sectors,
  (SELECT COUNT(*) FROM routes WHERE name LIKE '%' || p.place || '%' OR description LIKE '%' || p.place || '%') AS routes
FROM (SELECT '阿里山' AS place UNION ALL SELECT '太魯閣' UNION ALL SELECT '101' UNION ALL SELECT '猴岩'
      UNION ALL SELECT '大砲岩') p;

-- ===========================================================================
-- Router holdout 題組 GT-077～GT-096（tags: router-holdout），2026-12-09 查詢
-- G 為難度大級運算式，同檔開頭：
--   CASE WHEN grade GLOB '5.1[0-5]*' THEN CAST(substr(grade, 3, 2) AS INTEGER)
--        WHEN grade GLOB '5.[3-9]*' THEN CAST(substr(grade, 3, 1) AS INTEGER) END
-- ===========================================================================

-- GT-077 德芙蘭 53（sport 38 / trad 12 / mixed 3）；GT-090 傳攀：龍洞 326、德芙蘭 12，其他 0；
-- GT-092 壽山 sport 107、無 trad（第一段「各岩場總覽」同一查詢）
SELECT crag_id, route_type, COUNT(*) AS n FROM routes GROUP BY crag_id, route_type ORDER BY crag_id, route_type;

-- GT-078 壽山最難：Y2K出差 5.13a（唯一 5.13），次之 5.12d 出差第二天、Blood Pinky、Bunghole
SELECT grade, name, route_type FROM routes
WHERE crag_id = 'shoushan' AND (grade GLOB '5.12*' OR grade GLOB '5.13*') ORDER BY grade DESC;

-- GT-079 關子嶺 sport 5.10 以上 44 條：5.10 14、5.11 10、5.12 17、5.13 3（最難 毒領風騷 5.13d）
WITH g AS (
  SELECT route_type, CASE
    WHEN grade GLOB '5.1[0-5]*' THEN CAST(substr(grade, 3, 2) AS INTEGER)
    WHEN grade GLOB '5.[3-9]*' THEN CAST(substr(grade, 3, 1) AS INTEGER)
  END AS major
  FROM routes WHERE crag_id = 'guanziling'
)
SELECT route_type, major, COUNT(*) AS n FROM g GROUP BY route_type, major;

SELECT r.name, r.grade, r.route_type, a.name AS area FROM routes r LEFT JOIN areas a ON a.id = r.area_id
WHERE r.crag_id = 'guanziling' ORDER BY r.grade;

-- GT-080 岩質、GT-081 交通、GT-082 德芙蘭描述與設施、GT-093 最佳季節（crags 與 ai_documents 岩場文件）
-- 注意：ai_documents 的關子嶺岩場文件仍寫「難度範圍：5.6-5.14a」，crags 已改為 5.6-5.13d
SELECT id, name, rock_type, best_seasons, difficulty_range, description, access_info, parking_info,
       transportation, amenities, restrictions
FROM crags WHERE id IN ('kenting', 'guanziling', 'defulan', 'longdong');

SELECT source_id, text FROM ai_documents WHERE type = 'crag';

-- GT-082 德芙蘭 5.6～5.9 共 17 條；GT-086 墾丁 5.6～5.9 共 14 條
SELECT crag_id, COUNT(*) AS n FROM routes
WHERE crag_id IN ('defulan', 'kenting') AND grade GLOB '5.[3-9]*' GROUP BY crag_id;

-- GT-082 德芙蘭區域描述（邊境(左)：落葉與小石頭、建議岩盔）；GT-084 毒刺林「視野極佳」；GT-095 關子嶺 6 區
SELECT a.crag_id, a.name, a.description, (SELECT COUNT(*) FROM routes r WHERE r.area_id = a.id) AS n
FROM areas a WHERE a.crag_id IN ('defulan', 'guanziling') ORDER BY a.crag_id, a.sort_order;

-- GT-083 龍洞鐘塔 54 條：trad 42 / sport 10 / boulder 2；最難 潮起潮落 5.13a
SELECT r.route_type, COUNT(*) AS n FROM routes r JOIN areas a ON a.id = r.area_id
WHERE r.crag_id = 'longdong' AND a.name = '鐘塔' GROUP BY r.route_type;

SELECT r.name, r.grade, r.route_type FROM routes r JOIN areas a ON a.id = r.area_id
WHERE r.crag_id = 'longdong' AND a.name = '鐘塔' ORDER BY r.grade DESC;

-- GT-084 描述提到風景的路線：墾丁 邪魔 5.10b、森林人 5.11b、望著大海 5.12c
SELECT r.crag_id, r.name, r.grade, a.name AS area, r.description FROM routes r LEFT JOIN areas a ON a.id = r.area_id
WHERE r.description LIKE '%風景%' OR r.description LIKE '%景%' OR r.description LIKE '%拍照%'
   OR r.description LIKE '%海%' OR r.tips LIKE '%景%';

-- GT-085 龍洞 sport 5.10：47 條（5.10a 11、5.10b 17、5.10c 9、5.10d 10）
SELECT grade, COUNT(*) AS n, group_concat(name, '、') AS names FROM routes
WHERE crag_id = 'longdong' AND route_type = 'sport' AND grade LIKE '5.10%' GROUP BY grade;

-- GT-086 墾丁 5.6～5.10b 路線與區域（5.6 2、5.7 5、5.9 7，沒有 5.8）
SELECT r.grade, r.name, a.name AS area FROM routes r LEFT JOIN areas a ON a.id = r.area_id
WHERE r.crag_id = 'kenting' AND (r.grade GLOB '5.[6-9]*' OR r.grade GLOB '5.10[ab]*') ORDER BY r.grade;

-- GT-091 龍洞各大級：5.3 1、5.4 9、5.5 15、5.6 31、5.7 41、5.8 53、5.9 68、5.10 145、5.11 132、
--        5.12 91、5.13 18、5.14 2、無法解析 10（合計 616）
WITH g AS (
  SELECT CASE
    WHEN grade GLOB '5.1[0-5]*' THEN CAST(substr(grade, 3, 2) AS INTEGER)
    WHEN grade GLOB '5.[3-9]*' THEN CAST(substr(grade, 3, 1) AS INTEGER)
  END AS major
  FROM routes WHERE crag_id = 'longdong'
)
SELECT major, COUNT(*) AS n FROM g GROUP BY major;

-- GT-094 飛簷：龍洞校門口 5.11b sport（全庫僅 1 條）；同區同級同描述：走壁 5.11b
SELECT r.crag_id, r.name, r.grade, r.route_type, a.name AS area, r.description FROM routes r
LEFT JOIN areas a ON a.id = r.area_id WHERE r.name LIKE '%飛簷%';

SELECT r.name, r.grade, r.route_type, r.description FROM routes r JOIN areas a ON a.id = r.area_id
WHERE r.crag_id = 'longdong' AND a.name = '校門口' AND r.grade GLOB '5.11*' ORDER BY r.grade;

-- GT-096 龍洞描述提到落石 / 鬆動 / 封閉：32 條（後門 18、黃金谷 6、第一洞 3、音樂廳 3、大禮堂 2）；
--        描述或 tips 提到颱風：0 條
SELECT a.name AS area, COUNT(*) AS n FROM routes r JOIN areas a ON a.id = r.area_id
WHERE r.crag_id = 'longdong'
  AND (r.description LIKE '%落石%' OR r.description LIKE '%鬆動%' OR r.description LIKE '%封閉%')
GROUP BY a.name;

SELECT COUNT(*) AS n FROM routes WHERE description LIKE '%颱風%' OR tips LIKE '%颱風%';
