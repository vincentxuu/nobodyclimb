# 攀岩助理參考資料集

給 `../climbing-assistant-prd.md` 用的參考資料：只蒐集、整理，附來源與授權，還沒有匯入 D1，也沒有寫 migration。
取得日期一律是 2026-12-10。缺漏、要付費、要人工、有法律風險的項目寫在 [GAPS.md](GAPS.md)，D1 表結構草稿在 [schema-proposal.md](schema-proposal.md)。

## 目錄

```
raw/<source>/        原始下載檔（大於 20 MB 的只記網址與下載方式）
processed/*.csv      清理後的 UTF-8 CSV，欄位已統一
scripts/             下載與清理腳本（可重跑；python3 -I 或 bash）
```

重跑（在 `data/` 目錄）：
- P1：`bash scripts/download_p1.sh`
- P2：`bash scripts/download_p2.sh`。要先跑 P1；地理編碼有快取。
- P3：`python3 -I scripts/build_gear_shops.py`、`python3 -I scripts/build_gear_categories.py`
- P4：`python3 -I scripts/build_food_nutrition.py`、`python3 -I scripts/build_gyms_gap.py`

同層的 `learning/`（課程、活動、學習內容）和 `community/`（岩友口碑）是另外兩份資料，各有自己的 README。

## 進度

| 優先級 | 狀態 |
|---|---|
| P1 醫療與復健 | 完成（缺口見 GAPS.md §P1） |
| P2 出攀規劃 | 完成（缺口見 GAPS.md §P2） |
| P3 裝備 | 完成（缺口見 GAPS.md §P3） |
| P4 食住行育樂 | 完成。課程與活動直接引用 `learning/processed/`，見下方 P4 |
| Round 2（免金鑰補齊） | 完成，見文末「Round 2」 |

## P1 醫療與復健（PRD M4 紅旗分流、M11 PT、M7 行程卡）

