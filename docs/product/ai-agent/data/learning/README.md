# 學習路徑與社群活動資料（M9 / M10）

Beta「學習路徑」（PRD M9）與「社群與活動」（M10）用的內容索引。每筆資料都對到學習路徑 stage，讓 agent 能依使用者所在階段推薦。任務說明見 `BRIEF.md`。

- 學習路徑 stage：`bouldering` → `toprope` → `lead` → `outdoor_sport` → `trad_multipitch`；跨階段或無法判定者標 `general`
- topic：technique, training, injury_prevention, safety, gear, mental, nutrition, outdoor_ethics, competition
- 安全紅線：繩索與救援程序只做索引與連結，不改寫成步驟
- 既有題庫對照：`apps/web/public/data/games/rope-system/`（8 類 125 題）可當 stage 對照 —
  `sport-belay`/`sport-toprope` → toprope、`sport-lead` → lead、`sport-rappel` → outdoor_sport、
  `trad-anchor`/`trad-protection`/`trad-multipitch`/`trad-rescue` → trad_multipitch

## 資料集一覽

| 檔案 | 來源 | 筆數 | 狀態 |
|------|------|------|------|
| `processed/videos-by-stage.csv` | repo 內 `videos.json`（教學影片／訓練／裝備評測）＋ `video-metadata.json`（台灣岩場路線影片） | 2,372 | 完成（§1） |
| `processed/videos-coverage.json` | 由上表計算的 stage × topic 計數 | — | 完成（§1） |
| `processed/channels-to-add.json` | 網路搜尋＋直接抓 YouTube 公開頁查核 | 26 | 完成（§2） |
| `processed/articles.csv` | 網路搜尋（協會、岩館、媒體、個人部落格） | 69 | 完成（§3） |
| `processed/courses.csv` | 網路搜尋（約 30 家岩館、戶外學校、山協、攀登協會官網） | 55 | 完成（§4） |
| `processed/events.csv` | 網路搜尋（山協賽事系統、World Climbing、TOCC、岩館） | 35 | 完成（§5） |

## §1 既有影片分類（`processed/videos-by-stage.csv`）

重跑：`python3 -I scripts/classify_videos.py <repo root>`（純本機、可重複執行）

**做法**
- 輸入：`videos.json` 中分類為「教學影片」(716)、「訓練」(752)、「裝備評測」(1,177) 共 2,645 部；另加 `video-metadata.json` 的 588 部台灣岩場路線影片（crag-data 用）。`featured-videos.json` 只用來標 `featured` 欄。
- 關鍵字比對標題（標題沒命中 stage 時，才用描述裡的強訊號詞補，命中詞會加 `desc:` 前綴）。同時命中多個 stage 取最進階的那個（trad > outdoor > lead > toprope > bouldering），topic 依 injury_prevention > safety > nutrition > mental > outdoor_ethics > competition > training > gear > technique 取第一個。沒命中 topic 時，依原分類預設（教學→technique、訓練→training、裝備評測→gear）。
- 剔除：EpicTV「Climbing Daily」新聞集數且標題無教學字眼者 675 部（原始分類把新聞歸進裝備評測／訓練）；高空繩、冰攀、滑雪、健行、溪降等不在學習路徑上的 178 部；`video-metadata` 錯誤 3 筆；人工剔除 5 部。
- 人工覆核：toprope／lead／trad／outdoor_sport 四個稀疏 stage 中 `videos.json` 來源的影片全部看過標題，100 筆以 `scripts/manual_overrides.csv` 修正（`confidence=manual`），其餘 `confidence=keyword`。`general` 和 `bouldering` 僅抽查。
- 台灣岩場路線影片：預設 `outdoor_sport / technique`（路線 beta），標題有「傳攀／trad／裂隙」者歸 `trad_multipitch`。這些是攀爬紀錄，**不是教學**。
- 欄位：brief 指定的 9 欄，再加 `source`、`source_category`、`featured` 三欄。`language` 依標題＋描述的字元判斷（有假名→ja，有漢字→zh，否則 en），無法分辨繁簡與粵語。

**stage × topic 覆蓋（全部 2,372 筆）**

| stage | technique | training | injury_prevention | safety | gear | mental | nutrition | outdoor_ethics | competition | 合計 |
|---|---|---|---|---|---|---|---|---|---|---|
| bouldering | 49 | 49 | 3 | 1 | 31 | 3 | 0 | 2 | 19 | 157 |
| toprope | 8 | 0 | 0 | 10 | 15 | 0 | 0 | 0 | 0 | 33 |
| lead | 9 | 1 | 0 | 11 | 3 | 3 | 0 | 0 | 0 | 27 |
| outdoor_sport | 590 | 3 | 2 | 9 | 28 | 0 | 0 | 8 | 1 | 641 |
| trad_multipitch | 49 | 11 | 0 | 10 | 45 | 0 | 0 | 1 | 0 | 116 |
| general | 253 | 520 | 50 | 62 | 408 | 21 | 17 | 22 | 45 | 1,398 |

**只算教學類（`videos.json` 來源，排除台灣岩場路線紀錄）**

