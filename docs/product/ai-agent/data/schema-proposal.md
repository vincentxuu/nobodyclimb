# Beta 參考資料 D1 表結構草稿

這是草稿，還不是 migration。實作時走 `add-db-migration` skill。
慣例沿用 `backend/src/db/schema.sql`：`id TEXT PRIMARY KEY`、`latitude`／`longitude REAL`、JSON 陣列存成 TEXT、`created_at TEXT DEFAULT (datetime('now'))`。

每張參考資料表都帶 `source`、`license`、`retrieved_date`，方便日後重匯、標示出處。

## 地點資料一律軟刪除（決策 2026-12-10）

岩館、裝備店、醫療機構、物理治療所、恢復資源、露營場等「地點」表，歇業時只標記，不刪列。每張地點表都加：

| 欄位 | 說明 |
|---|---|
| `status` | `active` / `closed` / `suspended`（暫停營業）/ `unverified` |
| `closed_at` | 歇業日期 YYYY-MM-DD；來源沒寫就 NULL |
| `status_source` | 判定依據網址 |
| `status_checked_at` | 查證日期 |
| `deleted_at` | 只有 `status='closed'` 才填：`closed_at`，未知時用 `status_checked_at` |

顯示規則：

| status | 前台（列表、搜尋、地圖、Beta 推薦、出攀規劃） | 管理後台 |
|---|---|---|
| `active` | 正常顯示 | 顯示 |
| `unverified` | 正常顯示，不加標籤 | 顯示 |
| `suspended` | 正常顯示，加「暫停開放」標籤 | 顯示 |
| `closed` | **完全不顯示** | 顯示，可還原 |

- 前台 API 與 Beta agent 工具的**每一個**查詢都要加 `deleted_at IS NULL`，包括：
  - 列表、單筆（id／slug）、精選
  - 搜尋與自動完成
  - 地圖、統計數字
  - `find_gear_shops`、最近急診、附近營地、岩館推薦等 agent 工具
  - 預算表（例如 `crag_nearest_er`）：重算時要排除 `deleted_at` 不為 NULL 的機構。
- 不依賴 `status != 'closed'` 過濾，一律以 `deleted_at` 為準，避免兩欄不一致時漏網。
- 管理後台的查詢不過濾，能看到 `deleted_at` 不為 NULL 的列，也能還原：把 `deleted_at`、`closed_at` 清空，`status` 改回。
- 管理後台的「刪除」要改成軟刪除：設 `status='closed'`、`deleted_at=date('now')`，不執行 `DELETE`。
- 建議每張表加部分索引：`CREATE INDEX ... ON <table>(...) WHERE deleted_at IS NULL;`
- processed CSV 已帶這五欄（`gyms_missing_from_db.csv`、`gyms_reference_tw.csv`、`gyms_db_status_round2.csv`、`gear_shops.csv`、`pt_clinics.csv`、`er_hospitals_tw.csv`），產生方式見 `scripts/apply_place_status.py`。

### 現有 `gyms` 表要 migration

`backend/src/db/schema.sql` 的 `gyms` 目前沒有這些欄位（只有 `id`、`name`、`address`、`city`……`updated_at`、`district`）。要走 `add-db-migration` skill 新增 migration，草稿：

```sql
ALTER TABLE gyms ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE gyms ADD COLUMN closed_at TEXT;
ALTER TABLE gyms ADD COLUMN status_source TEXT;
ALTER TABLE gyms ADD COLUMN status_checked_at TEXT;
ALTER TABLE gyms ADD COLUMN deleted_at TEXT;
CREATE INDEX IF NOT EXISTS idx_gyms_active ON gyms(city, district) WHERE deleted_at IS NULL;
```

- 加欄之後，現有讀 `gyms` 的前台查詢都要補 `deleted_at IS NULL`（2026-12-10 grep `backend/src`，未改程式）：
  - `routes/gyms.ts`：列表與 COUNT（約第 111、118 行）、精選（159）、依 id（192）、依 slug（233）。
  - `routes/search.ts`：全站搜尋（77）、搜尋建議（182）。
  - `routes/stats.ts`：`gyms_count`（82）。
