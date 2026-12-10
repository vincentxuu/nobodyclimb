# 岩友口碑推薦資料（community）

這份資料是 Beta「岩友推薦」的來源：岩友在網路上公開推薦的地方、機構和商品。官方資料（健保署、衛福部等）在上一層目錄，不在這裡。
- 狀態：round 1 六個切片完成；round 2（補蒐）完成，2026-12-10，見文末「Round 2」
- 規格見 `BRIEF.md`，欄位寫法見 `scripts/CONVENTIONS.md`，缺口與待決事項見 `GAPS.md`

## 先讀這段
**公開的岩友口碑很薄，尤其是就醫和按摩這兩類。**

- **mention_count 很小**：大多數列只有 1–4 次提及。
- **mention_count=0**：只有業者自家宣稱，算不上岩友推薦。
- **哪些列不能當推薦用**：
  - 第 1 類 14 列裡，9 列只有自家宣稱
  - 另有幾列來自合作，例如岩館講座、podcast、出版社，不是就醫心得
- **口碑真正在哪裡**：大多在 FB 社團、IG、LINE 群和 Google 評論，依規定都沒抓。
- **不能拿來排名**：醫療類有醫療廣告風險，只能寫「N 位岩友提及」。

## 進度與列數
round 1 結束時 `processed/recommendations.csv` 共 251 列（備份在 `processed/recommendations.round1.csv`）；round 2 後為 304 列，見文末。

| # | 分類 | category | 列數 | recommend／mixed／warning | 只有自家宣稱 (0) | 2020 年前的提及 |
|---|---|---|---|---|---|---|
| 1 | 傷害、復健與就醫 | injury_medical | 14 | 13／1／0 | 9 | 2/11 |
| 2 | 運動按摩與恢復 | massage_recovery | 7 | 6／0／1 | 5 | 2/6 |
| 3a | 裝備：去哪買、換底 | gear | 35 | 見下 | 4 | — |
| 3b | 裝備：品牌與型號 | gear | 77 | 見下 | 1 | — |
| 3 合計 | 裝備 | gear | 112 | 80／22／10 | 5 | 4/35（只算有日期的列） |
| 4 | 岩場周邊食宿行 | crag_life | 50 | 31／12／7 | 4 | 15/44 |
| 5 | 學習：課程、團隊、岩館 | learning | 68 | 65／3／0 | 24 | 11/57 |

各類提及次數前幾名都在 `GAPS.md`，也可以跑 `python3 -I scripts/merge.py .` 重新產生。

## 來源
各切片用到的不重複 URL 數與主要網域，取自 `raw/NN-*.md`：

| 切片 | URL 數 | 主要來源 |
|---|---|---|
| 01 就醫 | 21 | 原岩官網、YouTube、PTT、podcast、診所官網 |
| 02 按摩 | 13 | PTT（I-Lan 板）、異數學院、岩館官網、個人部落格 |
| 03a 店家 | 33 | PTT（17，X-game、outdoorgear）、Threads 摘要、就是教不落、攀岩小妞 |
| 03b 品牌 | 40 | PTT（19）、Reddit（16 串，r/climbing、r/bouldering、r/climbharder 等） |
| 04 岩場周邊 | 69 | 個人攀岩部落格（Blogspot）、PTT、Mountain Project、TOCC |
| 05 學習 | 97 | PTT（21）、Vocus、七分之二的探索、攀岩小妞、Dcard 摘要、YouTube |

- **日期範圍**：2007–2026。舊文比例高，尤其是岩場周邊和 PTT 的裝備串。
- **PTT**：網頁版沒有 Climbing 板，改搜 X-game、outdoorgear、sttmountain、Hiking、MuscleBeach、I-Lan。

## 方法
1. 依 BRIEF 分六個切片蒐集。順序是 1、2、3a、3b、4、5，每個切片各自寫 raw 摘要和 parts CSV。
2. 抓取工具依這個順序：Groundlane MCP → Keenable keyless → Firecrawl、Jina 等。
   - PTT 用 `scripts/ptt.py`，會帶 over18 cookie
   - Reddit 直接存取被擋，改用 Firecrawl Alexandria 讀公開留言（付費 credits，見 GAPS）
3. **合併**：同一個地方在多篇文章出現，就併成一列，mention_count 相加，source_urls 最多留 5 個。一品堂中醫原本在第 1、2 類重複，已併入第 1 類。
4. **計數**：
   - 每位不同的岩友或作者算 1 次
   - Reddit 算不同留言者
   - PTT 算不同推文者
   - 只有業者自家頁的列記 0