| stage | technique | training | injury_prevention | safety | gear | mental | nutrition | outdoor_ethics | competition | 合計 |
|---|---|---|---|---|---|---|---|---|---|---|
| bouldering | 48 | 49 | 3 | 1 | 31 | 3 | 0 | 2 | 19 | 156 |
| toprope | 8 | 0 | 0 | 10 | 15 | 0 | 0 | 0 | 0 | 33 |
| lead | 9 | 1 | 0 | 11 | 3 | 3 | 0 | 0 | 0 | 27 |
| outdoor_sport | 18 | 3 | 1 | 8 | 28 | 0 | 0 | 8 | 1 | 67 |
| trad_multipitch | 39 | 11 | 0 | 10 | 45 | 0 | 0 | 1 | 0 | 106 |
| general | 253 | 520 | 50 | 62 | 408 | 21 | 17 | 22 | 45 | 1,398 |

**語言**：en 1,779、zh 584、ja 9。zh 幾乎全是台灣岩場路線紀錄（572 outdoor_sport + 10 trad），中文**教學**影片在任何 stage 都是 0～1 部。

## §2 影片缺口：建議新增頻道／播放清單（`processed/channels-to-add.json`）

查核腳本：`scripts/yt_probe.py`、`scripts/yt_search.py`、`scripts/yt_playlists.py`（只讀公開頁，不下載影片）

- 26 筆，每個 URL 都在 2026-12-10 直接抓 YouTube 頁面確認過。格式沿用 `apps/web/scripts/channels.json`，另加 `kind`、`language`、`stages`、`reason`、`verified_via`。
- 種類：播放清單 19、整個頻道 7。台灣來源大多只有 2～7 支相關影片，所以多半只收播放清單。
- 語言：en 14、zh-Hant 9、zh-Hans 2、yue 1。
- 對應 stage（一筆可多個）：trad_multipitch 12、outdoor_sport 8、toprope 7、bouldering 5、lead 5。
- 繁中重點：攀岩好好小教室（龍洞固定點、垂降）、ZA 垂直探險、艾格探險（頂繩）、Camp4 安檢卡考試流程、double8 新手必看等。英文重點：Climbing Tech Tips、BMC TV、DAV Climb Safe、AMGA Rock Tech Tips、DMM Learning to Trad Climb。

## §3 文章（`processed/articles.csv`）

重建與檢查：`python3 -I scripts/build_articles_csv.py`（檢查欄位值、摘要長度、重複網址）

- 69 筆，每筆網址都經搜尋結果或實際開啟確認；摘要為自寫、≤ 50 字（最長 38 字），只描述內容範圍，不含繩索或救援步驟。
- stage：outdoor_sport 20、general 17、bouldering 9、lead 8、trad_multipitch 8、toprope 7。
- topic：safety 29、technique 8、gear 7、injury_prevention 7、outdoor_ethics 7、mental 4、training 3、competition 3、nutrition 1。
- 語言：zh-Hant 51、en 17、zh-Hans 1。author_type：association 22、individual 21、media 18、gym 8。
- `quality_note=warning` 2 筆：PTT 2003「龍洞死亡耳片警告」（耳片已大多更換，僅留作歷史）、PTT 2017 龍洞上方固定點用法（與 TOCC 現行建議不符）。
- 刻意不收：課程銷售頁（放 §4）、vocus 個人日記、只有社群帳號的來源。

## §4 課程與認證（`processed/courses.csv`）

重建：`python3 -I scripts/build_courses.py`（資料寫在腳本內，來源為 2026-12 查證的官網頁面）

- 欄位：provider, course_name, stage, city, url, certification, notes。不記價格、不記個別教練姓名。
- stage 除五階段外多了 `rescue`（自我救援）與 `coach`（教練資格）。
- stage 分布：toprope 12、outdoor_sport 11、lead 10、bouldering 9、trad_multipitch 8、rescue 3、coach 2。
- 城市（課程上課地點，不是業者所在地）：新北 29（多為龍洞戶外、傳攀、救援）、台北 12、台南 4、新竹 3、桃園 3、高雄 1、無城市 3（山協 CBT 檢定、教練制度等）。
- notes 標「需確認」者：頁面停在舊梯次或已額滿（艾格救援、ZA 救援 2021、TOCC GYMtoCrag 2024、冒險精靈 2025）。

## §5 活動與賽事（`processed/events.csv`）

重建與檢查：`python3 -I scripts/build_events_csv.py`（檢查 type、recurrence 值）

- 35 筆：competition 21、workshop 8、volunteer 2、festival 2、broadcast 2。annual 10、irregular 25（只有來源顯示連續年度舉辦才標 annual）。
- `usual_month` 只在來源明說或歷屆月份一致時填，25 筆留空。有填的 10 筆中，世錦賽 2027 年 8 月、LA28 奧運 2028 年 7 月是單一屆的公告日期，不是慣例月份。
- 山協官網有瀏覽器驗證擋爬，山協賽事改用公開的賽事系統（ctaa.j91.me）與 2025 年報 PDF；TOCC 各列都指向 tocc-climbing.org 公開頁，不用 FB。

## 學習路徑覆蓋總覽（各資料集 × stage）

| stage | 影片（教學類） | 影片中文教學 | 建議新增頻道 | 文章 | 課程 |
|---|---|---|---|---|---|
| bouldering | 156 | 1 | 5 | 9 | 9 |
| toprope | 33 | 0 | 7 | 7 | 12 |
| lead | 27 | 0 | 5 | 8 | 10 |
| outdoor_sport | 67（另有 574 部台灣岩場路線紀錄） | 0 | 8 | 20 | 11 |
| trad_multipitch | 106（另有 10 部台灣傳攀紀錄） | 0 | 12 | 8 | 8 |
| general／其他 | 1,398 | 1 | — | 17 | rescue 3、coach 2 |

（「影片中文教學」＝`videos.json` 來源、language=zh；頻道一筆可對多個 stage）