- `routes/gyms.ts` 第 520 行的管理刪除目前是 `DELETE FROM gyms`，要改成軟刪除。同一支路由也會刪 R2 封面圖，軟刪除時不刪，才能還原。
- 管理後台的建立與更新後讀回（368、403、473、502 行）不加過濾。
- 第一筆要套用的資料：破舊工廠（彰化員林）`status='closed'`，見 `processed/gyms_db_status_round2.csv`（新聞只說 2026-10 結束營運，`closed_at` 留空，`deleted_at` 用查證日 2026-12-10）。

## P1 醫療與復健

PRD 沒有列醫療機構表。M4 e「就醫摘要」要建議「看哪一科、附近哪裡」，M7 行程卡要列「最近的急診」，所以新增 `medical_facilities`。另外加一張岩場 × 急診的預算距離表 `crag_nearest_er`，在 P2 產出。

```sql
-- 醫院、診所、物理治療所（只存機構，不存醫事人員個資）
CREATE TABLE IF NOT EXISTS medical_facilities (
  id TEXT PRIMARY KEY,                -- 有健保代碼用代碼；院區或無代碼者用 'er:' / 'pt:' 前綴＋slug
  nhi_code TEXT,                      -- 健保醫事機構代碼（院區與總院共用時可重複）
  name TEXT NOT NULL,
  facility_type TEXT NOT NULL,        -- medical_center | regional_hospital | district_hospital | clinic | pt_clinic
  county TEXT,
  district TEXT,
  address TEXT,
  phone TEXT,                         -- 機構公開電話
  departments TEXT,                   -- JSON array，健保診療科別
  nhi_services TEXT,                  -- JSON array，健保服務項目
  has_rehab INTEGER DEFAULT 0,
  has_orthopedics INTEGER DEFAULT 0,
  has_plastic_surgery INTEGER DEFAULT 0,
  has_er_service INTEGER DEFAULT 0,
  has_pt_service INTEGER DEFAULT 0,
  pt_staff_count INTEGER,             -- 衛福部彙總數
  sports_medicine_flag INTEGER DEFAULT 0,
  fee_type TEXT,                      -- 物理治療所：健保 | 自費 | NULL
  clinic_form TEXT,                   -- 物理治療所：機構式 | 居家式 | 聯合設置
  license_ok INTEGER DEFAULT 1,       -- 0＝來源未標示開放授權（物理治療師全聯會），上線前不可公開顯示  -- 名稱含運動醫學或有學會專科醫師（見 GAPS §3、§4）
  nhi_contracted INTEGER DEFAULT 1,
  er_level TEXT,                      -- 重度級 | 中度級 | 一般級 | NULL
  er_level_detail TEXT,               -- 原文，例「中度級具備急性腦中風重度級能力」
  er_valid_to TEXT,                   -- 民國年 'YYY/MM/DD' 原樣保存
  latitude REAL,
  longitude REAL,
  geocode_source TEXT,                -- tgos | nominatim | manual
  status TEXT NOT NULL DEFAULT 'active',  -- active | closed | suspended | unverified
  closed_at TEXT,                     -- YYYY-MM-DD；來源沒寫就 NULL
  status_source TEXT,                 -- 判定依據網址
  status_checked_at TEXT,
  deleted_at TEXT,                    -- 只有 status='closed' 才有值；預設查詢過濾 deleted_at IS NULL
  source TEXT NOT NULL,
  license TEXT NOT NULL,
  retrieved_date TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_medical_facilities_county ON medical_facilities(county, district);
CREATE INDEX IF NOT EXISTS idx_medical_facilities_er ON medical_facilities(er_level);
CREATE INDEX IF NOT EXISTS idx_medical_facilities_geo ON medical_facilities(latitude, longitude) WHERE deleted_at IS NULL;
```