| 資料集 | 筆數 | 來源 | 授權 | 更新頻率 | PRD 模組 |
|---|---:|---|---|---|---|
| `processed/medical_institutions_tw.csv` 全國西醫醫院＋診所（排除牙醫、中醫、病理） | 11,474 | 健保署 健保特約醫事機構-醫學中心／區域／地區醫院／診所（data.gov.tw [39280](https://data.gov.tw/dataset/39280)–[39283](https://data.gov.tw/dataset/39283)）；物理治療人力數併入衛福部 醫療機構與人員基本資料（[15393](https://data.gov.tw/dataset/15393)，20251231 版） | 政府資料開放授權條款-第1版 | 健保署每日；衛福部每年 | M4、M11 |
| `processed/medical_rehab_tw.csv` ／ `_tpe_ntpc.csv` 有復健科或健保「復健－物理治療」服務項目 | 1,405 ／ 390 | 同上（子集） | 同上 | 同上 | M4、M11 |
| `processed/medical_orthopedics_tw.csv` ／ `_tpe_ntpc.csv` 有骨科 | 771 ／ 178 | 同上 | 同上 | 同上 | M4 |
| `processed/medical_plastic_hand_tw.csv` ／ `_tpe_ntpc.csv` 有整形外科（手外科的替代指標，見 GAPS） | 170 ／ 44 | 同上 | 同上 | 同上 | M4 |
| `processed/medical_sports_medicine_tw.csv` ／ `_tpe_ntpc.csv` 機構名含「運動醫學」或有運動醫學會專科醫師執業 | 41 ／ 14 | 同上＋台灣運動醫學醫學會 | 同上＋學會網站公開資訊 | 不定期 | M4 |
| `processed/sports_medicine_tasm_institutions.csv` 運動醫學會「專科醫師分布」的機構與科別彙總（不含姓名） | 56 | [台灣運動醫學醫學會](https://www.tasm.org.tw/ds/index.asp) | 未標示開放授權，見 GAPS | 不定期 | M4 |
| `processed/pt_clinics.csv` 物理治療所 | 182 | 健保署 名冊（[168341](https://data.gov.tw/dataset/168341)，特約類別 A＝全國健保特約物理治療所 31 家）＋臺北市衛生局（[133376](https://data.gov.tw/dataset/133376)）＋新北市衛生局（[124486](https://data.gov.tw/dataset/124486)） | 政府資料開放授權條款-第1版 | 健保每日；北市每年；新北不定期 | M11、M4 |
| `processed/er_hospitals_tw.csv` 全國急救責任醫院與緊急醫療能力分級 | 205（重度 54／中度 75／一般 76，與原檔合計一致） | 衛福部醫事司〈急救責任醫院分區名單〉PDF（更新日期 115/4/29，[緊急醫療網](https://dep.mohw.gov.tw/doma/fp-2710-7581-106.html)）；以名稱對到健保代碼、地址、電話 | 政府網站資料開放宣告 | 每年（評定後公告） | M7 行程卡、M4 |
| `processed/massage_vi_venues_taipei.csv` 臺北市視障按摩院所與按摩小站（店家層級） | 90 | 臺北市勞動力重建運用處（[121171](https://data.gov.tw/dataset/121171)） | 政府資料開放授權條款-第1版 | 不定期 | M4 恢復（非醫療） |
| `processed/massage_business_counts_by_county.csv` 按摩／推拿／整復相關行業的縣市家數（只有彙總） | 82（縣市 × 行業 × 主／副業；全國以「969015 推拿按摩服務」為主業者 5,670 家、「869919 國術損傷接骨、國術推拿服務」532 家；掃描 1,716,761 筆稅籍） | 財政部 全國營業(稅籍)登記資料集（[9400](https://data.gov.tw/dataset/9400)，約 320 MB，不落地，串流彙總） | 政府資料開放授權條款-第1版 | 每月 | M4 恢復（非醫療） |

欄位說明（`medical_*`）：
- `nhi_level`：醫學中心／區域醫院／地區醫院／診所（健保特約類別）。
- `departments`：健保登記的診療科別，以 `|` 分隔。`nhi_services`：健保服務項目，以 `|` 分隔。
- `has_er_service`：健保服務項目含「急診業務」。`er_responsibility_level`／`er_valid_to`：對到急救責任醫院名單時才有值。
- `pt_staff_count`：衛福部資料中的物理治療師＋物理治療生人數（彙總數字，不含姓名）。
- `tasm_sports_med_members`：該機構在運動醫學會名單上的人數（彙總）。
- `lat`／`lng`：**目前是空的**，因為健保與衛福部資料都沒有座標。只有急救責任醫院做了地理編碼（P2），全國診所沒做（見 GAPS §1）。

`er_hospitals_tw.csv` 的 `match_method`：
- `exact` 185、`substring` 5、`fuzzy` 2：已對到健保代碼。
- `parent_code(院區)` 13：院區與總院共用一個健保代碼；地址不沿用總院。臺北市 5 個院區已用臺北市衛生局名冊補上地址，其餘 8 個（新北市聯醫三重、耕莘安康、新竹臺大生醫竹北／竹東、光田大甲／向上、員榮員生、臺大雲林虎尾）沒有地址，P2 以院名做地理編碼。
- 名單中「A 醫院＋A 兒童醫院」合併成一列的，對到主院。
- 新竹市第 12–14 列在 PDF 中名稱跨列交錯，已對照 `pdftotext -layout` 人工校正（寫在 `scripts/parse_er_hospitals.py` 的 `NAME_FIXES`）。

隱私處理：
- 只收機構、科別、機構電話。
- 運動醫學會頁面含醫師姓名與會員編號，腳本只在記憶體中彙總成「機構 × 科別 × 人數」，不保存原始 HTML。
- 稅籍資料的獨資商號名稱常含個人姓名，只輸出縣市彙總。

## P2 出攀規劃（PRD M7、M6）

| 資料集 | 筆數 | 來源 | 授權 | 更新頻率 | PRD 模組 |
|---|---:|---|---|---|---|
| `processed/crag_nearest_er.csv` 每個岩場最近 3 家急救責任醫院，另附最近的重度級 | 19（5 岩場 × 3，再加 4 列 `rank=nearest_heavy`；壽山前 3 名已含重度級） | 岩場座標：`api.nobodyclimb.cc/api/v1/crags`（目前 5 筆）；醫院：`er_hospitals_tw.csv`；座標：OpenStreetMap Nominatim | 醫院清單為政府開放資料；座標為 OSM ODbL（需標示「© OpenStreetMap contributors」） | 隨 P1 重跑 | M7 行程卡 |
| `processed/er_hospitals_tw.csv`（P2 補上 `lat`／`lng`／`geocode_method`） | 205 筆，其中 181 筆有座標 | 同上 | 同上 | — | M7 |
| `processed/campsites_tw.csv` 全台露營場（含違規營地，`is_legal` 標示） | 1,807 | 觀光署 全台露營場資料（[132066](https://data.gov.tw/dataset/132066)） | 政府資料開放授權條款-第1版 | 每 3 個月 | M7 `legal_campsites`、`validateTripDraft()` |
| `processed/campsites_legal_tw.csv` 只留合法露營場 | 203 | 同上 | 同上 | 同上 | M7 |
| `processed/crag_nearby_legal_campsites.csv` 每個岩場直線 40 km 內最近的合法營地，最多 8 個 | 37 | 同上 | 同上 | 同上 | M7 |
| `processed/external_api_endpoints.csv` 交通（TDX）、天氣（CWA）、救援電話的端點與用法 | 24 | TDX 官方指引、CWA API 文件代碼表、消防署 119／112 頁、玉山國家公園 | 各平台條款：TDX、CWA 皆需免費註冊金鑰 | — | M7 `transit_plan`、行程卡 |

說明：
- 距離一律是**直線距離**，欄位 `distance_type=straight_line`。UI 要寫「直線約 N 公里」，不能寫成車程。
- 岩場最近急診（round 1 版本，依直線排序；round 2 已改依車程排序，見文末「Round 2」）：

| 岩場 | 最近 3 家 | 最近的重度級 |
|---|---|---|
| 龍洞 | 瑞芳礦工醫院（一般級，12.0 km）、三總基隆分院（一般級）、部立基隆醫院（中度級） | 基隆長庚 |
| 德芙蘭 | 東勢農民醫院（一般級，19.3 km）、大順醫院、部立豐原醫院（中度級） | 臺中慈濟 |
| 關子嶺 | 聖馬爾定（中度級，16.2 km）、嘉義榮民、陽明醫院 | 嘉義基督教醫院 |
| 壽山 | 高雄市立聯合醫院（中度級，2.6 km）、大同醫院 | 高醫附設（前 3 名內，4.4 km） |
| 墾丁 | 恆春旅遊醫院（一般級，11.3 km）、南門醫院、恆春基督教醫院 | 屏東安泰醫院 |

- 露營場資料拿掉了「手機」欄，因為多半是業者的個人手機；只留市話與網站。
- 露營場的「營業狀態」全部是「營業中」：原檔只收營業中的營地。
- TDX 只記端點，沒有拉資料。未帶金鑰呼叫臺鐵車站 API 會回「Valid API Key Required」，所以 `raw/tdx/tra_stations.json` 只有這一行錯誤訊息。

## P3 裝備（PRD M8、M5）

| 資料集 | 筆數 | 來源 | 授權 | PRD 模組 |
|---|---:|---|---|---|
| `processed/gear_retirement_rules.csv` 原廠汰換／使用年限規則（品牌 × 類別） | 70（10 品牌 × 7 類別；其中 26 列原廠沒有說法，`quote_original` 留空） | 各原廠說明書與官網 FAQ，網址逐列在 `source_url`，清單在 `raw/gear-manuals/SOURCES.md` | 原文只摘短句引用並附連結；不轉載全文 | M8 `gear_retirement_rules`、`gear_status` |
| `processed/gear_shops.csv` 實體店、電商、跨境購物站 | 207（臺灣 188、香港 6、海外 13；雙北實體店 51） | `research/gear-shops.json`（60 筆）＋ [Petzl 台灣經銷店鋪](https://www.petzltw.com/pages/%E7%B6%93%E9%8A%B7%E5%BA%97%E9%8B%AA)（26 筆）＋ [Black Diamond 台灣門市通路](https://www.blackdiamondequipment.com.tw/location.php)（146 筆）；同地址合併 | 品牌官網公開頁（robots 允許，原頁存 `raw/gear-shops/`）；只收門市公開電話 | M8 `gear_shops`、`find_gear_shops` |
| `processed/gear_sales_calendar.csv` 特賣行事曆 | 21 | `research/gear-shops.json` 的 `sales` | 同上 | M8 `gear_sales_calendar` |
| `processed/protective_gear_categories.csv` 護具與貼布類別 | 11 | PRD M5 證據表、research、`community/` 岩友提及 | — | M5、M8 |
| `processed/recovery_tool_categories.csv` 按摩與恢復工具類別 | 9 | 同上；食藥署不列管醫材清單（research-regulation） | — | M3、M4 恢復 |

說明：
- 汰換規則表只記錄原廠說法，不寫「還能用」。
- `gear_shops.csv` 的 `climbing_focus`：
  - `Y`：岩館 pro shop，或 Petzl 經銷商品線為「攀岩」「全系列」。
  - `N`：Petzl 經銷但只賣頭燈或登山線。
  - 空白：BD 門市大多是登山或跑步店，攀岩品項不確定。
- 類別表不收價格；品牌欄只放有公開來源提及的品牌（`brand_source`），沒有來源就留空。
- 文案不使用療效字眼（治療、修復等）。

## P4 食住行育樂（PRD M6、M9、M10）

| 資料集 | 筆數 | 來源 | 授權 | 更新頻率 | PRD 模組 |
|---|---:|---|---|---|---|
| `processed/climbing_day_foods_nutrition.csv` 攀岩日常見補給的營養成分（每 100 g，13 項營養素） | 43 | 食藥署 食品營養成分資料集（[8543](https://data.gov.tw/dataset/8543)；`raw/tfda/food_nutrition_20.zip`，解壓後 66 MB 不保留） | 政府資料開放授權條款-第1版 | 每 3 個月 | M6 `fueling_checklist` |
| `processed/gyms_reference_tw.csv` 外部岩館清單 | 136（運動部 45、VARO 50、Climb Map 41，未去重） | 運動部 全國運動場館資訊（[22849](https://data.gov.tw/dataset/22849)，已去除管理人姓名、電話）；VARO、Climb Map 公開頁 | 政府資料：開放授權。VARO、Climb Map：第三方網站，**只能內部比對，不可匯入** | — | M10、岩館頁 |
| `processed/gyms_missing_from_db.csv` 外部有、DB（39 間）沒有的岩館 | 52（商業岩館約 11–18 間，其餘是學校、運動中心的攀岩牆，其中 12 個不對外開放） | 同上 | 同上 | — | 岩館資料補齊 |
| 課程與證照 → `learning/processed/courses.csv` | 55 | 約 30 家岩館、戶外學校、山協、攀登協會官網（見 `learning/README.md` §4） | 各網站公開資訊 | — | M9 `list_courses` |
| 活動與比賽來源 → `learning/processed/events.csv` | 35 | 山協賽事系統、World Climbing、TOCC、岩館（見 `learning/README.md` §5） | 同上 | — | M10 `list_events` |

說明：
- 營養表只列數值，不加減重或熱量赤字之類的標籤。
- `climbing_day_group`（主食、水果、堅果、蛋白質、飲料、甜點能量……）只是分類，不是建議。
- 香蕉沒有單一列：食藥署依取樣月份分成北蕉 2／5／9／11 月四列，數值有差異。
- DB 有、但外部清單都沒有的岩館：破舊工廠（彰化員林）、iClimb 成功館。前者需人工確認是否仍營業；後者可能是比對時被 iClimb 勝利館吃掉的誤判。

## Round 2（2026-12-10，只做免金鑰、免費的部分）

需要 TGOS／TDX／CWA 金鑰或 Google API 的項目都沒做。改過的 processed 檔都先備份成 `*.round1.csv`。

重跑順序（在 `data/`，都用 `python3 -I`）：
1. `scripts/build_pt_clinics_round2.py`
2. `scripts/geocode_er_round2_address.py`（先把 `er_hospitals_tw.round1.csv` 複製回 `er_hospitals_tw.csv` 再跑；Nominatim 有快取）
3. `scripts/build_p2.py` → `scripts/rank_er_by_drive.py`（OSRM 有快取）
4. `scripts/build_gear_shops_round2.py`、`scripts/update_gear_rules_round2.py`、`scripts/verify_gyms_round2.py`
5. 最後 `scripts/apply_place_status.py`（補軟刪除欄位；前面的腳本重寫檔案時會把這些欄位洗掉）

### 結果

| 項目 | 之前 | 之後 | 檔案 |
|---|---|---|---|
| 1. 物理治療所 | 182 家（雙北 161，其他縣市只有健保特約 21 家） | 566 家，其中 265 家來自政府開放資料（`license_ok=1`） | `processed/pt_clinics.csv`、`processed/pt_clinics_coverage_by_county.csv` |
| 2. 岩場→急診車程 | 只有直線 | 19/19 對查到 OSRM 車程；排序改依車程，共 18 列 | `processed/crag_nearest_er.csv` |
| 3. 急救責任醫院座標 | 181/205 | 192/205 | `processed/er_hospitals_tw.csv` |
| 4. 裝備店攀岩品項 | `climbing_focus` Y 22／N 11／空白 174（207 家） | yes 63／partial 38／no 51／unknown 95（247 家，新增 40 家） | `processed/gear_shops.csv` |
| 5. 岩館查證 | 11 家未查證 | 營業中 5、可能營業中 4、不確定 2；破舊工廠已歇業；iClimb 成功館確認存在 | `processed/gyms_missing_from_db.csv`、`processed/gyms_db_status_round2.csv` |
| 6. 汰換規則空列 | 27 列（round 1 寫 26，實際 27） | 找到 3、品牌無此品類 18、仍找不到 6 | `processed/gear_retirement_rules.csv` |

#### 1. 物理治療所
- 新來源：
  - 臺中市衛生局（data.gov.tw [84979](https://data.gov.tw/dataset/84979)，只取名稱含「物理」者，65 家）。
  - 新竹縣衛生局 醫事機構名冊（[42434](https://data.gov.tw/dataset/42434)，Big5，機構類別「物理治療機構」，19 家）。
  - 中華民國物理治療師全國聯合會〈[台灣物理治療所地圖](https://www.pt.org.tw/clinic)〉，全台 553 家，更新日期 2026-11-26。這份清單**沒有標示開放授權**：只來自它的列 `license_ok=0`，只能內部參照（見 GAPS §2）。該站沒有 robots.txt。
- 新欄位：`fee_type`（健保／自費）、`clinic_form`（機構式／居家式／聯合設置）、`license_ok`。
- 09 開頭的手機號碼一律不收，所以全聯會的列常沒有電話。
- 合併規則：同縣市、名稱相同才算同一家。臺北市有 20 家只在全聯會名單上，地址也對不到衛生局名冊，推測是名冊（每年更新）之後才開業。
- 查過但沒有可用資料：
  - 高雄市醫療院所資料（43821）：沒有物理治療所。
  - 臺南市（53443）：資料停在 2017 年，而且含負責人姓名，不用。
  - 南投縣開放資料：下載被 WAF 擋下。

#### 2. 車程與排序（決策：UI 顯示直線距離＋Google Maps 導航連結）
- `crag_nearest_er.csv` 新欄位：
  - `google_maps_dir_url`：`https://www.google.com/maps/dir/?api=1&origin=…&destination=…`，只是網址，不呼叫 Google API。
  - `drive_km_internal`／`drive_min_internal`：OSRM demo（router.project-osrm.org，OSM 路網，沒有路況）的估計值。**只供內部排序，UI 不可顯示成車程。**
  - `rank_basis=osrm_drive_min`，`straight_line_rank` 記原本的直線名次。
  - `snap_crag_m`：岩場座標吸附到最近道路的距離。
- 做法：取直線最近 8 家，依車程排前 3；前 3 都不是重度級時，另附車程最近的重度級。原始回應快取在 `raw/osrm/routes_cache.json`；`raw/osrm/drive_rank_check.csv` 是 8 家候選的對照表。

| 岩場 | 車程最近 3 家（直線距離／內部車程估計） | 重度級 |
|---|---|---|
| 龍洞 | 瑞芳礦工（12.0 km／約 17 分）、臺灣礦工醫院（19.0 km／23 分，直線第 4）、三總基隆分院（16.5 km／23 分） | 基隆長庚（20.1 km／27 分） |
| 德芙蘭 | 東勢農民醫院（19.3 km／約 119 分）、部立豐原（29.9 km／137 分）、臺中慈濟（31.4 km／146 分，重度級） | 已在前 3 |
| 關子嶺 | 柳營奇美（18.5 km／30 分，直線第 6）、陽明醫院（17.0 km／31 分）、部立新營（19.3 km／31 分，直線第 7） | 嘉義基督教醫院（19.3 km／36 分） |
| 壽山 | 高雄市立聯合（2.6 km／6 分）、大同（4.0 km／9 分）、高醫（4.4 km／11 分，重度級） | 已在前 3 |
| 墾丁 | 恆春旅遊醫院（11.3 km／17 分）、南門（11.5 km／18 分）、恆春基督教（11.9 km／19 分） | 屏東安泰（71.3 km／95 分） |

- 德芙蘭直線 19 km，車程卻要約 2 小時。round 1 直線第 2 的大順醫院車程 149 分，已經不在前 3。

#### 3. 急救責任醫院座標
- `scripts/geocode_er_round2_address.py` 只用地址查 Nominatim，每秒最多 1 次。只接受縣市和鄉鎮市區都一致、而且是門牌或醫院層級的結果。
- 第一輪有 2 筆配錯，已被鄉鎮檢查擋掉：國軍花蓮總醫院配到花蓮市的銀行；鳳林分院配到吉安鄉。
- 補上 11 家：馬偕、新光、萬芳、樂生、部立桃園、敏盛、國軍臺中中清、漢銘、成大斗六、部立澎湖、門諾；`geocode_method=nominatim:address_r2(structured)`。
- 還缺 13 家，見 GAPS §10。

#### 4. 裝備店
- `climbing_focus` 的值改為 yes／partial／no／unknown。依據在 `climbing_focus_evidence`、`climbing_focus_source`、`climbing_focus_checked` 三欄；同一連鎖或同一網站只查一次，結果套用到所有分店。
- 新加入的經銷頁：
  - Mammut（岳達，[mammut.tw/storelocator](https://www.mammut.tw/storelocator)）：合併 32 家、新增 36 家。
  - Beal（馬布谷，beal-ropes.tw）：合併 11 家、新增 3 家。
  - Singing Rock（探索戶外 OAI）：合併 11 家、新增 1 家。
  - Mad Rock（岳達，tsiaplus）：標註 8 家。
- 沒有公開經銷頁或代理商不明的品牌，列在 `raw/gear-shops/brand_distributors_round2.csv`。
- 腳本：`scripts/parse_brand_dealers_round2.py`、`scripts/build_gear_shops_round2.py`。

#### 5. 岩館
- 查證結果寫在 `verify_status`、`verify_evidence`、`verify_source_url`；判斷表在 `raw/gyms_round2/`。
- 破舊工廠（彰化員林）：ETtoday 2026-11-04 報導，2026-10 已結束營運。
- iClimb 成功館（竹北成功二街 98 號）存在而且有營業。round 1 是 `build_gyms_gap.py` 的 `match()` 遇到第一個 fuzzy 命中就回傳，所以被配到勝利館。

#### 6. 汰換規則
- 新增 `round2_status` 欄（found／no_category／not_found／unchanged）；查過的網址列在 `raw/gear-manuals/SOURCES.md` 的「Round 2」段。
- 找到 3 列：
  - Sterling 鉤環：首次使用後 10 年。
  - Sterling 確保器：金屬不限年限。
  - DMM 頭盔：約 5 年。來源是第三方網站轉存的 2010 年說明書。
- round 1 說「Sterling 沒有確保器」「DMM 沒有頭盔」都是錯的，已更正。

### 地點資料一律軟刪除（決策 2026-12-10）
- 以下檔案都加了 `status`（active／closed／suspended／unverified）、`closed_at`、`status_source`、`status_checked_at`、`deleted_at`：
  - `gyms_missing_from_db.csv`、`gyms_reference_tw.csv`、`gyms_db_status_round2.csv`
  - `gear_shops.csv`、`pt_clinics.csv`、`er_hospitals_tw.csv`
- 原本的 `open_status`／`verify_status` 欄位保留。
- 映射規則：
  - 查證「營業中」→ `active`。
  - 「可能營業中」與「不確定」→ `unverified`。
  - 運動部有登錄的場館（含不對外開放）→ `active`。
  - 現行政府名冊中的機構 → `active`。
- 目前唯一 `closed` 的是破舊工廠；`closed_at` 留空，因為新聞只寫到月份。
- 表結構與 `gyms` 的 migration 草稿見 `schema-proposal.md`。

## 公開 repo 與 `internal/`（2026-12-11）

本 repo 是公開的，所以沒有開放授權的第三方資料不進 git，放在本機的 `internal/`（已加入 `.gitignore`）：

| 檔案 | 筆數 | 原因 |
|---|---|---|
| `internal/pt_clinics.csv` | 301 | 物理治療師全聯會網站，未標示開放授權；`processed/pt_clinics.csv` 只留政府開放資料的 265 筆 |
| `internal/gyms_reference_tw.csv` | 91 | VARO、Climb Map 等第三方網站，僅供比對；`processed/` 只留政府資料 45 筆 |
| `internal/sports_medicine_tasm_institutions.csv` | 56 | 運動醫學會網站，未標示開放授權 |
| `internal/backup/` | — | 各輪 `*.round1.csv`、`recommendations.round1/round2.csv` 備份 |

重跑 scripts 會把完整資料寫回 `processed/`，commit 前要再拆一次。上方表格的筆數是拆分前的數字。
