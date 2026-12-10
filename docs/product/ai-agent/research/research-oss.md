# Climbing Assistant Agent — 開源專案調研

調研日期：2026-12-09。Stars、最後 push 日期與 license 都是用 `gh api repos/OWNER/REPO` 實際查到的。標「推測」的是沒有查證的內容。

目標 stack：Hono on Cloudflare Workers + D1、Next.js、Expo RN、Workers AI、既有的 tool-calling agent loop。

---

## 0. 結論先講（依對我們的有用程度排序）

| # | 專案 | Stars | 最後 push | License | 拿來做什麼 |
|---|------|------:|----------|---------|-----------|
| 1 | [OpenBeta/sandbag](https://github.com/OpenBeta/sandbag) | 38 | 2026-10-05 | MIT | 等級換算表（CSV/JSON，score 對應各制度），可以直接放進 `packages/utils` |
| 2 | [Google-Health/consumer-health-research › personal_health_agent](https://github.com/Google-Health/consumer-health-research/tree/main/personal_health_agent) | 270 | 2026-12-01 | 子目錄 Apache-2.0 | Orchestrator＋DS／DE／Coach 三個 sub-agent 的 prompt 與路由 pattern，含症狀問題不診斷的 corner case |
| 3 | [OpenBeta/openbeta-graphql](https://github.com/OpenBeta/openbeta-graphql) | 61 | 2026-03-12 | AGPL-3.0 | Tick／Climb／Area 的資料模型（style 與 attemptType 的 enum、多制度 grades、gradeContext、safety） |
| 4 | [Stevie-Ray/hangtime-grip-connect](https://github.com/Stevie-Ray/hangtime-grip-connect) | 129 | 2026-11-22 | BSD-2-Clause | Tindeq、Force Board、Entralpi、WH-C06 等裝置的 BLE 連線，**有 `packages/react-native`**，Expo 可以直接接 |
| 5 | [lemeryfertitta/BoardLib](https://github.com/lemeryfertitta/BoardLib) | 178 | 2026-10-28 | MIT | 從 Kilter／Tension 等 Aurora 系 board 匯出使用者的 logbook，可以當「匯入板攀紀錄」的參考 |
| 6 | [yuhonas/free-exercise-db](https://github.com/yuhonas/free-exercise-db) | 2,235 | 2026-12-06 | Unlicense | 800+ 個動作的 JSON（肌群、器材、圖片），可以當訓練計畫的動作庫底層 |
| 7 | [google/adk-samples（現為 adk-recipes）travel-concierge](https://github.com/google/adk-samples/tree/main/python/agents/travel-concierge) | 10,761 | 2026-12-07 | Apache-2.0 | 依 inspire、planning、booking、pre-trip、in-trip 分段的 multi-agent，itinerary 以 JSON 為 state（`profiles/itinerary_*.json`） |
| 8 | [simonoppowa/OpenNutriTracker](https://github.com/simonoppowa/OpenNutriTracker) | 3,170 | 2026-12-07 | GPL-3.0 | 飲食紀錄 UX 與資料模型（餐別、份量、OFF＋FDC 來源）；台灣的食物資料改接食藥署開放資料 |
| 9 | [yashpatil582/voice-triage](https://github.com/yashpatil582/voice-triage) | 0 | 2026-05-29 | Apache-2.0 | 傷害分流的安全設計範本：LLM `safety_flags` 加上 deterministic regex 雙軌、取聯集，搭配 persona eval |
| 10 | [shaharnoy/Klettrack](https://github.com/shaharnoy/Klettrack) | 6 | 2026-10-21 | GPL-3.0 | 攀岩訓練與紀錄 App，可參考 timer protocol 清單（max hang 7-53、repeaters、4x4…）與「計畫 → 每日 → 動作 log」的 UX |
| 11 | [OSU-NLP-Group/TravelPlanner](https://github.com/OSU-NLP-Group/TravelPlanner) | 577 | 2026-11-25 | MIT | Hard／commonsense constraint 驗證器的設計，可以拿來驗證 itinerary 草稿 |
| 12 | [langchain-ai/langgraph](https://github.com/langchain-ai/langgraph) | 45,999 | 2026-12-08 | MIT | `interrupt()` human-in-the-loop pattern，對應「可編輯 slot」的草稿確認流程 |

**授權提醒**：AGPL／GPL 的專案（openbeta-graphql、open-tacos、OpenNutriTracker、Klettrack、CruxCoach、clawtrainer、smear-beta）只參考設計、schema 概念和事實性的 protocol 數據，**不要複製程式碼**。我們是閉源 SaaS，AGPL 的網路條款風險最高。可以直接 vendor 或依賴的是 MIT、BSD、Apache、Unlicense 這幾類。

---

## 1. 攀岩資料、logbook、等級換算

### 1.1 OpenBeta/sandbag — 等級換算（MIT）★ 首選
- https://github.com/OpenBeta/sandbag ・npm `@openbeta/sandbag`（0.0.55，週下載約 2.7k，來源 npmjs）
- 支援的制度（`src/scales/`）：YDS、French、UIAA、Ewbank、Saxon、Norwegian、Brazilian、V、Font、WI、AI、Aid
- **最值得拿的是資料檔** `src/data/routes.csv`、`boulder.csv`、`ice.csv`、`aid.csv`。每列以一個整數 `score` 為主鍵，對應各制度的等級，例如 `score,yds,french,uiaa,ewbank,saxon,norwegian,brazilian_crux` 與 `score,v,font`。
- 怎麼用：
  - 把 CSV 轉成 TS 常數放進 `packages/constants` 或 `packages/utils`，D1 的 ascent 表存 `grade_raw`（原字串）、`grade_system`、`grade_score`（int）。統計和推薦一律用 score 比較。
  - 台灣常用的是 YDS（運動攀）與 V／Font（抱石），sandbag 都有。
  - 注意：repo 有 40 個 open issue，個別換算有爭議，建議 vendor 一份自己維護，不要即時依賴。
- 替代方案：[Grantismo/climbing-grade.js](https://github.com/Grantismo/climbing-grade.js)（19★，MIT，最後 push 2022-08-17，已停止維護）

### 1.2 OpenBeta/openbeta-graphql — 資料模型（AGPL-3.0，只參考）
- https://github.com/OpenBeta/openbeta-graphql （61★，2026-03-12）
- `src/db/TickTypes.ts`（ascent log）：
  - `TickStyle = Lead | Solo | TR | Follow | Aid | Boulder`
  - `TickAttemptType = Onsight | Flash | Pinkpoint | Frenchfree | Send | Attempt | Redpoint | Repeat`
  - 欄位有 `notes, name, climbId, userId, style, attemptType, dateClimbed, grade, source`。`source` 有 'OB' 與 'MP'（Mountain Project 匯入），也就是說 tick 會記錄資料來源。
- `src/db/ClimbTypes.ts`：`grades: Partial<Record<GradeScalesTypes,string>>`（同一條路線可以同時存多制度的等級）、`gradeContext`（地區慣用制度）、`type: DisciplineType`（trad/sport/bouldering/deepwatersolo/alpine/ice/mixed/aid/tr 這些 boolean flag）、`safety`（PG／R／X 等，推測）、`pitches[]`、`fa`、`boltsCount`、`length`、`protection`、`lnglat`，以及 `_change` 編輯歷史。
- GraphQL schema 在 `src/graphql/schema/{Climb,Tick,Area,History}.gql`
- 怎麼用：對照我們 D1 的 ascents／routes 表，檢查 style 與 attempt 有沒有拆成兩個維度（「Lead + Redpoint」和「TR + Flash」是兩個獨立欄位）、grades 是否支援多制度、有沒有記錄 source。
- 前端可參考 [OpenBeta/open-tacos](https://github.com/OpenBeta/open-tacos)（243★，2026-07-28，AGPL-3.0，Next.js）的岩場、路線頁和 tick 流程 UX。
- 資料：[OpenBeta/climbing-data](https://github.com/OpenBeta/climbing-data)（105★，CC0-1.0，最後 push 2024-11-25）主要是美國路線，對台灣價值不高。

### 1.3 Board climbing logbook
- [lemeryfertitta/BoardLib](https://github.com/lemeryfertitta/BoardLib)（178★，MIT，2026-10-28）：Python 工具，可以下載 Kilter、Tension、Decoy、Grasshopper 等 Aurora 系 board 的資料庫與使用者 logbook（ascents、attempts）。如果要做「匯入板攀紀錄」，它的 API 呼叫流程和欄位對應就是現成規格。台灣岩館有不少 Kilter／Moon board，這點有實際價值。
- [lemeryfertitta/Climbdex](https://github.com/lemeryfertitta/Climbdex)（88★，MIT，2025-08-12）：board 題目的搜尋引擎，參考它的篩選 UX（角度、等級、hold）。
- [CruxCoach/CruxCoach](https://github.com/CruxCoach/CruxCoach)（5★，GPL-3.0，2026-12-08）：Android（KMP），支援 8 種 LED board、離線、log session，很新，參考用。

### 1.4 開源 logbook App（主要參考 UX）
- [shaharnoy/Klettrack](https://github.com/shaharnoy/Klettrack)（6★，GPL-3.0，2026-10-21，iOS Swift）：
  - 依 style、gym、grade、角度、hold 類型、顏色 log；可同步 Kilter／Tension 的 send
  - 用模板化的時間區塊排**訓練週期**，內建約 100 個動作的 catalog
  - `SeedTimerTemplates.swift` 的 timer protocol 名稱：Max-Weight 10s、**Max-Weight 7-53**、Short／Long duration repeaters、Min Edge、One-Arm Hold、Bouldering 4x4、Pull-Up Interval、Wide Pinch Wrist…。protocol 本身（秒數與組數）是事實性資料，可以自己整理成 JSON，但不要複製 Swift 程式碼。
- Ascently（原名 OpenClimb）https://git.atri.dad/atridad/Ascently ：offline-first，有可選的自架 sync server，也串 Apple Health／Health Connect。可參考離線 log 與 sync 的設計（stars 與 license 未查，推測為 FOSS 授權）。
- [UnclePedro/Climb-Harder-v2](https://github.com/UnclePedro/Climb-Harder-v2)（4★，AGPL-3.0，2025-06-28）：r/climbharder 社群做的訓練 logbook。

### 1.5 資料集
- 8a.nu 2017 年的 Kaggle 資料集（約 411 萬筆 ascent），原 repo 因 DMCA 下架（來源：[opendata.stackexchange](https://opendata.stackexchange.com/questions/11618/a-free-api-for-rock-climbing-locations)）。**有版權疑慮，不要用在產品上**，頂多拿來做研究或離線分析等級分布。

---

## 2. 訓練：hangboard、力量感測、週期化

### 2.1 Stevie-Ray/hangtime-grip-connect ★（BSD-2-Clause）
- https://github.com/Stevie-Ray/hangtime-grip-connect （129★，2026-11-22），demo：https://grip-connect.vercel.app
- 支援的裝置：Tindeq Progressor、PitchSix Force Board、Weiheng WH-C06、Frez Dyno、Griptonite Motherboard、Climbro、mySmartBoard、Entralpi、Kilter Board（燈）
- `packages/` 底下有 `core`、`react-native`、`capacitor`、`cli`、`runtime`、`docs`。**react-native 套件可以直接進 Expo**（需要 dev client／config plugin 處理 BLE，推測要搭配 react-native-ble-plx，接入前請先確認）
- 怎麼用：
  - 「session logging」模組自動記錄 max pull 和 RFD，取代手動輸入
  - 訓練計畫依實測 max force 的百分比給負重，例如「本週 repeaters 用 MVC 的 70%」
  - Web 版可以用 Web Bluetooth（只有 Chrome 系瀏覽器支援）

### 2.2 Hangboard timer 與 protocol 資料
- [letorbi/clawtrainer](https://github.com/letorbi/clawtrainer)（4★，GPL-3.0，**已 archived**）：Capacitor App，有自訂訓練程式編輯器，支援 Beastmaker 1000／2000 和 Griptonite 的握點圖。參考它的「程式 = 步驟 + 重複」資料結構。
- CRIMP Garmin hangboard timer（https://tanso.net/crimp/，GPL-3.0-or-later）：設計理念是「Programs are data」，用 JSON 描述 steps 和 repeats，內建 8 週入門計畫、7/3 repeaters、McLeod session。**這個 JSON 格式可以參考，用來設計我們的 `training_protocol` schema。**
- [leoalbesa/fingerlab](https://github.com/leoalbesa/fingerlab)（0★，2026-12，搭配 Tindeq）：手指力量測試與**滑車韌帶（pulley）復健**流程。專案很新、規模小，但「傷後回歸測試」的主題剛好對應 injury／rehab 模組。
- 週期化資料集：**沒有找到成熟的開源 periodization dataset**。建議自己定義 macro／meso／micro 的 schema，內容由教練撰寫，再參考 Klettrack 的 template 時間區塊設計。

### 2.3 通用動作庫
- [yuhonas/free-exercise-db](https://github.com/yuhonas/free-exercise-db)（2,235★，**Unlicense**，2026-12-06）：800+ 動作 JSON（primaryMuscles、equipment、level、instructions、images），可以直接匯入 D1 當肌力與對抗訓練的動作庫。攀岩專項動作（hangboard、campus、antagonist）還是要自己補。
- [wger-project/wger](https://github.com/wger-project/wger)（7,377★，AGPL-3.0，2026-12-07）：自架健身、營養、體重追蹤系統，有 REST API 和多語系動作庫。程式是 AGPL，不要 copy。動作資料的授權推測為 CC-BY-SA，使用前要確認。可參考它 workout → day → set → setting 的資料模型與 nutrition plan 模型。

---

## 3. AI 健康與健身 coaching agent

### 3.1 Google Personal Health Agent（PHA）★★ 最值得讀
- 論文：*The Anatomy of a Personal Health Agent*，arXiv [2508.20148](https://arxiv.org/abs/2508.20148)，2026-10-21 刊於 Nature（[doi:10.1038/s41586-026-11161-8](https://doi.org/10.1038/s41586-026-11161-8)，CC BY 4.0）
- **程式已開源**：https://github.com/Google-Health/consumer-health-research/tree/main/personal_health_agent （子目錄 LICENSE.txt 是 Apache-2.0；repo 根目錄 GitHub 偵測不到 license；論文的 Code availability 段落有寫 Apache 2.0）。官方說法是 model-agnostic，並附 `onetwo_anthropic.py` 等多模型 backend。
- 架構：
  - `pha/agents/orchestrator.py`、`data_science_agent.py`（把問題拆成統計計畫，在 sandbox 跑 Python）、`domain_expert_agent.py`、`health_coach_agent.py`
  - `pha/prompts/*.py`：四個 agent 的 prompt template
  - `pha/tools/python_sandbox.py`、`web_search.py`
  - 另有 `few_shots/`、`chat_logs/`、`tests/`
- 從 prompt 原文可以直接借的設計：
  - **Orchestrator 路由表**（`orchestrator_prompts.py`）：依問題類型指定 Main Agent 和 Supporting Agents。例如「依據我的資料給建議」由 DS 先分析、Coach 主答；「完整健康摘要」三個 agent 都參與。**Corner case：症狀問題交給 Domain Expert，"DO NOT provide diagnosis"，而且一律建議就醫。**不支援的請求（找醫師、管理資料源等）要明確說「不支援」並給替代方案。
  - **Health Coach prompt**（`health_coach_prompts.py`）：
    - 先問 WHY 和目標，再問限制條件（時間、金錢、非妥協項目）
    - 先問使用者試過什麼，再給建議
    - 一次只處理一件事
    - 有 [ANALYSIS] 資料時要先講資料發現，不要問資料已經能回答的問題
    - 定期覆述計畫確認共識
    - 「不要在排除可控因素前就叫人看醫生」。**注意：這條對攀岩傷害要反過來，紅旗症狀時必須立即建議就醫。**
    - 另有 Memory state prompts（GOAL_PROMPT 等），用來把對話狀態抽成目標與限制
- 對應到我們的 agent：
  - DS agent 對應「讀 D1 的 ascents 和 sessions 做統計」（我們不跑 Python sandbox，改用預先定義的 SQL tool）
  - DE agent 對應傷害、貼紮、營養的知識問答（RAG）
  - Coach 對應訓練計畫與行為改變對話
  - Orchestrator 對應我們現有 agent loop 的意圖路由

### 3.2 小型 AI fitness coach repo（看 tool 切分就好，成熟度低）
- [gmen1057/fitness-coach](https://github.com/gmen1057/fitness-coach)（9★，MIT，2026-06）：Next.js + FastAPI，**27 個 MCP tools**（workout 計畫、進度追蹤），支援多 provider。參考它的 tool 清單怎麼切。
- [Joe-Heffer/trainer](https://github.com/Joe-Heffer/trainer)（3★，MIT，2026-10）：LangChain + MCP + Strava 資料。
- 結論：還沒有成熟的開源「AI personal trainer」。PHA 是目前品質最高的參考。

### 3.3 自然語言飲食紀錄
- [simonoppowa/OpenNutriTracker](https://github.com/simonoppowa/OpenNutriTracker)（3,170★，GPL-3.0，2026-12-07，Flutter）：成熟的開源卡路里 App，資料源是 Open Food Facts 加 USDA FDC。參考餐別、份量單位、TDEE 計算的 UX 和資料模型。
- [willypete10ag/Chomp](https://github.com/willypete10ag/Chomp)（1★，MIT，2026-10）：自架的「對話式 meal log」MCP server。例如 "Two scrambled eggs and a slice of sourdough at 8" 會解析成一筆早餐，再查表、記錄、回報當日進度。**正好是 NL 解析 → 查表 → 確認 → 寫入的 tool 設計範例**，很小、容易讀。
- [andreadelorenzis/libremeal](https://github.com/andreadelorenzis/libremeal)（0★，AGPL-3.0，2026-12）：可以用打字、語音或拍照記錄，離線 316 萬筆食物、SQLite、BYO LLM。
- **台灣在地資料**：衛福部食藥署〈食品營養成分資料集〉https://data.gov.tw/dataset/8543 。授權是政府資料開放授權條款第 1 版（可以商用，需要標示出處），格式有 CSV、JSON、XML，每 3 個月更新，欄位包含樣品名稱、俗名、每 100 g 含量、每單位重等。建議匯入 D1，並用 bge-m3 為「俗名」建 embedding，處理「一碗滷肉飯」這類口語。
- 補充：[openfoodfacts/openfoodfacts-server](https://github.com/openfoodfacts/openfoodfacts-server)（1,222★，AGPL-3.0）。資料本身是 ODbL，用條碼查包裝食品可以直接走它的公開 API，不需要自己部署。

### 3.4 傷害分流（symptom triage）與安全設計
- [yashpatil582/voice-triage](https://github.com/yashpatil582/voice-triage)（Apache-2.0，Next.js/TS）：
  - 每個 turn 回傳結構化的 `Turn { reply, safety_flags, end }`（Zod schema）
  - **雙軌安全**：LLM 的 `safety_flags` 是主訊號，`lib/safety.ts` 用 deterministic regex 掃原始輸入當副訊號，UI 依**兩者聯集**升級處理（「寧可一次誤報，不要一次漏報」）
  - 紅旗觸發就提前結束對話，最後產出結構化的 `IntakeSummary`
  - Persona eval：8 個合成病人，涵蓋自我照護、門診、急診、ER。通過條件包含「該升級的必須在 N turn 內結束」和「不該升級的不能誤報」，另有 `tests/safety.test.ts` 單元測試
  - 技術棧接近我們（TS + Zod），pattern 可以直接搬
- [Navyachhoker/symptom-checker](https://github.com/Navyachhoker/symptom-checker)（4★，沒有 license，**不可複製**）：LangGraph 流程是「抽取結構化臨床資訊 → rule-based safety check（`backend/app/agent/safety.py`）→ clinical scorer → 可選 specialist → 輸出 urgency 分級（low／moderate／high／emergency）」。只參考流程。
- Eval：[openai/simple-evals](https://github.com/openai/simple-evals)（4,720★，MIT）內含 HealthBench（rubric-based 健康對話評測），可以借它的 rubric 寫法來設計我們 injury 模組的 LLM-judge 標準（推測：HealthBench 的實作放在該 repo 內，使用前確認路徑）。
- 套到攀岩的安全設計建議：
  - 紅旗規則表（deterministic），例如：手指聽到「pop」聲加上腫脹或瘀青（可能 A2 pulley rupture）、麻木或刺痛、關節變形、無法負重、墜落撞到頭、胸痛
  - 命中紅旗時，跳過 LLM 建議，直接給「停止攀爬 → 就醫」的固定模板
  - 其他情況只給一般資訊和保守的 rehab 指引，加上免責聲明
  - Rehab 與貼紮內容只從人工審核的知識庫 RAG 取得，不讓 LLM 自由生成劑量

---

## 4. 行程規劃 agent（可編輯 slot 的 itinerary 草稿）

- **google/adk-samples › travel-concierge**（Apache-2.0）：https://github.com/google/adk-samples/tree/main/python/agents/travel-concierge （repo 已改名 google/adk-recipes，10,761★）
  - 依旅程階段切 sub-agent：inspiration、planning、booking（pre-booking），以及 pre-trip、in-trip、post-trip（post-booking）
  - **itinerary 是一份 JSON state**，用 scenario 檔載入（`travel_concierge/profiles/itinerary_empty_default.json`、`itinerary_seattle_example.json`），每個 agent 讀寫同一份 state，等於「可編輯 slot」的 data model
  - 有 eval 資料（`eval/data/inspire.test.json`、`pretrip.test.json`、`intrip.test.json`）
  - 搭配 Google Maps grounding。在台灣可以換成 CWA 天氣 API 和我們自己的岩場資料庫
- **langchain-ai/langgraph**（MIT）：用 `interrupt()` 暫停 graph，讓使用者修改 state 再 resume，是「草稿 → 使用者改 slot → agent 重算受影響部分」的標準 pattern。我們沒有 LangGraph，但可以在 Workers 上用 D1 存 draft 加 Durable Object 或 Workflows 做暫停與續跑（推測可行，需要 PoC）。
- **OSU-NLP-Group/TravelPlanner**（577★，MIT，ICML'24）：benchmark 把 constraint 分成 hard（預算、日期、交通）和 commonsense（不能重複、時間合理），各自寫成程式化 evaluator。建議照這個做法實作 `validateTripDraft()`：每個 slot（日期、岩場、交通、住宿、天氣 fallback、雨天備案）跑 deterministic 檢查，LLM 只負責填和改。
- [crewAIInc/crewAI-examples](https://github.com/crewAIInc/crewAI-examples)（6,169★，**已 archived**，沒有 license）：內有 trip_planner 範例，已經過時，不建議參考。

建議的 slot schema（概念）：`trip { dates, party[], skill_level, discipline, budget } → days[] { crag_id, routes_shortlist[], transport, lodging, weather_check, rain_plan, gear[] }`。每個 slot 帶 `source`（user／agent／default）和 `locked`，使用者鎖住的 slot agent 不能動。

---

## 5. Pose estimation 與影片 beta 分析

整體結論：**沒有成熟的開源專案**，都是學生專題或 PoC 規模。

| 專案 | Stars | License | 內容 |
|------|-----:|---------|------|
| [mcloses/smear-beta](https://github.com/mcloses/smear-beta) | 7 | GPL-3.0 | 用 YOLOv7 偵測攀岩者與 pose，加上**fine-tuned MaskRCNN 偵測岩點，附自訂 hold dataset** |
| [temi-ro/climb-pose-estimation](https://github.com/temi-ro/climb-pose-estimation) | 4 | 無 | MediaPipe：重心（CoG）、四肢負荷分析、判斷成功或失敗 |
| [matthewtang29/BetaVision](https://github.com/matthewtang29/BetaVision) | 0 | MIT | 一鍵標記路線、逐個 hold 追蹤手腳接觸（OpenCV + MediaPipe + FastAPI），2026-12 仍在更新 |
| [agmonp/crux-climbing-tracker](https://github.com/agmonp/crux-climbing-tracker) | 0 | 無 | MediaPipe，用 hip trajectory、Savitzky–Golay 平滑後算速度與 jerk、static／moving 時間、可解釋的 coaching cue（停頓、靜止時直臂）、手腳接觸時間軸 |
| Stanford CS231n 2024 專題報告 | – | – | [Using Pose Estimation to Analyze Rock Climbing Technique](https://cs231n.stanford.edu/2024/papers/using-pose-estimation-to-analyze-rock-climbing-technique.pdf) |

- 可以借的：crux-climbing-tracker 的**可解釋指標定義**（hip path directness、static time、straight-arm ratio），以及 BetaVision 的 hold contact timeline。
- 架構建議：Workers 不適合跑 pose。可以在 mobile 端用 MediaPipe Pose（on-device）抽 keypoints，只把 keypoint JSON 上傳；Worker 端算指標後交給 LLM 產生文字 beta 回饋。這是推測，需要評估 Expo 上 MediaPipe 的整合成本。

---

## 6. 建議的優先動作
1. 把 sandbag 的 `routes.csv`、`boulder.csv` vendor 進 `packages/constants`，ascent 表加 `grade_score`。
2. 讀 PHA 的 `orchestrator_prompts.py` 和 `health_coach_prompts.py`，改寫成我們 agent 的路由表與 coach prompt。injury 的 corner case 改成紅旗優先。
3. injury 模組照 voice-triage 的雙軌 safety，加上 persona eval，接進現有的 LLM Judge 流程。
4. 飲食模組匯入食藥署營養成分資料，tool 流程參考 Chomp。
5. 訓練模組自訂 protocol JSON（參考 CRIMP 的 programs-as-data），動作庫用 free-exercise-db 再補攀岩專項，力量感測用 grip-connect 的 react-native 套件。
6. 行程模組定義 slot schema 加 `locked`／`source`，用 TravelPlanner 風格寫 validator。