匯入對應：
- `processed/medical_institutions_tw.csv` → `facility_type` 依 `nhi_level`。
- `processed/pt_clinics.csv` → `facility_type='pt_clinic'`；`nhi_contracted` 依欄位。
- `processed/er_hospitals_tw.csv` → 以 `inst_code` 更新 `er_level*`。院區（`match_method` 以 `parent_code` 開頭）另建一列，`id='er:<slug>'`。
- 運動醫學會、按摩店不進這張表：按摩不是醫事機構，要和醫療資源分開（GAPS §6）。

```sql
-- 恢復資源（非醫療）：視障按摩院所等。UI 不得與 M4 分流結果並列
CREATE TABLE IF NOT EXISTS recovery_venues (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,             -- vi_massage | ...
  county TEXT,
  district TEXT,
  address TEXT,
  opening_hours TEXT,
  latitude REAL,
  longitude REAL,
  status TEXT NOT NULL DEFAULT 'active',  -- active | closed | suspended | unverified
  closed_at TEXT,                     -- YYYY-MM-DD；來源沒寫就 NULL
  status_source TEXT,                 -- 判定依據網址
  status_checked_at TEXT,
  deleted_at TEXT,                    -- 只有 status='closed' 才有值；預設查詢過濾 deleted_at IS NULL
  source TEXT NOT NULL,
  license TEXT NOT NULL,
  retrieved_date TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
```

`massage_business_counts_by_county.csv` 是統計數字，不建表，只當市場參考。

## P2 出攀規劃

PRD M7 有 `legal_campsites` 和行程卡的「最近急診」。座標放在 `medical_facilities`（見 P1）的 lat／lng。

```sql
CREATE TABLE IF NOT EXISTS legal_campsites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  county TEXT,
  district TEXT,
  address TEXT,
  phone TEXT,                     -- 只存市話，不存業者手機
  website TEXT,
  is_legal INTEGER NOT NULL,      -- 1＝合法；0＝違規或輔導中（保留，用來提示）
  violation TEXT,
  in_indigenous_area INTEGER,
  latitude REAL,
  longitude REAL,
  status TEXT NOT NULL DEFAULT 'active',  -- active | closed | suspended | unverified
  closed_at TEXT,                     -- YYYY-MM-DD；來源沒寫就 NULL
  status_source TEXT,                 -- 判定依據網址
  status_checked_at TEXT,
  deleted_at TEXT,                    -- 只有 status='closed' 才有值；預設查詢過濾 deleted_at IS NULL
  source TEXT NOT NULL,           -- '觀光署 data.gov.tw 132066'
  retrieved_date TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_legal_campsites_county ON legal_campsites(county, is_legal);

-- 預先算好的岩場 → 最近急診（直線）。岩場或醫院更新時重算。
CREATE TABLE IF NOT EXISTS crag_nearest_er (
  crag_id TEXT NOT NULL,
  rank TEXT NOT NULL,             -- '1' | '2' | '3' | 'nearest_heavy'
  medical_facility_id TEXT NOT NULL,
  straight_line_km REAL NOT NULL,
  distance_type TEXT NOT NULL DEFAULT 'straight_line',
  geocode_method TEXT,
  drive_km REAL,                  -- OSRM demo 估計，只在內部排序用，不顯示
  drive_min REAL,
  google_maps_dir_url TEXT,       -- UI 顯示直線距離＋這個導航連結（決策 2026-12-10）
  computed_at TEXT NOT NULL,
  PRIMARY KEY (crag_id, rank)
);
```

## P3 裝備

PRD 已列 `gear_retirement_rules`（M8）。