5. **隱私**：
   - CSV 只寫機構或品牌名
   - 個人姓名只放在 `raw/practitioner-mentions.md`（38 人）
   - 用 script 比對過，CSV 裡沒有這些姓名
6. **不抓的來源**：FB、IG、LINE 和需要登入的頁面都沒抓；也沒抓 Google Maps 評論。quidproquo.cc 是使用者自己的網站，nobodyclimb.cc 是本專案的網站，兩者都不當口碑來源。

## 欄位怎麼讀（processed/recommendations.csv）
| 欄位 | 說明 |
|---|---|
| category / sub_category | 分類 / 子類。新增的子類有 `chinese_medicine`、`trad_protection`、`hot_spring` 等 |
| name | 機構、店家或「品牌 型號」。「（通用）」「（一般提醒）」開頭的是通則列，不是機構 |
| city, district | 品牌型號列留空；全台連鎖寫「全台多店」 |
| recommended_for | 推薦用途。岩場周邊列會寫岩場名，例如「龍洞 攀岩住宿」 |
| mention_count | 不同岩友提及次數；0 = 只有自家宣稱 |
| sentiment | recommend / mixed / warning |
| sample_quote | 40 字內，盡量改寫 |
| source_urls | 以 `\|` 分隔，最多 5 個 |
| latest_mention_date | YYYY-MM(-DD) |
| notes | 「僅自家宣稱」「非醫療」「須由醫師執行」「older post」、TW 或 intl 來源、合作或業配標記、待確認事項 |

## 檔案
- `processed/recommendations.csv`：合併表。由 `scripts/merge.py` 從 `processed/parts/*.csv` 產生，不要手改
- `processed/parts/NN-*.csv`：各切片的原始列
- `raw/NN-*.md`：逐篇摘要，只有 url、日期、重點，不存全文
- `raw/ptt/*.tsv`：PTT 相關看板的標題清單
- `raw/notes/gaps-NN.md`：各切片完整的缺口筆記
- `raw/notes/practitioner-NN.md`：各切片的個人姓名
- `raw/practitioner-mentions.md`：個人姓名合併版，不得進 processed 或 DB
- `scripts/`：
  - `ptt.py`：PTT 搜尋與擷取
  - `keenable.py`：Keenable 搜尋
  - `reddit_flatten.py`：整理 Reddit 留言
  - `build_*.py`：各切片產生 CSV。注意：重跑 `build_01`、`build_02` 會把一品堂的重複列還原，要再手動合併一次
  - `merge.py`：合併與檢查
  - `stats.py`：來源統計

## Round 2（2026-12-10）
規格見 `BRIEF-round2.md`。目標是補蒐，不重做 round 1。

### 來源
| 切片 | 內容 | 結果檔 |
|---|---|---|
| A 受阻網站 | Dcard、Mobile01、痞客邦改用別的抓取工具重試 | `raw/r2-A-blocked.md` |
| B PTT | 9 個關鍵字 × 13 個看板（X-game、outdoorgear、sttmountain、Hiking、MuscleBeach、Fitness、高雄、台南、新竹、桃園、TaichungBun、花蓮、台東），各搜最多 3 頁；1,147 筆命中，排除 round 1 和離題後剩 458 篇候選，讀了 83 篇 | `raw/r2-B-ptt.md`、`raw/ptt/r2-*.tsv` |
| C 南部、東部 | 壽山、關子嶺、墾丁、花蓮、台東、熊空 | `raw/r2-C-south-east.md` |
| D 影音 | 約 40 支台灣攀岩 YouTube 影片的說明欄、Firstory podcast show notes、引述 Google 評論的文章 | `raw/r2-D-media.md` |
| E 查證 | 國光 1811／1812、龍洞四季灣、龍洞住宿登記、8 間有疑問的岩館 | `raw/r2-E-facts.md` |

**抓取工具哪些可用**（A 切片測試）：
- Dcard：Cloudflare `get_url_markdown` 讀得到
- Mobile01：Cloudflare、Jina、Groundlane 都讀得到
- 痞客邦：只有直接 HTTP 加瀏覽器 UA 讀得到（`scripts/pagetext.py`）
- stealth-fetch：本輪連不上

本輪沒用任何付費服務，也沒用 Firecrawl。