```sql
CREATE TABLE IF NOT EXISTS gear_retirement_rules (
  id TEXT PRIMARY KEY,                       -- '<brand>:<category>'
  brand TEXT NOT NULL,
  category TEXT NOT NULL,                    -- rope | harness | sling | carabiner_quickdraw | belay_device | helmet | shoes
  max_lifetime_years_from_manufacture REAL,  -- 只在原廠寫明時有值
  max_lifetime_note TEXT,
  usage_based_guidance TEXT,
  retire_immediately_if TEXT,                -- 以「；」分隔；匯入時可轉 JSON array
  quote_original TEXT,                       -- 原廠原文短句（空＝原廠未公開）
  source_url TEXT,
  source_type TEXT,                          -- manual_pdf | official_web | faq
  notes TEXT,
  reviewed_by TEXT,                          -- 上線前人工核對者
  reviewed_at TEXT,
  retrieved_date TEXT NOT NULL,
  UNIQUE(brand, category)
);
```

規則引擎（`gear_status`）只能引用 `quote_original` 不為空的列；為空時回「原廠未公開年限」。

PRD M8 有 `gear_shops`、`gear_sales_calendar`。

```sql
CREATE TABLE IF NOT EXISTS gear_shops (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,                -- 實體 | 電商 | 兩者
  region TEXT NOT NULL,              -- TW | HK | INTL
  city TEXT,
  district TEXT,
  address TEXT,
  phone TEXT,                        -- 門市公開電話
  website TEXT,
  main_brands TEXT,                  -- JSON array
  climbing_focus TEXT,               -- yes | partial | no | unknown（round 2 起）
  can_try_on_shoes TEXT,             -- Y | N | unknown
  resole_service TEXT,               -- Y | N | unknown
  is_gym_proshop INTEGER,
  brand_dealer_lists TEXT,           -- JSON array：出現在哪些品牌官方經銷頁
  status TEXT NOT NULL DEFAULT 'active',  -- active | closed | suspended | unverified
  closed_at TEXT,                     -- YYYY-MM-DD；來源沒寫就 NULL
  status_source TEXT,                 -- 判定依據網址
  status_checked_at TEXT,
  deleted_at TEXT,                    -- 只有 status='closed' 才有值；預設查詢過濾 deleted_at IS NULL
  latitude REAL,
  longitude REAL,
  source_urls TEXT,                  -- JSON array
  last_verified TEXT,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_gear_shops_city ON gear_shops(city, climbing_focus);

CREATE TABLE IF NOT EXISTS gear_sales_calendar (
  id TEXT PRIMARY KEY,
  event TEXT NOT NULL,
  who TEXT,
  months TEXT,                       -- JSON array of 1–12
  timing TEXT,
  recurring INTEGER,
  typical_discount TEXT,
  channels TEXT,
  status TEXT,
  source TEXT,
  last_verified TEXT
);
```

護具與恢復工具的類別表（`protective_gear_categories.csv`、`recovery_tool_categories.csv`）只有 20 列，建議先放在 `packages/constants`，不建表。

## P4 食住行育樂

PRD M6 的 `fueling_checklist` 引用營養數值。這張表只讀，每季從食藥署重抓。

```sql
CREATE TABLE IF NOT EXISTS food_nutrition_ref (
  id TEXT PRIMARY KEY,               -- 食藥署整合編號
  name TEXT NOT NULL,
  food_category TEXT,
  climbing_day_group TEXT,           -- 只是分類，不是建議
  energy_kcal REAL, water_g REAL, protein_g REAL, fat_g REAL, sat_fat_g REAL, carb_g REAL,
  fiber_g REAL, sugar_g REAL, sodium_mg REAL, potassium_mg REAL, magnesium_mg REAL,
  calcium_mg REAL, iron_mg REAL,     -- 每 100 g（13 項，對應 CSV 的 *_per100g）
  source TEXT NOT NULL,
  retrieved_date TEXT NOT NULL
);
```

岩館沿用現有 `gyms` 表，不另建表，但要加軟刪除欄位（見上方「現有 `gyms` 表要 migration」）。`gyms_missing_from_db.csv` 只是待查清單。課程與活動的表結構見 `learning/`。