### 合併方式
- `scripts/merge_r2.py` 以 `processed/recommendations.round1.csv` 為底，讀入 `processed/parts-r2/r2-*.csv`：
  - 若 category 加 name 和既有列相同：mention_count 相加；source_urls 附加，去重，最多 5 個；latest_mention_date 取較新的；notes 附加「R2: …」
  - 否則新增一列
- `processed/parts-r2/r2-E-fixes.csv`：查證後的修正，共 13 筆。notes 附加「R2 查證：…」，另有 2 列 sentiment 改為 warning（POGO、崩岩館民治教學館）
- 合併後重跑會得到同樣的結果，**不要再跑 round 1 的 `merge.py`**，它會用 round 1 的 parts 覆蓋掉 round 2
- 各切片的產生腳本：`scripts/build_r2_B.py`、`build_r2_C.py`、`build_r2_D.py`；YouTube 說明欄讀取腳本是 `scripts/yt.py`
- 個人姓名併入 `raw/practitioner-mentions.md` 的「Round 2」段。已用 script 比對，CSV 裡沒有這些姓名

### 列數與提及數（前→後）
| 分類 | 列數 | 新增列 | 提及總數 | 只有自家宣稱 (0) | recommend／mixed／warning（後） |
|---|---|---|---|---|---|
| injury_medical | 14 → 17 | 3 | 8 → 12 | 9 → 10 | 14／2／1 |
| massage_recovery | 7 → 8 | 1 | 3 → 3 | 5 → 6 | 7／0／1 |
| gear | 112 → 126 | 14 | 328 → 373 | 5 → 6 | 90／24／12 |
| crag_life | 50 → 58 | 8 | 76 → 83 | 4 → 5 | 37／13／8 |
| learning | 68 → 95 | 27 | 103 → 240 | 24 → 25 | 85／8／2 |
| **合計** | **251 → 304** | **53** | 518 → 711 | | |

既有列中有 66 次被加計提及。

### 提及數增加最多
| 列 | 分類 | 前 → 後 |
|---|---|---|
| Dapro 室內攀岩場 | learning | 3 → 12 |
| 市民抱石攀岩館 | learning | 4 → 12 |
| （通用）初學者先多爬再練指力 | learning（通則列，新） | 0 → 8 |
| 紅石攀岩 Redrock | learning | 2 → 8 |
| STONE 抱石館 | learning | 2 → 8 |
| Beastmaker 1000 | gear | 10 → 16 |
| 攀吶攀岩館 | learning | 4 → 9 |
| 嗨翻 High Fun（台南） | learning | 3 → 8 |
| 國立東華大學攀岩場（花蓮） | learning（新） | 0 → 5 |
| B1 Bouldering（台中） | learning（新） | 0 → 5 |

### 一句話結論
round 2 新增的提及大多是岩館和裝備。就醫、按摩、換底、南部與東部的食宿仍然很薄：
- injury_medical 只多了 4 次提及
- massage_recovery 沒有增加
- 新資料多半是 2007–2019 年的舊文

## 狀態欄位與軟刪除（2026-12-10）

已歇業的地點**不刪除**，改用軟刪除。`processed/recommendations.csv` 新增 5 個欄位：

| 欄位 | 說明 |
|---|---|
| `status` | `active`（未發現歇業）、`closed`（已確認歇業或停駛）、`suspended`（暫停開放）、`unverified`（疑似歇業，待確認） |
| `closed_at` | 歇業或暫停日期，來源沒寫就留空 |
| `status_note` | 判定依據 |
| `status_checked_at` | 查證日期 |
| `deleted_at` | 只有 `closed` 會填（填 closed_at，沒有就填查證日期）；進 DB 後預設查詢用 `deleted_at IS NULL` 排除，後台仍看得到 |

**前台顯示規則**：`closed` 不在前台出現（列表、搜尋、地圖、Beta 推薦、出攀規劃都不出現），只在後台看得到；`suspended` 照常顯示並標「暫停開放」；`unverified` 照常顯示，等確認後再改狀態。

目前狀態：closed 3（POGO、攀岩小館、國光客運 1811／1812）、suspended 1（龍洞南口海洋公園）、unverified 4。加欄位前的版本備份為 `processed/recommendations.round2.csv`。
**注意**：重跑 `scripts/merge_r2.py` 會蓋掉這些欄位，重跑後要重新加回。
