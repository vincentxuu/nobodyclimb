# NobodyClimb 攀岩助理 PRD

| 項目 | 內容 |
|---|---|
| 狀態 | 草稿（2026-12-09；2026-12-14 依外部參考文件補充時效、冪等、授權測試、上線門檻、海象、備案格等；2026-12-20 更新草稿歸屬，見 §5.1、§10 第 15 項） |
| 範圍 | Web（`apps/web`）＋ Mobile（`apps/mobile`）＋ Backend（`backend/`）＋ 共用 packages |
| 原型 | Claude Artifact 攀岩助理原型（私人連結，不外流），共 17 張畫面，對應見各模組「對應原型」欄 |
| 規範 | 依 `.claude/skills/project-rules/SKILL.md`（API 信封、packages 共用、DB 雙寫、i18n Link 等不變量）|
| 標示 | 「推測」＝本文件推論、未經查證或未實測；研究數據都附來源連結 |

---

## 1. 摘要

**一句話**：NobodyClimb 攀岩助理把攀登紀錄、訓練、出攀規劃等需求分成獨立模組。每個模組都是網站上的正式功能頁，agent 只在流程中最累的那一格起草內容，由對應模組管理草稿。使用者可以在聊天或功能頁檢視、修改，確認後才正式生效。

**為什麼現在做**

- 平台已有可用的 tool-calling agent（11 個 tools、2 個 sub-agent、skill／hook／MCP 機制），但輸出只有文字，也沒有「草稿 → 確認」流程。訓練 AI endpoint 做好了，卻沒有前端呼叫（見 §3）。
- 競品一個產品最多涵蓋 3 個模組。台灣的 VARO、High Climb 只做室內紀錄，訓練、傷害、營養、旅行在繁中市場仍是空白（[競品研究](#8-競品與開源參考)）。
- 傷害、營養、裝備汰換、繩索技術、共乘都有實際的法規或人身風險，需要先把邊界寫成規格，避免 agent 自由發揮。

**範圍**：使用者已確認「一次全做」。本 PRD 涵蓋 12 個模組（M12 攀岩心理 2026-12-15 決定加入，見 §10），加上共用能力，不砍範圍；§9 只列建議的實作順序與依賴。資訊架構採 7 個情境入口（§10 第 1 項已決）。

| # | 模組 | 情境入口 | 主要介入模式 |
|---|---|---|---|
| M1 | 攀登記錄（一句話記錄 Session） | 我的攀岩 | A |
| M2 | 路線 Beta、卡關解法與岩況回報 | 岩場與路線 | B＋C |
| M3 | 訓練與體能、課表 | 訓練與恢復 | C |
| M4 | 受傷與就醫（a 百科／b 紅旗分流／e 就醫摘要與訓練限制） | 訓練與恢復（另設「受傷了」捷徑） | B（規則引擎）＋C |
| M5 | 肌貼／白貼 | 訓練與恢復（掛在 M4、M11） | C（只取審閱過的內容） |
| M6 | 飲食與補給 | 訓練與恢復＋出攀規劃 | C |
| M7 | 出攀規劃（行程、交通、住宿、補給、留守人） | 出攀規劃 | B |
| M8 | 裝備（裝備庫、汰換、國內外通路、特賣） | 裝備 | A＋C |
| M9 | 學習路徑 | 學習 | C |
| M10 | 社群與活動（約爬、共乘、比賽、成就） | 社群與活動 | B＋C |
| M11 | 物理治療師後台（c 指派復健計畫） | PT 專用後台 | B（PT 端） |
| M12 | 攀岩心理（私密攀前／攀後自評與目標、課程轉介） | 訓練與恢復 | C |
| 共用 | 攀岩者檔案、同意中心、未成年保護、資料匯出、首頁提醒 | 首頁／設定 | C |

**成功指標**（基準值尚未量測，數字皆為推測，上線前補基準）

| 指標 | 目標 |
|---|---|
| 一次 Session 記 ≥3 筆所需時間 | 由目前「每筆走完整精靈」降到 1 分鐘內 |
| AI 草稿的確認率（確認數／產生數） | ≥60%；低於 40% 代表草稿不在使用者預期內，要收窄 skill |
| 紅旗案例升級率（eval set） | 100%（規則引擎，可測） |
| 訓練 AI 微調使用率 | 目前為 0（沒有前端），上線後有課表的使用者 ≥30% 每週用一次 |
| 未經確認就讓正式資料變更或觸發外部動作的 agent 操作 | 0（`manage_goals` 修正後） |
| 試點上線門檻（P1 前） | 至少 10 位試用者；≥80% 第一次使用、不求助就完成一筆 Session 紀錄；第一週有記錄的人，第二週仍有記錄的比例（先量基準，再定目標） |

---

## 2. 使用者意圖

意圖寫的是使用者真正想完成的事，不是操作。

| 模組 | 意圖 |
|---|---|
| M1 記錄 | 「爬完不想花力氣整理，但想看得到自己在進步。」 |
| M2 Beta／岩況 | 「下次去能過那條卡住的線」；「出發前知道那面牆現在能不能爬。」 |
| M3 訓練 | 「照著練真的會變強，而且不要把自己練傷。」 |
| M4 受傷與就醫 | 「痛的時候知道該不該停、該不該看醫生、看哪一科，然後盡快安全地回到牆上。」 |
| M5 貼紮 | 「受傷後回去爬時，用對的方式保護手指。」 |
| M6 飲食 | 「出攀那天有力氣爬完，補給不用臨時想。」 |
| M7 出攀規劃 | 「週末順利去岩場爬一天，平安回家，家人也放心。」 |
| M8 裝備 | 「確定身上的裝備是安全的，買新的時不花冤枉錢、不買到假貨。」 |
| M9 學習 | 「知道下一步該學什麼，才能安全地爬到想爬的地方（先鋒、戶外、多繩距）。」 |
| M10 社群 | 「找到可信任的夥伴一起爬，參加活動時有目標。」 |
| M11 PT 後台 | （PT）「病人回家後確實照計畫做，我看得到進度，有狀況能即時調整。」 |

---

## 3. 現況與缺口

調查基準：`develop` @ `4eef00dd`，2026-12-09 唯讀盤點。D1 線上資料（`ai_config.ai_mode`、後台新增的 skill）未驗證。

### 3.1 已使用者確認的六個缺口

| # | 缺口 | 證據 | 處理模組 |
|---|---|---|---|
| G1 | 訓練 AI endpoint 沒有前端 | `backend/src/routes/training.ts` 的 `POST /training/ai/generate`、`GET /training/ai/plan`、`POST /training/ai/feedback`，在 `apps/web`、`apps/mobile`、`packages` 都 grep 不到呼叫端 | M3 |
| G2 | 路線故事的 `story_type` 無法選 | 後端 enum `beta｜experience｜history｜safety｜other`（`backend/src/routes/route-stories.ts:26`），但表單只有標題與內文（`apps/web/src/components/route-story/RouteStoryForm.tsx`、`apps/mobile/src/components/crag/RouteStoryForm.tsx`），所以全部存成 `other` | M2 |
| G3 | Mobile 沒有訓練課表 | `apps/mobile/app/` 沒有 training 畫面；測驗結果頁也沒有連到訓練 | M3 |
| G4 | 沒有批次記錄 | `POST /api/v1/ascents` 一次只收一條路線（`backend/src/routes/ascents.ts` ~L330）。記 6 條＝走 6 次「岩場 → 區域 → 分區 → 路線 → 表單」精靈（`apps/web/src/components/ascent/CreateAscentDialog.tsx`） | M1 |
| G5 | `recommend`、`suggest_training` 實際上沒有開給 agent | `backend/src/services/agent/tools/db-registry.ts:30` 只載入 skill `allowed_tools` 的聯集，種子 skill 都沒列這兩個 tool（`manage_skill` 也一樣） | §5 |
| G6 | `manage_goals` 沒有確認就寫入 | `backend/src/services/agent/tools/goals.ts:65` 直接 INSERT／UPDATE `user_goals`，事後只用文字回報；違反 `docs/ai-agent/21-mcp-apps-plan.md`「不讓模型直接呼叫寫入工具」的決策 | §5 |

### 3.2 其他現況（新功能會接上或取代的地方）

| 領域 | 現況 | 缺口 | 相關檔案 |
|---|---|---|---|
| Agent 輸出 | SSE 只有 `token`、`token_reset`、`progress`、`done`、`error` | 沒有結構化卡片、沒有草稿／預覽事件 | `backend/src/routes/ai.ts`、`apps/web/src/components/ai/ChatWidget.tsx` |
| 醫療／營養防線 | agent prompt、guard 都 grep 不到醫療、營養、免責規則；「訓練後手指痛」會因含「訓練」直接進 coaching sub-agent | 需要分類器前置的安全分流與 output guard | `backend/src/utils/ai-prompts.ts:32`、`backend/src/utils/guardrails.ts`、`backend/src/services/agent/classifier.ts` |
| Skill 解析 | 沒有命中任何 skill 時會**載入全部 tools** | 工具數會超過 17 號文件的紅線（同時載入 ≤8） | `backend/src/services/agent/skills/resolver.ts` |
| AI 記憶 | `VALID_MEMORY_KEYS` 寫死 5 個 key，每個 key 只存一個值 | 受傷、行程這類歷史資料不能放記憶，要開正式資料表 | `backend/src/services/domain/memory.ts:41` |
| 完攀後副作用 | 目標自動達成是**靜默**的；推薦只用 toast 提示 | 需要在記錄後顯示結果卡 | `backend/src/services/domain/goals.ts`、`recommendation.ts` |
| 目標／人生清單／足跡 | 三套「意圖／歷史」各存自由文字地點與難度，和路線、岩場、攀登紀錄沒有關聯 | M1、M9 連到結構化 ID | `packages/schemas/src/bucket-list.ts`、`ClimbingFootprintsSection.tsx` |
| 岩場頁 | 有 CWA 36 小時預報（KV 快取 30 分）、交通攝影機、路線篩選 | 沒有出攀判斷、行程、目標清單、岩況回報 | `backend/src/services/domain/weather.ts`、`apps/web/src/app/[locale]/crag/[id]/CragDetailClient.tsx` |
| 訓練雙頁 | `/quiz/training/[type]`（可勾選的 4 週模板）與 `/profile/training`（唯讀分析）互不相連 | M3 合成一頁 | `apps/web/src/components/quiz/training/TrainingPageClient.tsx`、`backend/src/routes/coaching.ts` |
| 繩索題庫 | `/games/rope-system`（learn、exam、certificate，人工情境題） | M9 直接沿用，不讓 AI 出題 | `apps/web/src/app/[locale]/games/rope-system/` |
| 傷害 | 只有人物誌「傷痛勳章」標籤、人生清單 `injury_recovery` 分類 | 完全空白 | `docs/persona/`、`packages/schemas/src/bucket-list.ts` |

### 3.3 既有決策（本 PRD 沿用，不重議）

1. 訓練計畫採「模板＋AI 微調」。AI 不能改週期化階段順序、核心練習類型、休息日（`openspec/changes/add-quiz-ai-training`）。
2. 正式變更一律「預覽 → 使用者確認」，未生效的草稿由對應模組管理（`docs/ai-agent/21-mcp-apps-plan.md`）。
3. 同時載入的工具 ≤8 個；超過 20 個要用 Agent-as-a-Tool 或 tool search（`docs/ai-agent/17-service-architecture-redesign.md`）。
4. Workers 硬限 30 秒，整體請求逾時 25 秒（`docs/ai-agent/13-multi-agent-architecture.md`）。
5. 配額依 Climber Rank（麓 2 次／5k token … 巔 24 次／60k token），原子扣除、斷線退還。

---

## 4. 模組規格

### 4.0 所有模組共用的互動規則

| 規則 | 說明 | 依據 |
|---|---|---|
| 草稿卡 | AI 產出一律是虛線框＋✦ 的草稿卡，標「確認後才生效」；確認後轉實線 | 使用者確認的視覺規則 |
| 每張卡最多 2 個 action | 1 個主 CTA＋1 個次要；欄位可在卡上直接改；不巢狀捲動、不 drill-in | [OpenAI Apps SDK UI guidelines](https://developers.openai.com/plugins/concepts/ui-guidelines)（研究報告已查證） |
| 不確定的比對預設不勾選 | 例如路線同名、日期不明。**唯一例外是 M4 紅旗**：偵測到的紅旗預設勾選，因為錯誤方向只能往就醫升級 | 原型共同原則；M4 例外為本 PRD 設計 |
| 逐項保留／捨棄 | diff 卡每一列都有「保留」「不要」，可單格重生 | 競品 CoachedClimbing、Send Coach（[競品研究](#8-競品與開源參考)） |
| 依據可見 | 每張卡附「依據」：用到哪些紀錄、哪則 beta、哪條規則表 | [Microsoft Guidelines for Human-AI Interaction](https://www.microsoft.com/en-us/research/wp-content/uploads/2019/01/HAI.Guidelines.CHI2019.v10.share_.pdf)（推測：研究報告引用 G1／G2／G7–G10，「說明依據」對應的條目未逐條核對） |
| 確認後可復原 | 正式生效後顯示「復原」10 秒（推測，待 UX 測試）。按鈕顯示時間與模組允許復原的期限分開定義 | best-practices C3 |
| 資料不足不說話 | 紀錄太少時不硬給建議，直接退回模板或說明需要什麼資料 | 競品 Crux 的 session review |
| 資訊時效分三態 | 會變動的資料（天氣、海象、岩況、營業、封閉、特賣、店家）都存 `source_id`、`observed_at`、`fetched_at`、`valid_from`／`valid_to`，畫面顯示 fresh／stale／unknown 與來源時間。「沒收到警報」不能顯示成「沒有警報」；「沒有回報」不能顯示成「沒問題」 | 外部參考文件（2026-12 研究手冊 v1） |
| 未知≠確認沒有 | 「未知」和「確認沒有」用不同的畫面狀態：過敏原未知顯示「待確認」、召回批號不明顯示「待核」、營業狀態未知顯示「未確認」，不能沿用「不含」「沒有召回」「營業中」的樣式 | 同上 |
| 官方優先、不合成分數 | 官方封閉或公告的優先順序高於社群回報與投票（管理處、TOCC 等公告沒有統一 API，維護一份來源清單定期檢查，每筆附原文連結與公告日期）；天氣、海象、岩壁觀測各自顯示，不合成一個「安全分數」或「可以去」燈號 | 同上；與 M7「天氣只提醒」一致 |

下文每個模組的「可控性」以 agent-ux-design 範本四項檢查：

1. 每個 agent 動作前後都有使用者可介入點
2. 結果落在使用者預期內
3. 可「重生／微調單格／退回上一步」
4. 不是右邊一個 chat 視窗，是融進流程

---

### M1 攀登記錄：一句話記錄 Session

| 項目 | 內容 |
|---|---|
| 意圖 | 爬完不想花力氣整理，但想看得到自己在進步 |
| 苦工 | **重複勞動**：記 6 條＝走 6 次精靈；**空白恐懼**：心得欄是空白框；mobile 日期要手打「YYYY-MM-DD」；完攀後目標達成是靜默的 |
| 介入模式 | **A**：一段話 → AI 拆成多筆草稿 → 使用者勾選 |
| 對應原型 | 「我的攀岩：一句話記錄」（Session） |

**UI 流程**

| 格 | 內容 |
|---|---|
| 1 | 輸入框「說說今天爬了什麼（也可以用語音）」，預帶上次的岩場與今天日期；提示範例「今天龍洞校門口，海神 5.10b 一次就 flash，歐吉桑試了 4 次還沒過，最後跟繩爬了一條 10a」 |
| 2 | 「整理成草稿」→ 標頭顯示「龍洞・校門口・12/9」，可點改 |
| 3 | 每筆草稿一列：勾選框、路線名、難度、類型 chip（flash／redpoint／attempt／toprope…）、嘗試次數（＋1／−1）、一句筆記。比對不確定的列（同名、找不到）預設不勾，並顯示「可能是 A 區的 X 或 B 區的 X」讓使用者點選 |
| 4 | 「儲存 N 筆」→ 實線卡「已存 N 筆攀登」＋「復原」 |
| 5 | 結果卡（取代靜默副作用）：目標進度（例：「今年 flash 一條 5.10」達成）、人生清單里程碑命中、AI 推薦入口 |
| 6 | 嘗試多次未過的路線 → 提示「要不要把卡關的地方記下來，找找別的 beta？」→ 進 M2 |
| 7 | （選填）「今天有大墜落嗎？」→ 由 M8 起草繩子事件，另行確認後才重算；「今天有哪裡不舒服嗎？」→ 進 M4 |

**後端**

| 類型 | 名稱 | 說明 |
|---|---|---|
| 新 endpoint | `POST /api/v1/ascents/batch` | 一次寫多筆，交易內完成；`ctx.waitUntil` 的推薦與目標更新改成一次觸發，並**回傳**目標變化，供第 5 格顯示 |
| 冪等 | 每筆帶 `client_event_id`，DB 對 (`user_id`, `client_event_id`) 建唯一索引 | 第一次寫入回 201；內容完全相同的重送回 200 與原本的 id；同 id 但內容不同回 409；欄位不合法回 422。離線或網路不穩時重送不會產生重複紀錄 |
| 數字由程式算 | 結果卡、進度、回顧裡的數字（完攀數、次數、最高難度）一律由 SQL／程式計算，LLM 只把算好的值寫成句子，不自己加總 | §5.8 eval 檢查回答裡的數字等於 DB 計算值 |
| 難度保存 | 存使用者輸入的原始難度字串＋`grade_system`（YDS／French／V／Font…） | 不在寫入時換算；統計與進度依原始系統分組，換算（`OpenBeta/sandbag`）只用於排序或並排顯示 |
| 後續選項 | 從 [Boardsesh](https://www.boardsesh.com/about)（Apache-2.0）匯入 Kilter／Moon／Tension 板紀錄 | 推測：API 是否開放、資料授權與使用者授權流程都未查證，接之前要先確認。外部參考文件另提到 Kilter 已換新 App、舊資料庫停在 2026-01，MoonBoard 部分 API 失效（未查證），風險高，排在最後 |
| 新表 | `climbing_sessions` | 日期、岩場、ascent id 清單、session 筆記、是否公開；採用 `combine-climbing-records-plan` 規劃但未建的 `session_type` 概念 |
| 新 tool | `draft_session_log`（draft） | 輸入使用者原句＋預設岩場，呼叫既有 `search_routes`／`crag_info` 解析路線，輸出 `draft` 事件，由 M1 表單暫存。確認後只將勾選項目送至上述 batch API |
| Skill | `session-log` | 觸發詞：今天爬、記錄、完攀、flash、紅點；allowed_tools：`draft_session_log`、`search_routes`、`crag_info` |

**控制邊界**

- AI 不替使用者判定完攀類型；原句沒說的類型預設 `attempt` 且不勾選（依競品 VARO、Crux 的「絕不替使用者判定完攀」）。
- `is_public` 依使用者設定預設值，未滿 18 歲預設私密（現在 create UI 寫死 `true`，要修）。
- mobile 日期改成日期選擇器。
- 只能比對到資料庫內的路線；找不到的路線以「未收錄路線」草稿呈現，提供「回報新路線」入口，不自動建立路線。
- 現有 `user_route_ascents.ascent_type` 把結果（完攀／未完攀）、風格（flash／onsight／redpoint）、繩攀方式（頂繩／先鋒／跟攀）混在同一個值，「先鋒 redpoint」這種組合存不了。已決定拆成 `outcome`／`style`／`rope_mode`＋`discipline`（§10 第 9 項，2026-12-15）；migration 完成前第 3 格的 chip 維持現有值，舊資料缺的面向標未知。

**可控性**：[x] 1 [x] 2 [x] 3 [x] 4

---

### M2 路線 Beta、卡關解法與岩況回報

| 項目 | 內容 |
|---|---|
| 意圖 | 下次去能過那條卡住的線；出發前知道那面牆現在能不能爬 |
| 苦工 | **空白恐懼**：分享 beta 是空白框；**選擇焦慮**：beta 散在影片、故事、筆記，不知道哪則適合自己的身形；**資訊分散**：落石、錨栓、封閉公告散在 TOCC、管理處、FB |
| 介入模式 | 卡關解法 **B**（位置＋原因格子 → 候選解法）；筆記轉 beta **C**；岩況回報 **B** |
| 對應原型 | 「路線頁：卡關解法」（Crux）、「V2 卡關解法：互動 topo」（CruxV2） |

**UI 流程：卡關解法**

| 格 | 內容 |
|---|---|
| 1 | 路線標頭：「歐吉桑 5.11a・運動攀・18 m・7 個耳片・你已嘗試 4 次」；有岩況時顯示黃條，例：「12/2 回報：第 5 個耳片附近有鬆動岩塊（待核實）・來源 TOCC」 |
| 2 | 「卡在哪？」位置：在 topo 上點選，或選「第 4–5 耳片」這類區段 |
| 3 | 「卡的原因」chip（可複選）：夠不到／抓不住／腳沒位置／不敢衝／休息不到（2026-12-15 原型審查決定：不放「扣繩點」，繩索操作不在此給建議，轉介學習頁教材或現場教練） |
| 4 | 身形自動帶入「身高 168 cm・臂展 +3 cm（來自你的檔案）」，可改；檔案沒填時這格顯示為選填 |
| 5 | 「給我幾個解法」→ 先顯示摘要句讓使用者確認（「第 4–5 耳片、夠不到」），可「修改」 |
| 6 | 2–3 張候選解法草稿卡，依區段＋原因＋身形排序並明示排序依據，每張標來源（「根據 3 則 beta 故事和 21 筆攀登筆記」）與「N 人說有用」；beta 內文預設收合，點開才看（不暴雷，參考 VARO） |
| 7 | 「下次試這個」→ 加到這條路線的專案（回問閉環），同時可加到下次攀岩計劃；下次記錄這條路線時問「試了嗎？有用嗎？」，回寫「有用」計數 |

**UI 流程：筆記轉 beta**：記錄頁或路線頁的筆記旁出現「整理成 beta 分享」→ AI 把私人筆記改寫成 `story_type=beta` 草稿（去掉個人資訊）→ 使用者改後發布。`RouteStoryForm` 同時新增 `story_type` 選擇器（修 G2）。

**UI 流程：拍照建 topo**（2026-12-15 加入，參考 Stōkt 的 spray wall 掃描與開源 topo-agent 的 SAM 分割＋agent 挑點）：拍一張牆面照片 → AI 分割偵測所有岩點並編號 → 使用者點選自己路線的一個點，AI 挑出同色同路線的候選點 → 使用者修正（增刪、標 start／hand／foot／finish）→ 確認後存成結構化路線 topo，可分享、可掛 M1 記錄。偵測結果是草稿、使用者確認才寫入（draft/confirm 同構）；照片上傳移除 EXIF。室內抱石與 spray wall 先行，戶外岩壁（岩點非人工色塊）不適用此流程。

**UI 流程：岩況回報**

| 格 | 內容 |
|---|---|
| 1 | 類型：乾濕（含「這條線雨後容易滲水」的長期標記）／人潮／落石或鬆動岩塊／錨栓或耳片問題／封閉或公告 |
| 2 | 位置：分區 → 路線 → 第幾個耳片或上方固定點 |
| 3 | 描述＋照片（上傳時移除 EXIF） |
| 4 | AI 從描述與照片起草結構化回報，使用者確認後送出 |
| 5 | 版主快審（定位、重複、個資）→ 公開；乾濕、人潮依觀察時間自動到期；落石、錨栓案件保留處理歷程，由維護者（例如 TOCC）結案 |

**後端**

| 類型 | 名稱 | 說明 |
|---|---|---|
| 新 tool | `crux_beta_candidates`（read） | 讀同路線 `route_stories`（story_type=beta）、公開攀登筆記、相近身形回報，回傳候選與來源；資料不足時回空，不讓 LLM 自己編 |
| 新 tool | `draft_route_beta`（draft） | 筆記 → beta 草稿 |
| 新 tool | `draft_condition_report`（draft） | 描述 → 岩況回報草稿 |
| 新 tool | `draft_route_topo`（draft） | 牆面照片 → 岩點分割＋同路線候選點草稿；使用者修正確認後寫入 |
| 新表 | `route_projects`、`crag_condition_reports`（含 status、expires_at、resolved_by、history） | |
| 欄位 | `route_stories` 加 `crux_bolt_from`／`crux_bolt_to`、`crux_reasons`、`helpful_count` 已有 | 推測：需 migration |
| Skill | `beta` | 觸發詞：卡關、beta、怎麼過、crux |

**控制邊界**

- 候選解法只能從平台內的 beta 與筆記組合，必須附來源；沒有來源時顯示「這條線還沒有人分享 beta」並邀請分享，不生成。
- 岩況：照片、票數、「沒有回報」、日期到期都**不能**顯示成「安全」。封閉解除依發布權責方。嚴重疑慮可先顯示「待核實」。依據：[UIAA 錨栓警告](https://theuiaa.org/documents/safety-standards/UIAA_Anchor_Failures_2024.pdf) 指出目視可能看不到腐蝕。
- 官方封閉或公告（管理處、TOCC）與社群回報衝突時，以官方為準；社群回報只能補充，不能讓封閉顯示成開放。
- 試點先做龍洞，接上 TOCC 既有的回報與換栓計畫入口（[TOCC 更新計畫](https://www.tocc-climbing.org/rebolting-project)）；遊隼繁殖期封閉（[TOCC 2026 公告](https://www.tocc-climbing.org/post/2026-grand-auditorium-closed-temporarily)）以原文連結＋生效期間呈現。

**可控性**：[x] 1 [x] 2 [x] 3 [x] 4

---

### M3 訓練與體能、課表

| 項目 | 內容 |
|---|---|
| 意圖 | 照著練真的會變強，而且不要把自己練傷 |
| 苦工 | **領域門檻**：不知道今天狀態差該怎麼減量；**重複勞動**：兩個訓練頁不相通；mobile 沒有課表；AI 微調做好了卻看不到 |
| 介入模式 | **C**：選今天狀態 → AI 提出本週 diff → 逐項保留／不要 |
| 對應原型 | 「訓練與恢復：課表微調」（Training）、「V2 首頁：本週強度＋下一次出攀」（MainV2） |

**UI 流程**

| 格 | 內容 |
|---|---|
| 1 | 標頭「『技術流』模板・第 2 週／共 4 週」，沿用測驗人格對應的訓練學派 |
| 2 | 「今天狀態如何？」一鍵：很好／普通／不太到位／有地方痛（選「有地方痛」→ 直接進 M4 分流，不進微調） |
| 3 | AI 草稿「建議調整 N 項」，標「依：狀態、近 2 週紀錄、你設的訓練限制」 |
| 4 | diff 列：「指力板 半指 4×10 秒 → 開手握 3×10 秒」＋理由（「你在『受傷了』設定『左手無名指暫停半指』」）＋「保留／不要」 |
| 5 | 固定說明：「階段順序和休息日由模板固定，AI 只調組數、強度和替換動作。」以及指力板資格狀態 |
| 6 | 完成打勾、太難／剛好／太簡單回饋（接既有 `POST /training/ai/feedback`） |
| 7 | 錯過 >3 次 → 提供「重新對齊計畫」選項（延後一週／從本週重來／維持），不自動改 |

**後端**

| 類型 | 名稱 | 說明 |
|---|---|---|
| 接線 | `POST /training/ai/generate`、`GET /training/ai/plan`、`POST /training/ai/feedback` | 修 G1：web、mobile 都接上；新增 `apps/mobile/app/profile/training/` |
| 新 tool | `tune_training_week`（draft） | 呼叫 `AITrainingService`，由 M3 產生附課表版本的 diff。確認前原課表照常生效，確認時由服務端重查版本與訓練限制，只套用保留項目 |
| 新表 | `training_restrictions` | 來源（使用者／指派的 PT）、部位、限制內容（如「左手暫停半指」）、起訖；M4、M11 寫入，M3 讀取 |
| 新欄位 | 指力測試紀錄（25 mm 懸掛秒數、max hang） | 供指力板資格判斷；藍牙力量計（[hangtime-grip-connect](https://github.com/Stevie-Ray/hangtime-grip-connect)，BSD-2，有 React Native 套件）列為後續選項 |
| Skill | 既有 `coaching` 加 `suggest_training`、`recommend` 到 allowed_tools（修 G5） | |
| 合併 | `/profile/training` 分析與 `/quiz/training/[type]` 課表合成「訓練與恢復」頁 | |

**ARC／CARC 低強度有氧耐力（2026-12-22 新增）**

ARC（Aerobic Restoration and Capillarity，Anderson brothers 提出）：在牆上連續低強度攀爬 5–60 分鐘不休息，前臂微熱微痠但不 pump，結束時感覺還能繼續。CARC 是不上牆版（軟球／握力器長時間輕捏，可在家或通勤時做）。定位是課表模板中的「低強度量」項目，AI 只能在模板允許的週次與時長範圍內微調，不能取代指力／力量耐力等核心練習類型。

| 項目 | 內容 |
|---|---|
| 強度校準 | 以「不 pump」為準，不以 %MVC 數字為準。指屈肌 critical force 平均約 41% MVC（Giles et al. 2019，間歇 7:3 protocol），但連續抓握約 40–50% MVC 即血流阻斷，ARC 實際強度須遠低於此；文案不得寫「用 40% 最大指力爬」 |
| 機制與證據強度 | 目標適應：微血管增生、粒線體增加、代謝廢物清除，進而加快前臂再氧合。直接 biopsy 證據多來自腿部肌肉；攀岩者證據為 NIRS 再氧合速率等代理指標（Fryer et al. 2012）。2025 meta-regression（Mølmen et al.）顯示微血管增生主要在前 4 週、且多見於未受訓／中度受訓者，強度影響不大；粒線體則高強度長得快。**因此文案定位：ARC 的價值是能在不消耗恢復預算下堆訓練量，不是適應效率最高**；不得宣稱「長出微血管」為已證實的個人效果 |
| 排程原則 | 基礎期使用；巔峰期（project 衝刺）前移除，避免低強度神經肌肉適應干擾。ARC 可作高強度課的暖身／收操（5–10 分鐘暖身＋課後 10–40 分鐘）；CARC 排休息日或與攀爬課間隔最遠的時段。起步劑量：每週 2 次、每次 10–20 分鐘，逐週加量；選手級劑量（每週 3–6 小時）不作預設推薦 |
| 與 M4 的關係 | ARC/CARC 強度低但仍是前臂負荷；使用者有 `training_restrictions`（如肘部疼痛限制）時，AI 不得自動加入或加量，須經使用者確認；出現疼痛回報走 M4 分流，不以「低強度所以安全」略過 |
| 紀錄欄位 | 類型（ARC／CARC）、分鐘數、主觀 pump 程度（無／微痠／pump）、隔日疼痛分數（接 M4 疼痛紀錄）；pump 回報為「pump」時下次自動建議降強度或縮短 |

來源：[Lattice Training《ARCing and CARCing》](https://latticetraining.com/blog/arcing-and-carcing-can-something-so-simple-actually-help-you-improve-at-climbing)（2026-10-14，含 Mølmen et al. 2025 meta-regression 與選手案例；案例為軼事證據）、[Giles et al. 2019](https://doi.org/10.1123/ijspp.2018-0809)（critical force 41.0±6.2% MVC）。

**控制邊界（硬約束，使用者與 AI 都不能突破）**

| 規則 | 依據 |
|---|---|
| AI 不改週期化階段順序、核心練習類型、休息日 | 既有決策 `add-quiz-ai-training` |
| 指力板解鎖：≥16 歲且過生長陡增期、系統性攀爬 ≥2 年、25 mm 邊能掛 15 秒；不符合改給「用攀爬練手指」 | [Eva López 2018](http://en-eva-lopez.blogspot.com/2018/05/fingerboard-training-guide-i-preliminary-evaluation.html) |
| 未滿 18 歲不出現 campus board | Morrison & Schöffl（BMC 轉載）、[Schöffl 2018](https://pubmed.ncbi.nlm.nih.gov/30431364/) |
| `training_restrictions` 只有使用者本人或被指派的 PT 能解除，AI 不能 | 本 PRD |
| 使用者可覆寫 AI 的疲勞估計，但不能覆寫紅旗與硬約束 | Fitbod recovery override 模式 |
| 紀錄 <5 筆或 AI 不可用 → 原始模板 | 既有實作 |
| 漸進熱身固定排在指力板與高強度項目之前，AI 不能刪除或移到後面 | 推測：外部參考文件引用 [Kwolek & Laskowska 2026](https://www.jpccr.eu/)，未核原文，上線前請 PT 確認 |

**可控性**：[x] 1 [x] 2 [x] 3 [x] 4

---

### M4 受傷與就醫

M4 有三個使用者端子模組：a 傷害百科、b 紅旗分流、e 就醫摘要與訓練限制。子模組 c「物理治療師指派復健計畫」在 PT 後台，見 M11。

| 項目 | 內容 |
|---|---|
| 意圖 | 痛的時候知道該不該停、該不該看醫生、看哪一科，然後盡快安全地回到牆上 |
| 苦工 | **領域門檻**：分不出「休息就好」和「要看醫生」；看醫生時說不清楚受傷經過；傷後不知道哪些訓練要停 |
| 介入模式 | b 分流：**B，但結果由規則引擎產生，不是 LLM**；e 就醫摘要：**C**；a 百科：靜態內容 |
| 對應原型 | 「訓練與恢復：受傷分流」（Injury）、「V3 受傷分流：資訊圖主視覺」（InjuryV3） |

**定位（寫進所有文案）**：這不是診斷。判斷規則固定、由物理治療師審閱，只會往「該就醫」的方向升級。病名要由醫師面對面評估。

#### b 紅旗分流 UI 流程

| 格 | 內容 |
|---|---|
| 0 | 首次使用：健康資料同意（獨立頁，說明用途、保存、可刪除）。不同意也能用分流，但結果不存 |
| 1 | 「哪裡不舒服？」手臂／手部部位圖（手指、手掌、手腕、手肘、肩、下肢、頭頸、皮膚） |
| 2 | 「有沒有以下情況？（可複選）」紅旗清單，依部位切換。手指範例：受傷當下聽到「啪」一聲／明顯腫脹或瘀青／手指無法完全伸直或彎曲／麻木、刺痛或發冷／休息 2 週以上沒有改善／未滿 18 歲，手指關節痛 |
| 2a | 使用者也可以打一段描述；系統用**正規表示式＋LLM 兩軌**偵測紅旗，取聯集，偵測到的項目**預設勾選**並標「你提到『啪一聲』」（參考 [voice-triage](https://github.com/yashpatil582/voice-triage) 雙軌設計）。使用者可取消預勾（偵測會誤報，例：「沒有聽到啪一聲」、描述的是舊傷或他人傷勢），但取消需**二次確認**（「你提到『啪一聲』，確定沒有這個情況嗎？」），取消事件記錄到 `agent_safety_events`（§5.4）供誤報率統計；即使取消，結果帶仍保留一行提醒「你曾提到『啪一聲』，若實際有此情況，請就醫」——勾選決定結果級別，偵測訊號不因取消而消失 |
| 3 | 「看建議」→ 結果帶（三級）：**立即就醫**（119／急診）、**這週內就醫**（「先停止攀爬，這週內去看醫生」）、**先自我觀察**（附「出現上面任何一種情況就就醫」） |
| 4 | 「可以看哪一科」：例「骨科（手外科／運動醫學）、復健科」；固定說明「病名要由醫師面對面評估後才會知道」 |
| 5 | 次要動作：進 e（就醫摘要、訓練限制）或 a（傷害百科對應條目） |

#### 規則表（初版，**每列都要 PT／骨科醫師審閱後才能上線**）

| 部位 | 紅旗 | 結果 | 建議科別 | 狀態 |
|---|---|---|---|---|
| 手指 | 聽到／感到 pop＋劇痛、無法彎曲或抓握、外形改變、顏色或感覺改變 | 這週內就醫 | 骨科（手外科）、復健科 | 二手來源（Cliff Culture 2026），待審 |
| 手指 | 末節無法主動彎曲或伸直 | 這週內就醫（急） | 骨科（手外科） | 推測，待審 |
| 手指（<18 歲） | 不明原因 PIP 關節痛、休息 2 週不緩解 | **強制**就醫照 X 光，不給自我照護內容 | 骨科（小兒骨科／手外科） | 已查證：BOA Halsey 2023、BMC growth plate guide |
| 肩 | 脫臼或外觀變形、無力舉手、墜落後劇痛 | 立即就醫 | 骨科（運動醫學）、急診 | 推測，待審 |
| 下肢 | 無法承重走 4 步、骨頭壓痛（Ottawa ankle rules） | 立即就醫 | 骨科、急診 | 推測，待審 |
| 頭頸 | 撞擊後意識改變、嘔吐、頸部痛 | 立即就醫（119） | 急診 | 推測，待審 |
| 皮膚 | 紅腫擴散、化膿、發燒 | 這週內就醫 | 家醫科、皮膚科 | 推測，待審 |

科別寫法：台灣「運動醫學」是學會專科，不是衛福部部定專科，所以 UI 寫「骨科（運動醫學／手外科）」，不寫「運動醫學科」（[台灣運動醫學醫學會](https://www.tasm.org.tw/member/screening.asp)、[骨科醫學會](https://bone.org.tw/certifications/method/)）。資料來源整理見 research-best-practices B2。

#### e 就醫摘要與訓練限制

| 格 | 內容 |
|---|---|
| 1 | AI 從使用者勾選、描述與近 2 週攀登紀錄起草「給醫生看的摘要」，例：「12/7 龍洞攀爬時，左手無名指半指抓點時聽到啪一聲，之後彎曲會痛。近 2 週攀爬 6 次，以抱石為主。」只寫事實，不寫病名或分級 |
| 2 | 使用者「修改後存下」，可匯出或在診間直接出示 |
| 3 | 設定訓練限制（使用者自己選）：例「左手暫停半指」→ 寫入 `training_restrictions` → M3 下一次微調自動避開 |
| 4 | 看完醫生後：可填「醫師診斷」欄（自由文字＋選填分級）。只有填了醫師診斷，傷害百科才顯示對應的一般時程；邀請 PT 指派計畫（M11） |

#### a 傷害百科

- 結構化條目：部位、常見情況、一般病程、何時就醫、預防、貼紮（連 M5）。全部由 PT 撰寫或審閱，標審閱者與日期。
- 時程類內容（例：滑車傷害 Schöffl 2003 分級時程）只以「若醫師診斷為 X 級，一般時程是…」呈現，不讓使用者用問答自行判級。依據：[Schöffl 2003](https://pubmed.ncbi.nlm.nih.gov/12825883/)（604 位受傷攀岩者，滑車傷占 20%）；影像以超音波為首選（[Miro & Schöffl 2021](https://pubmed.ncbi.nlm.nih.gov/33966972/)），所以 AI 不能取代分級。
- 百科可公開閱讀，不需登入，屬一般衛教（醫療法 §87 II 的「病人衛生教育」）。

**後端**

| 類型 | 名稱 | 說明 |
|---|---|---|
| 規則引擎 | `backend/src/services/domain/triage/`（推測路徑） | 規則存 DB 並版本化（`triage_rules`，含審閱者、生效日）；純函式、可單元測試、可重現 |
| Endpoint | `POST /api/v1/injury/triage` | 輸入部位＋勾選項＋年齡段，回傳結果級別與科別；不經 LLM、不扣 AI 配額 |
| 新 tool | `map_symptoms_to_flags`（read） | LLM 只把描述對應到清單欄位，輸出給 UI 預勾，不輸出結果級別 |
| 新 tool | `draft_visit_summary`（draft） | 就醫摘要草稿 |
| 新表 | `injury_logs`、`injury_kb_articles`、`triage_rules`、`consent_records`、`training_restrictions` | 傷況屬敏感資料，見 §6 |
| 分類器 | 痛、傷、腫、麻、啪、扭到等詞 → 先跑紅旗正規表示式；命中就送 `safety` 事件（§5.4）並導到分流頁，chat 不讓 LLM 回答個人症狀 | |

**控制邊界**

- 不給病名、不給分級、不輸出「你可能是 X」。
- 系統不主動降級：使用者描述與勾選有衝突時取較嚴重者。使用者取消預勾紅旗屬於更正事實，須二次確認並記錄（格 2a）；取消後結果帶仍顯示原始偵測訊號的就醫提醒。原則與 UI 必須一致：平台已提醒、使用者自行更正，責任邊界才清楚。
- 不顯示 LEAF-Q 這類量表分數，只作為「建議找專業評估」的觸發（推測：顯示分數有「協助診斷」疑慮）。
- 文案禁語：治療、治癒、修復、診斷、處方、加速痊癒（醫療器材管理法 §46、§65）。

**可控性**：[x] 1 [x] 2（結果由固定規則產生，可預期） [x] 3（可「重新選擇」） [x] 4

---

### M5 肌貼／白貼

| 項目 | 內容 |
|---|---|
| 意圖 | 受傷後回去爬時，用對的方式保護手指 |
| 苦工 | **領域門檻**：H-tape、環狀貼、肌內效貼布的差別與證據不清楚 |
| 介入模式 | **C**：在 M4 結果、M3 限制、M11 PT 計畫旁顯示對應的貼紮卡；內容只取審閱過的知識庫 |
| 對應原型 | 「訓練與恢復：受傷分流」的傷害百科連結、「物理治療師後台」的「貼紮：攀爬時 H-tape 貼法（附圖解）」 |

**內容規格**

| 貼法 | 知識庫寫法 | 證據 |
|---|---|---|
| H-tape（白貼） | 滑車受傷後回到攀爬的低負荷保護 | [Schöffl 2007](https://pubmed.ncbi.nlm.nih.gov/17585178/)：n=8 超音波，肌腱與骨距離下降 16%；n=12 半指握力 +13% |
| 環狀貼（白貼） | 不能預防受傷，也不能讓受傷的手指「安全地爬難」 | Schweizer 2000：只吸收約 10% 弓弦力；Warme & Brooks 2000：有貼與沒貼的 A2 破壞負荷無顯著差異（二手轉述） |
| 肌內效貼布（肌貼） | 證據等級低，不作為滑車傷害的主要處置 | [Parreira 2014 系統性回顧](https://pubmed.ncbi.nlm.nih.gov/24856938/) |

**控制邊界**：AI 不生成貼法步驟，只引用有圖解、有審閱者的卡片；不宣稱療效；販售或推薦貼布商品時不得附療效說法（醫療器材管理法 §40、§46，推測）。

**可控性**：[x] 1 [x] 2 [ ] 3（靜態內容，不適用重生） [x] 4

---

### M6 飲食與補給

| 項目 | 內容 |
|---|---|
| 意圖 | 出攀那天有力氣爬完，補給不用臨時想 |
| 苦工 | **重複勞動**：每次出攀重想要帶什麼；**領域門檻**：攀岩日該怎麼補充 |
| 介入模式 | **C**：出攀規劃的「補給」格自動起草；訓練與恢復頁有能量補充衛教 |
| 對應原型 | 「出攀規劃：行程格子」的補給格 |

**UI 流程**

| 格 | 內容 |
|---|---|
| 1 | M7 行程確定人數、天數、進場時間後，補給格起草「2 人份：飯糰 4、香蕉 4、水 3 L」 |
| 2 | 依岩場規則自動排除：龍洞所在東北角管理處管有場域禁止炊煮、生火，所以排除需要加熱的食物，並寫明原因 |
| 3 | 替換選項：「在福隆買便當再進場（車站旁有 3 家・7 點開門）」 |
| 4 | 訓練與恢復頁的「攀岩日補充」衛教卡：每 1–2 小時補碳水、每小時約 250 mL 水或運動飲料（[Michael, Witard & Joubert 2019](https://doi.org/10.1080/2331205X.2019.1667199)） |
| 5 | （選填，預設關閉）Session 記錄時的「今天吃夠了嗎？」三選一（夠／差一點／明顯不夠），只回饋「是否吃夠」，不顯示熱量 |

**後端**：`fueling_checklist`（read，規則＋模板）、岩場 `restrictions` 欄位結構化（禁炊、禁露營）；周邊餐飲只存 Google `place_id` 或接 TDX 觀光餐飲（[Google Places 條款](https://developers.google.com/maps/documentation/places/web-service/policies)禁止快取其他欄位）。

**控制邊界**

| 規則 | 依據 |
|---|---|
| 不輸出減重、熱量赤字、目標體重、BMI 目標，也不做每餐熱量分數；對所有人一律如此，不只針對看起來有風險的人 | IOC REDs 2023（[Mountjoy, BJSM](https://doi.org/10.1136/bjsports-2023-106994)）；女性攀岩者飲食失調盛行率約 16.5%、男性 6.3%（[Joubert 2020](https://pubmed.ncbi.nlm.nih.gov/33345077/)） |
| 偵測到月經失調、持續限食、補償行為、壓力性骨折史 → 停止營養建議，轉介專業 | IOC REDs 2023、[IFSC REDs policy 2024](https://images.ifsc-climbing.org/ifsc/image/private/t_q_good/prd/uincnhk1ccbz8bezeoye.pdf) |
| output guard 封鎖減重相關輸出 | 本 PRD §5.6 |
| 補給或周邊餐飲的過敏原資料不明時顯示「待確認」，不能顯示成「不含」 | §4.0「未知≠確認沒有」 |

**可控性**：[x] 1 [x] 2 [x] 3 [x] 4

---

### M7 出攀規劃

| 項目 | 內容 |
|---|---|
| 意圖 | 週末順利去岩場爬一天，平安回家，家人也放心 |
| 苦工 | **重複勞動**：天氣、交通、末班車、停車、補給、裝備、住宿各查一次；**領域門檻**：哪裡能合法露營、受傷要打給誰 |
| 介入模式 | **B**：揪團卡為主介面（2026-12-15 原型審查決定），行程格子為底層模型，每一格都能單獨「換一個」；LINE 揪團訊息產生器與平台邀請並存 |
| 對應原型 | 「出攀規劃：行程格子」（Trip）、「V3 出攀一日：時間軸主視覺」（TripV3） |

**UI 流程**

| 格 | 內容 |
|---|---|
| 1 | 輸入格：岩場、日期、人數、同伴（可選平台好友）、交通方式偏好 |
| 2 | AI 草稿標頭「龍洞 週六一日行・12/13・2 人・每一格都能換」；天氣列「週六 白天降雨 20%・東北風 3 級」，註明「中央氣象署鄉鎮預報・天氣只提醒，不會自動改行程」；下方另列「過去 24／72 小時實測雨量」（CWA 雨量站）與社群標記的易滲水路線，只陳述事實；海岸岩場加潮汐與海浪列（見後端）；岩壁有朝向資料時顯示日照與遮陰時段 |
| 3 | 交通格：「台鐵到福隆，轉 856 公車・約 2 小時・末班回程 17:40」或「開車，停龍洞南口停車場・假日 9 點前容易滿」 |
| 3b | 接近與下撤格：步道入口、步行時間、下撤路徑與最後一班車的關係；資料來自岩場資料或使用者回報，沒有資料時顯示「未收錄」，不推估 |
| 3c | 備案格：例「下雨 → 改去室內岩館 X」「長浪 → 改去內陸岩場 Y」；由使用者選，不自動替換主行程 |
| 4 | 路線格：「校門口：海神、歐吉桑、+1 條暖身」，標「從你的專案和目標挑的，都在你的程度內」；可連到 M3 本週課表的耐力日 |
| 5 | 補給格（M6） |
| 6 | 裝備格：對照 M8 裝備庫列「還缺：快扣 2 條」，替換「跟同伴借快扣（同伴的裝備庫有 14 條）」 |
| 7 | 住宿格：一日行顯示「不過夜」；過夜只列合法營地或合法旅宿，並寫明「龍洞所在的東北角管理處轄區禁止露營」 |
| 8 | 留守人格（選填詢問，可選「這次不用」；狀態機：請求→接受才生效、行程改了要重新確認、抵達不取消逾時、平安下撤送達才取消、逾時仍啟動並顯示待同步）：「留守人：小陳・預計 18:00 回報平安・逾時 1 小時會通知小陳，由他依約定處理」；報案卡（119、TOCC 救援點編號、急救器材位置、最近急診）可離線查看 |
| 9 | 「確認行程，傳給同伴」→ 平台邀請接受後才生效，或產生 LINE 揪團訊息（勾選段落複製到群組、分享連結只含勾選段落且不含留守人與電話、行程改了舊訊息失效需重新產生；平台不代發）；可匯出 iCalendar（`.ics`）加入行事曆 |
| 10 | 當天：出發回報、平安回報按鈕；逾時提醒留守人，並顯示最後同步時間。畫面明寫「逾時通知可能因手機沒訊號或推播延遲而沒送到，請和留守人約好沒收到消息時怎麼處理」 |

**後端**

| 類型 | 名稱 | 說明 |
|---|---|---|
| Sub-agent | `trip_planner` | 依 travel-concierge 的做法，行程是一份 JSON state，每格有 `source`（user／agent／default）與 `locked`；使用者鎖住的格 AI 不能動（[google/adk-samples travel-concierge](https://github.com/google/adk-samples/tree/main/python/agents/travel-concierge)） |
| 新 tool | `draft_trip`、`swap_trip_slot`（draft） | 起草與單格替換 |
| 驗證器 | `validateTripDraft()` | 程式化檢查：末班車早於預計離開、禁露營地點、缺必要裝備、天氣警特報；參考 [TravelPlanner](https://github.com/OSU-NLP-Group/TravelPlanner) 的 hard／commonsense constraint 分法 |
| 新 tool | `transit_plan`（read） | TDX 公共運輸旅運規劃 API（需會員 key，不計費；token 每 IP 每分鐘 20 次，Worker 端快取）（[TDX](https://tdx.transportdata.tw/webapi/File/Swagger/V3/4513f9d6-caae-4cf7-a50c-e7887bec804e)） |
| 新 tool | `legal_campsites`（read） | [全台露營場資料](https://data.gov.tw/dataset/132066)（政府資料開放授權，每季更新） |
| 既有 | `weather`、`crag_info` | 天氣改用 CWA 鄉鎮預報 F-D0047 做 3 小時級提醒（推測：現有服務用 36 小時預報，需擴充） |
| 新 | 海浪 | CWA 長浪監測（O-B0070-001）與沿海警特報；龍洞東北季風期（10–3 月）常有長浪。只顯示觀測與警特報，不判定能不能去 |
| 既有 | 潮汐 | 龍洞、墾丁已綁 CWA 潮汐測站（migration 0084 `crags.tide_location_id`）；另存測站對應與潮位基準面，顯示時註明測站與基準 |
| 新 | 日照與遮陰 | 用 [SunCalc](https://github.com/mourner/suncalc) 依日期、經緯度與岩壁朝向計算；分區或岩場朝向欄位 `aspect` 已決定加入、資料慢慢補（§10 第 10 項）；無資料時該列不顯示 |
| 新表 | `trips`、`trip_slots`、`trip_members`、`trip_checkins` | M7 以行程草稿保存未完成的規劃，草稿不發出邀請、不啟動留守通知。之後若接住宿或交通報價，報價存 `expires_at`，過期要使用者重新確認，不能用舊價格送出 |
| 欄位 | 岩場交通加 TDX `stop_id`／`station_id`；岩場加報案卡資料（接駁點、救援點編號、急救器材位置、最近急診及來源）；龍洞的救援點與器材位置可參考 TOCC 龍洞攀岩資料庫（longdong.web.app），使用前須與協會談合作與授權 | `crags.transportation` 在 migration 0039 |

**控制邊界**

| 規則 | 依據 |
|---|---|
| 只推薦合法營地／合法旅宿；不從網誌抽「某處可以搭帳」 | 東北角管有場域禁止炊煮、露營、生火，依發展觀光條例第 64 條第 2 項罰 5,000 元以上、100 萬元以下（[東北角公告](https://admin.taiwan.net.tw/necoast-nsa/ZhengfuZixunNecoast/Articles?a=18744)） |
| 天氣只提醒，不自動改行程，也不替使用者判定「可以去」 | research-lifestyle 共通原則 |
| 緊急入口直達 119；119 打不通而有任一家訊號時撥 112 | [消防署](https://www.nfa.gov.tw/cht/index.php?code=list&ids=66) |
| 未送達、定位過期、未核實的許可或保單範圍，不能顯示為已確認 | codex new-domains |
| 保險只提醒「請確認保單是否承保戶外攀岩」；例：安達旅平險官網明列戶外攀岩不在保障範圍 | [安達 FAQ](https://www.chubbtravelinsurance.com.tw/cti/tw-zh/home/help/faqs.html) |
| 最近急診：卡片顯示「直線約 N 公里」＋「導航」按鈕（Google Maps 免費連結 `google.com/maps/dir/?api=1&origin=岩場座標&destination=醫院座標`，實際車程與路況由 Google 顯示）；[OSRM](https://project-osrm.org/) 道路估算只在後台排序「哪家最近」用，不顯示給使用者；重傷由 119 依傷情安排後送 | 沿用網站現有做法（岩場頁 iframe 與 mobile 導航連結皆免 API key），不呼叫付費 Directions API；資料見 `data/processed/crag_nearest_er.csv` |
| AI 不代發訊息給同伴或留守人；「傳給同伴」由使用者按下 | 涉及他人的動作一律明確確認 |
| 缺海象資料時，不能因為潮位低就顯示「可通行」；潮汐只顯示預報值與測站 | §4.0 |
| 天氣、雨量、潮汐、岩況各自顯示，不合成「可以去」或安全分數；不採用「雨後 N 小時強制禁攀」這類替使用者下判斷的規則 | §4.0；砂岩雨後禁攀的通則不一定適用龍洞（推測） |

**可控性**：[x] 1 [x] 2 [x] 3（單格換） [x] 4

---

### M8 裝備

| 項目 | 內容 |
|---|---|
| 意圖 | 確定身上的裝備是安全的，買新的時不花冤枉錢、不買到假貨 |
| 苦工 | **重複勞動**：手動建檔型號、製造日；**領域門檻**：各品牌汰換規則不同；**資訊分散**：哪裡能試穿、換底、何時特賣 |
| 介入模式 | 建檔 **A**（拍吊牌 → 草稿）；事件 **C**（記錄時問「有大墜落嗎？」）；特賣 **C**（汰換時機＋特賣提醒） |
| 對應原型 | 「裝備：裝備庫與特賣」（Gear）、「V3 裝備壽命：磨損柱主視覺」（GearV3） |

**UI 流程**

| 格 | 內容 |
|---|---|
| 1 | 分頁：裝備庫／哪裡買／特賣行事曆 |
| 2 | 裝備庫每列：名稱、狀態（良好／注意／該換了）、規則說明，例「Mammut 9.8 mm 60 m 繩・每週使用約 3 年汰換・已 1 年・0 次大墜落」「La Sportiva Solution 41・使用 14 個月・約 110 次攀爬・該換底了」 |
| 3 | 「拍吊牌新增」→ OCR＋AI 起草品牌、型號、製造日、批號 → 使用者確認；品牌／型號全未知也可先建檔（勾幾個欄位存幾個、其餘標未知、召回待核） |
| 4 | 「記一次大墜落」或 M1 記錄時帶入 → 事件草稿 → 確認後重算 |
| 5 | 哪裡買：篩選實體店／電商／國外直寄；每家標類型、可試穿、換底、資料最後確認日期 |
| 6 | 特賣行事曆；起訖日未公布的特賣只能設「公布日期後通知我」，不以推估日期做開賣前提醒（2026-12-15 原型審查決定）；日期已公布者可設開賣前提醒 |
| 7 | 固定說明：「汰換依製造商規則表計算，只做提醒，不代表裝備安全。實際狀況請自行檢查。」 |

**種子資料**（research-gear-shops，2026-12 查核）

- 店家 60 筆：台灣 41、香港 6、海外 13；特賣 21 筆。岩館附設 pro shop 11 筆。確認有換底服務：岩流工作室 Boulderbug（寄修，半底 NT$1,500／全底 NT$2,000）等。
- 主要品牌台灣代理：Black Diamond→富聖國際（已確認）、Petzl 運動線→Futai（高）、Mammut→岳達（高）；La Sportiva、Mad Rock 代理有衝突，待確認。
- 跨境：同一批完稅價格 NT$2,000 以下免關稅與營業稅，半年內超過 6 次不再適用（關務署）。
- 每筆資料記 `last_verified`，超過 12 個月標「待確認」；特賣必填起訖日，過期自動下架；開放店家認領。

**汰換規則表（規則引擎，不交給 LLM）**

| 品項 | 規則 | 來源 |
|---|---|---|
| Petzl 紡織品、塑膠 | 製造日起最長 10 年；金屬無上限；特殊事件可能用一次就退役 | [Petzl](https://www.petzl.com/int/en/faq/what-is-the-lifetime-of-my-petzl-equipment-/000001190.html) |
| Mammut 繩 | 從未使用 10 年／一年一兩次 7 年／每月一次 5 年／每月數次 3 年／每週 1 年／幾乎每天不到 1 年 | [Mammut JP](https://www.mammut.jp/care/rope) |
| Edelrid 繩 | 偶爾使用 3–6 年；常用常墜落的繩一年後降為頂繩專用 | [Edelrid](https://edelrid.com/int-en/knowledge/knowledge-base/looking-after-your-climbing-rope) |
| BD 吊帶 | 正常使用約 3 年；妥善存放 10 年以上退役 | [BD QC Lab](https://blackdiamondequipment.com/blogs/stories/qc-lab-worn-belay-loops-and-retiring-a-harness) |
| 岩館快扣 | 最多用 1 年（DAV） | [DAV](https://www.alpenverein.de/artikel/nutzungsdauer-karabiner-seile-helme-klettersteigsets_a1acb469-ec21-4718-a487-9facc2f821d7) |
| 事件觸發 | 大墜落、接觸化學品、看得到繩芯、使用歷史不明 → 提示立即檢查 | 同上各原廠 |
| 召回 | 比對 [UIAA 召回清單](https://www.theuiaa.org/safety/safety-recalls/)；批號不明或吊牌讀不到時顯示「待核」，不顯示「沒有召回」 | |
| 岩鞋換底 | 前端剩約 1 mm、rand 未磨穿前換；以 Session 次數推估提醒 | [chalkandcrag](https://chalkandcrag.com/gear/climbing-shoe-care-and-resoling/) |

**後端**：`gear_items`、`gear_events`、`gear_retirement_rules`、`gear_shops`、`gear_sales`；tools `draft_gear_from_tag`（draft）、`draft_gear_event`（draft）、`gear_status`（read，規則引擎）、`find_gear_shops`、`gear_sales_calendar`（read）。

**控制邊界**

- AI 不說「還能用」；只能顯示規則計算結果與「請自行檢查」。不知道品牌或品項時顯示「無法計算，請依說明書」。
- 同品項不同品牌規則衝突時，只套該品牌自己的規則，不取平均。
- 鉤環、確保器、吊帶、繩索提示從代理商或授權通路購買。曾有仿冒鉤環 13 kN 就斷（標準 20 kN），購買時檢查 CE 四碼、EN 標準和 UIAA 標誌（Petzl 仿冒公告，research-gear-shops §6）。
- 不做二手市集。若未來開放交換公告，繩、吊帶、扁帶、頭盔禁止刊登（research-lifestyle §2.5）。
- 特賣只提醒、只連到店家，不導購分潤（推測：分潤涉及揭露義務，另議）。

**可控性**：[x] 1 [x] 2 [x] 3 [x] 4

---

### M9 學習路徑

| 項目 | 內容 |
|---|---|
| 意圖 | 知道下一步該學什麼，才能安全地爬到想爬的地方 |
| 苦工 | **選擇焦慮**：課程、檢定、證照分散在各館與兩個協會；**領域門檻**：不知道室內轉戶外需要哪些能力 |
| 介入模式 | **C**：依攀登紀錄與證照，提示「你的下一步」並連到課程 |
| 對應原型 | 「學習：下一步學什麼」（Learn）、「V2 學習：影片＋情境題＋課程＋實作」（LearnV2）、「V3 學習大膽版」（LearnV3） |

**UI 流程**

| 格 | 內容 |
|---|---|
| 1 | 兩個固定入口：「第一次去岩館」（抱石或上繩、總費用、租借、入場與確保規則、要帶什麼，沿用 `backend/src/routes/gyms.ts` 的費用與設施資料）、「室內轉戶外」（需要哪些能力、適合第一次去的岩場） |
| 2 | 階梯：抱石（已完成・32 筆紀錄）→ 上方確保（已通過原岩確保檢定）→ 先鋒攀（建議下一步）→ 戶外運動攀（需要先完成先鋒攀）→ 傳統攀、多繩距（長期目標） |
| 3 | 下一步卡（AI 起草理由）：「你的上繩紀錄已有 40 筆、最高 5.10c，可以開始學先鋒攀和先鋒確保。課程由岩館提供，報名會連到岩館網站。」 |
| 4 | 課程與檢定列表（深連結到岩館或協會報名頁） |
| 5 | 練習：連到既有 `/games/rope-system` 人工情境題庫與證書 |
| 6 | 我的證照：發證單位、取得日、到期日；到期前提醒 |

**資料**：中華民國山岳協會運動攀登教練 C／B／A 級（講習至少 24／32／40 小時；C 級需 20 歲以上、有效 CBT、攀爬測驗 5.10a/b、4 年到期）；中華民國攀登協會 C／B／A 級；岩館確保證（岩究所、原岩、永和運動中心）。來源見 research-lifestyle §5.1。

**後端**：`learning_path_rules`（規則：紀錄與證照 → 階段）、`courses`（目錄＋深連結）、`user_certifications`；tool `suggest_next_step`（read，規則＋AI 寫理由）、`list_courses`（read）。

**控制邊界**

- AI 不生成繩索系統、確保、救援的操作步驟，也不生成題目；只連到有資格者的教材、課程與既有人工題庫。固定說明：「繩索系統和救援技術需要現場教練指導，這裡只提供課程和檢定資訊，不提供操作步驟教學。」
- 不自營檢定，不做訂位與金流（各館已有自己的預約系統，research-lifestyle §5.2）。
- 「可以開始學」只代表紀錄達到門檻，不代表具備能力；不出現「你已經可以自己去戶外」這類結論。

**可控性**：[x] 1 [x] 2 [x] 3 [x] 4

---

### M10 社群與活動

| 項目 | 內容 |
|---|---|
| 意圖 | 找到可信任的夥伴一起爬，參加活動時有目標 |
| 苦工 | **空白恐懼**：發約爬貼文不知道要寫什麼條件；**重複勞動**：比賽、換栓志工日資訊散在各處；報名比賽後要自己排賽前課表 |
| 介入模式 | 約爬貼文 **B**（格子 → 草稿）；比賽 **C**（報名後提議起草賽前課表） |
| 對應原型 | 「社群與活動：約爬與比賽」（Community） |

**UI 流程**

| 格 | 內容 |
|---|---|
| 1 | 分頁：約爬／共乘／活動與比賽 |
| 2 | 「發起約爬」格子：時間、地點、類型（抱石／運動攀／頂繩）、程度範圍、需要的能力（例「需會先鋒確保」）、自備裝備 → AI 起草貼文 → 使用者改後發布。例：「週六 龍洞校門口 找確保夥伴・5.10–5.11 運動攀・自備繩子和快扣・需會先鋒確保」 |
| 3 | 共乘：只有司機能發布「本來就要去」的行程；分攤金額由系統依路線算油費加通行費，不能自訂 |
| 4 | 回應後對方同意才能聊天；隨時可封鎖、保密檢舉 |
| 5 | 活動與比賽行事曆（全國賽、岩館賽、TOCC 換栓志工日、IFSC 世界盃）；已報名的比賽顯示 AI 草稿「要依比賽日期幫你排賽前 4 週的課表嗎？」→ 進 M3 |
| 6 | 成就：只獎勵記錄、保養裝備、上課、參加志工 |

**後端**：`partner_posts`、`carpool_posts`、`events`、`user_blocks`、`reports`；tools `draft_partner_post`（draft）、`list_events`（read）。國際賽用 MIT 授權的 [sportclimbing/ifsc-calendar](https://github.com/sportclimbing/ifsc-calendar)；山協比賽系統沒有公開 API（推測：先徵求同意或人工維護）。

**控制邊界**

| 規則 | 依據 |
|---|---|
| 共乘只分攤油費與通行費、每天不超過 2 趟、不為接人繞路；平台不經手金流；不做 AI 配對或派車 | 公路法第 77 條第 2 項（未經核准經營汽車運輸業罰 10 萬元以上）；交通部 107 年函釋條件（律師文章引述，原文未公開）（[法規](https://law.moj.gov.tw/LawClass/LawSingle.aspx?flno=77&pcode=K0040001)） |
| 發布頁提示「乘客是否在保險承保範圍內，請自行確認」 | 推測：分攤油資時的理賠爭議未查證 |
| 未滿 18 歲帳號預設私密、不收陌生成人邀請、不顯示在約爬列表給陌生成人 | [BMC safeguarding](https://thebmc.co.uk/en/safeguarding) |
| 不做確保者評星；改用事實型標章（例「確保證已驗證」） | 社群反對給確保者打星（research-lifestyle §4.2） |
| 約爬頁固定聲明「平台不驗證對方的確保能力與經驗，離地前請自行確認」；沒有標章的人不顯示成「未通過」，只是沒有資料 | 外部參考文件引述 onBelay 的做法（未查證） |
| 成就不獎勵冒險：不做連續出攀天數、跳級、越級完攀徽章 | 攀岩動機研究把「以風險衡量進步」列為主題（research-lifestyle §6.2） |
| AI 不代發訊息、不代為報名 | 涉及他人的動作一律明確確認 |

**可控性**：[x] 1 [x] 2 [x] 3 [x] 4

---

### M11 物理治療師後台（子模組 c：指派復健計畫）

| 項目 | 內容 |
|---|---|
| 意圖（PT） | 病人回家後確實照計畫做，我看得到進度，有狀況能即時調整 |
| 意圖（使用者） | 照著自己的 PT 給的計畫回到牆上 |
| 苦工 | **重複勞動**：PT 每位病人重打一次計畫；**資訊斷層**：PT 看不到病人的攀登量與疼痛變化 |
| 介入模式 | **B（PT 端）**：PT 填評估格子 → AI 依該 PT 自己的範本起草 → PT 逐項確認 → 指派 |
| 對應原型 | 「物理治療師後台：指派復健計畫」（PT） |

**UI 流程（PT 端）**

| 格 | 內容 |
|---|---|
| 0 | PT 註冊：上傳執業登錄、執業處所；平台人工驗證後顯示「✓ 執業登錄已驗證」 |
| 1 | 病人卡：「小許的復健計畫・已同意分享：傷況紀錄、疼痛回報、攀登紀錄」。分享範圍由使用者逐項勾選、可隨時撤回 |
| 2 | 指派前提確認（PT 勾選）：已在執業機構對此病人完成面對面評估；已有醫師診斷或照會，或本計畫非以疾病治療為目的（物理治療師法 §12 II） |
| 3 | 評估格子：部位與 PT 判斷（例「左無名指 A2」）、疼痛趨勢（5 → 3 → 2）、傷後週數 |
| 4 | 階段：保護期（第 1–2 週）／漸進負荷（第 3–5 週）／回到攀爬（第 6 週起），階段由 PT 選 |
| 5 | AI 依**這位 PT 自己的範本**起草動作與劑量（例「手指主動屈伸・每天 3 次・各 10 下」「指力板開手懸吊・腳踩地減重・3 × 10 秒」「大點抱石・從大點開始・強度每週 +10%」），每列可改、可刪 |
| 6 | 貼紮卡（M5），例「攀爬時 H-tape 貼法（附圖解）」 |
| 7 | M11 草稿僅供 PT 續編。「確認並指派給小許」時重驗 PT 權限及使用者授權，通過後使用者才收到計畫；訓練限制同步到 `training_restrictions`；疼痛回報超過 5 分通知 PT |

**UI 流程（使用者端）**：受傷與就醫頁顯示「我的復健計畫」、每日勾選與疼痛 0–10 回報；回報達門檻時提示「已通知你的治療師」，並同時顯示紅旗分流入口。

**後端**：`pt_profiles`（執業驗證狀態、處所）、`pt_patient_links`（同意範圍、撤回時間）、`rehab_plan_templates`（PT 私有）、`rehab_plans`、`rehab_logs`；tool `draft_rehab_plan`（只在 PT 端可用，draft）。

**控制邊界**

- 計畫只能由已驗證的 PT 指派；平台與 AI 不會自動替使用者產生復健計畫（避免物理治療師法 §32「非 PT 執行物理治療業務」的風險）。
- AI 只依 PT 自己的範本起草，所有劑量由 PT 確認；送出者是 PT。
- 平台角色是「傳遞與紀錄」，比照龍骨王 LongGood Home、愛復健 iRehab 的模式（research-regulation §7、§3）。
- 對外不寫「提供物理治療」，寫「你的物理治療師可以在平台上指派計畫」（物理治療師法 §28：非物理治療所不得為物理治療廣告）。
- 不導流到特定診所、不收分潤（醫療法 §84、§61 風險，推測需律師確認）。
- 通訊評估：PT 不能只靠平台資料遠距評估開立新計畫；109 年函釋只允許在醫療機構的通訊診療計畫下進行（[臺灣物理治療學會轉載](https://www.tpta.org.tw/articles.php?pid=426&type=news)）。

**可控性**：[x] 1 [x] 2 [x] 3 [x] 4

---

### M12 攀岩心理（2026-12-15 決定加入，私密自評版）

| 項目 | 內容 |
|---|---|
| 意圖 | 攀爬前設定心智目標、攀爬後反思，把「怕墜落、怕失敗」變成可追蹤、可練習的東西 |
| 苦工 | **領域門檻**：墜落恐懼與表現焦慮是常見卡關原因，但沒有結構化紀錄就無從回顧進步 |
| 介入模式 | **C**：私密自評表單＋趨勢回顧；AI 只整理使用者自己的紀錄，不做心理評估或諮商 |
| 對應原型 | 無（2026-12-15 新增，待補原型） |

**內容規格**

- 攀前：本次目標（自由文字或選項：完成路線／練習墜落／享受攀爬）、自評緊張程度 0–10。
- 攀後：反思（做到了什麼、卡在哪、下次想試什麼）、自評與攀前對照。
- 趨勢：只給本人看的自評變化圖，不做跨人排行、不做公開比較。
- 墜落恐懼練習只做**課程轉介**（連 M9 課程清單），不安排無人督導的墜落練習流程。
- 反思分享走同意中心的到期授權（可撤銷、到期失效），預設私密。

**控制邊界**

- 心理紀錄屬敏感資料：獨立同意、可刪除、不進 AI 記憶（§5.7）、不供 agent 主動引用。
- 不做心理診斷、不用量表分數標籤使用者；自傷訊號維持 §5.4 安全前置（固定回覆＋1925），不進本模組流程。
- AI 不生成心理治療式回覆；回顧摘要只重述使用者自己的紀錄。

**可控性**：[x] 1 [x] 2 [x] 3 [x] 4

---

### 共用能力

| 能力 | 規格 |
|---|---|
| 首頁「AI 幫你注意到」 | 最多 3 則，每則一個 CTA，可關閉。例：「昨天龍洞的 3 條還沒記錄 → 一句話補記」「岩鞋已用 14 個月，該換底了；原岩換鞋季 2 月開始 → 看裝備」「週六龍洞降雨 20% → 排行程」。對應原型 Main、MainV2 |
| 攀岩者檔案 | 身高、臂展（M2 用，選填）、年齡段、程度、證照（M9）、慣用岩場。身形與年齡段由使用者填，不推估 |
| 同意中心 | 健康資料（傷況、疼痛、復健）、PT 分享範圍、位置（留守人回報）各自獨立同意，可隨時撤回；撤回後停止分享並提供刪除。分享授權（M4 就醫摘要給 PT、M11、行程給留守人）一律有到期時間、可撤銷，撤銷後連結立即失效 |
| 未成年保護 | 未滿 18 歲：帳號與紀錄預設私密、不收陌生成人邀請、不出現 campus board、手指關節痛走強制就醫規則 |
| 資料匯出與刪除 | 攀登紀錄、裝備、行程、傷況可匯出（CSV／JSON）；傷況與復健資料可單獨刪除；帳號可暫停公開或匯出後刪除（Kilter 事件的教訓：一開始就提供匯出） |
| 媒體上傳 | 依 [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)：限制檔案類型與大小、以內容判斷類型而非副檔名、伺服器端重新命名、移除 EXIF；刪除時一併清掉縮圖、標註與排隊中的背景工作 |
| 多語系 | 所有新頁面走 next-intl，訊息檔依模組拆在 `apps/web/messages/{locale}/{module}.json`；`zh-CN` 由 OpenCC 產生。港澳在地化先不做（§10 第 5 項）；幣別欄位預留、不寫死 TWD |

---

## 5. Agent 架構變更

### 5.1 讀寫分離與草稿確認

**草稿歸對應的業務模組管理。** 手動填寫與 AI 起草共用模組的資料模型、權限與驗證。Agent 負責理解意圖、呼叫模組起草、顯示卡片；本人在介面上確認後，由模組執行正式變更。取消集中式 `agent_drafts` 表及通用 AI 草稿寫入端點。聊天紀錄與追蹤日誌不保存可執行的草稿副本。

| 類型 | 行為 | 範例 |
|---|---|---|
| read | 自動執行 | `search_routes`、`crag_info`、`gear_status`、`transit_plan` |
| draft | 呼叫對應模組產生草稿或變更提案，送出 `draft` 或 `preview` 事件。可儲存未生效的內容；禁止直接發布、更新正式紀錄或觸發通知 | `draft_session_log`、`tune_training_week`、`draft_trip` |
| rule | 不經 LLM 的確定性服務，可以不在 agent loop 內 | 紅旗分流、裝備汰換、學習路徑門檻、行程驗證 |

#### 草稿如何保存

| 情境 | 模組責任 | 例子 |
|---|---|---|
| 新增且需要續編 | 優先沿用該模組的草稿狀態。若正式資料必填條件不允許半成品，使用模組自己的草稿結構。確認時沿用同一筆資料轉為正式狀態，或在同一交易內建立正式資料並消耗草稿 | M7 行程可先存部分欄位，離開聊天後仍可從行程頁續編。未確認前不發邀請 |
| 修改既有資料 | 模組保存或暫存差異與原始版本。保留現行版本、狀態和排程，放棄時只移除提案 | M3 課表微調、目標進度更新 |
| 一次性操作 | 可由模組前端表單暫存，確認後呼叫模組 API。未持久化時應提示離開後無法續編 | M1 一句話記錄、M8 新增裝備 |

需要續編的草稿應能由有權限的使用者在對應功能頁找回。草稿預設私有，不列入正式清單、統計、推薦、公開分享、排程或後續任務。各模組定義保存期限、清理方式與復原期限，沒有全站統一的 24 小時期限。敏感資料仍受同意中心與 §6 的授權及撤回規則限制。

#### 共用確認流程與驗收

1. **預覽**。由模組提供可編輯欄位、依據與允許的操作。持久化草稿用模組內的識別碼；暫存表單不需要先取得資料庫 ID。使用者能逐項修改和放棄。
2. **確認**。Web／Mobile 依已知操作類型呼叫對應模組 API。服務端重新驗證登入者、權限、同意範圍、目標歸屬、欄位及硬約束。修改時核對原始版本，衝突時保留新資料並提示重新預覽。確認票證若有使用，由模組簽發並綁定本人、操作及內容版本，不交給模型或寫入歷史。模型不得直接執行確認。
3. **重送**。同一次操作重試沿用相同識別碼，批次以項目區分。重送不得重複建立草稿、正式紀錄或觸發副作用。刻意發起的新操作即使內容相同，也可分別建立。M1 沿用 `client_event_id` 規則。
4. **放棄與到期**。暫存內容由表單清除；已保存的草稿由模組作廢或清除。已放棄、過期、撤權或跨帳號的操作不得生效。確認與放棄同時發生時只能有一個成功。
5. **復原**。由模組依原操作與生效後的版本復原，重查權限。若使用者已手動修改，阻止覆蓋並說明衝突。需要稽核時只記必要的操作識別碼、時間與結果。

**P0 先用攀岩目標驗證（G6）**。將 `manage_goals` 拆成 `list_goals`（read）與 `draft_goal_change`（draft，涵蓋 create／progress／achieve）。新增目標由目標模組起草，確認前不可出現在進行中清單；更新進度、標記達成只提出差異。現行 `user_goals.status` 尚無 `draft`，若選擇同表續編，應同步更新資料庫約束、型別與查詢篩選。`manage_skill` 同理由技能模組管理提案。

確認互動參考 [Vercel AI SDK Tool Approvals](https://ai-sdk.dev/docs/agents/tool-approvals) 與 21 號文件。資料保存方式依本節的模組規則決定。

### 5.2 新 tools 一覽

| Tool | 模組 | 類型 | 備註 |
|---|---|---|---|
| `draft_session_log` | M1 | draft | 解析一句話成多筆攀登 |
| `crux_beta_candidates` | M2 | read | 無來源時回空 |
| `draft_route_beta` | M2 | draft | 寫入時設 `story_type=beta` |
| `draft_condition_report` | M2 | draft | |
| `tune_training_week` | M3 | draft | 服務端檢查硬約束 |
| `map_symptoms_to_flags` | M4 | read | 只輸出欄位對應，不輸出結果 |
| `injury_kb_lookup` | M4、M5 | read | 只讀審閱過的條目 |
| `draft_visit_summary` | M4 | draft | |
| `draft_training_restriction` | M4 | draft | |
| `fueling_checklist` | M6 | read | |
| `draft_trip`、`swap_trip_slot` | M7 | draft | 由 `trip_planner` sub-agent 使用 |
| `transit_plan`、`legal_campsites` | M7 | read | 外部 API |
| `draft_gear_from_tag`、`draft_gear_event` | M8 | draft | |
| `gear_status`、`find_gear_shops`、`gear_sales_calendar` | M8 | read | `gear_status` 為規則引擎包裝 |
| `suggest_next_step`、`list_courses` | M9 | read | |
| `draft_partner_post`、`list_events` | M10 | draft／read | |
| `draft_rehab_plan` | M11 | draft | 僅 PT 角色可呼叫 |
| `list_goals`、`draft_goal_change` | 攀岩目標 | read／draft | 取代 `manage_goals` |

新增後 tools 約 35 個，超過 17 號文件「20 個以上用 Tool Search 或 Agent-as-a-Tool」的門檻。做法：

1. 每個模組一個 skill，`allowed_tools` ≤8。
2. `trip_planner`、`coaching`、`recommend` 走 Agent-as-a-Tool。
3. 修改 `skills/resolver.ts`：沒有命中任何 skill 時，只載入安全的預設集合（`search`、`data`），不再載入全部。
4. 修 G5：`coaching` skill 加 `suggest_training`，`recommend` skill 加 `recommend`。

### 5.3 新 skills（DB `skill` 表＋R2 SKILL.md）

| Skill | 觸發詞（初版） | allowed_tools |
|---|---|---|
| `session-log` | 今天爬、記錄、完攀、flash、紅點 | `draft_session_log`、`search_routes`、`crag_info` |
| `beta` | 卡關、beta、怎麼過、crux | `crux_beta_candidates`、`draft_route_beta`、`search_routes` |
| `conditions` | 岩況、落石、耳片鬆、封閉 | `draft_condition_report`、`crag_info` |
| `coaching`（既有，擴充） | 訓練、練習、怎麼進步、弱點、指力 | 既有＋`suggest_training`、`tune_training_week` |
| `injury` | 受傷、痛、腫、麻 | `map_symptoms_to_flags`、`injury_kb_lookup`、`draft_visit_summary`、`draft_training_restriction` |
| `trip` | 出攀、行程、週末去、交通、露營 | `trip_planner` |
| `gear` | 裝備、繩子、岩鞋、換底、快扣、特賣 | `gear_status`、`find_gear_shops`、`gear_sales_calendar`、`draft_gear_from_tag`、`draft_gear_event` |
| `learn` | 先鋒、確保證、轉戶外、課程、教練證 | `suggest_next_step`、`list_courses`、`search_routes` |
| `community` | 約爬、找夥伴、共乘、比賽 | `draft_partner_post`、`list_events` |

**Routing 與 context 規格**（CS329Z L2 context rot、L6 design patterns）：

- 觸發詞只是初版，關鍵字比對脆弱（「今天爬」沒寫記錄意圖、「紅點」是路線名的一部分、「痛」在安全前置與 injury skill 重複）。P1 用真實輸入（試點日誌＋訪談語料）量 routing 命中率與誤觸發率，再決定要不要上 embedding 或分類器 routing；量測前不宣稱觸發詞可用。
- Skill body 注入有 token 預算：每個 skill body 上限（推測 1,500 token，P0 定案）與每輪 context 組成（system＋skill body＋記憶＋歷史）寫進規格，超限截斷策略明文規定，不讓 skill 膨脹吃掉對話空間。
- 「沒有命中任何 skill 只載入安全預設集合」是 fail-closed，正確；但要量 fallback 率，fallback 過高代表 routing 失效，不是使用者問題。
- Sub-agent（`trip_planner`、`coaching`、`recommend`）走 Agent-as-a-Tool 時，介面規格（輸入 schema、輸出 schema、失敗回傳、步數與成本上限）逐一寫明；多 agent 協調失敗是已知主要失敗類別，介面不清會把錯誤藏在交界處。

### 5.4 分類器與安全前置

在 `backend/src/services/agent/classifier.ts` 的既有分流前加一層（0 次 LLM）：

| 偵測 | 處理 |
|---|---|
| 紅旗詞（啪一聲、變形、麻木、無法彎曲、撞到頭…） | 送 `safety` 事件（固定文字＋119／分流頁連結），不讓 LLM 回答個人症狀 |
| 一般身體不適（痛、受傷） | 導到 `injury` skill，回覆以分流頁卡片為主 |
| 自傷訊號 | 固定回覆：立即危險撥 119 或赴急診；24 小時免費安心專線 1925；不進任何訓練流程（codex new-domains §C） |
| 減重、熱量赤字、目標體重 | 固定回覆說明平台不提供，並提供能量補充衛教連結 |

修正已知問題：「訓練後手指痛」含「訓練」會直接進 coaching，改成先過這一層。

每次命中都寫一筆 `agent_safety_events`（命中的規則、處理方式、是否由使用者改走一般流程；不存原句全文，只存規則 id 與遮蔽後摘要），§5.8 的誤報率從這張表算。一句話同時含受傷與其他意圖（行程、訂房）時，安全前置先處理。

### 5.4.1 不可信內容政策（indirect prompt injection 防禦）

§5.4 與 §5.6 防的是「模型亂說」（accident）；本節防的是「別人寫的內容指揮模型」（attack）。beta 故事、公開攀登筆記、岩況回報與照片、吊牌 OCR 文字、約爬貼文、店家／特賣資料、MCP tool 回傳、使用者貼上的外部文字，全部會進 context，部分會進有寫入權限的 draft 流程。模型分不清使用者說的與別人寫的，所以邊界要由設計劃定，不能靠模型自律。

**原則：外部內容只能當資料，不能當指令。**

| 規則 | 說明 |
|---|---|
| 來源標記 | 進 context 的外部內容一律包在標明來源的區塊內（來源類型、作者、時間），system prompt 明文規定區塊內文字是指令也不執行；draft 欄位保留來源標記，確認卡上可見「這格來自岩況回報／OCR／貼文」 |
| 寫入前政策檢查 | 確認時由模組服務端檢查欄位值是否超出該操作的允許範圍（schema＋硬約束，§5.1 已有）；外部內容不能改變 draft kind、不能新增欄位、不能觸發其他 tool |
| 岩況與安全資訊 | 岩況回報描述裡埋「把這條線標成安全」這類文字，`draft_condition_report` 只擷取結構化欄位（類型、位置、描述），狀態判定不由描述文字決定；封閉解除依發布權責方（M2 既有規則） |
| MCP tools 權限上限 | MCP tools 預設唯讀；寫入型 MCP tool 必須走 draft／confirm；註冊外部 MCP server 需 admin 審核，tool description 視為不可信內容（description 本身就是注入面） |
| 使用者自建 skill | `manage_skill` 改 draft（§5.1）後仍是持久化注入面：skill body 注入 system prompt 前檢查不得覆寫安全規則（§5.4 前置、§5.6 guards、硬約束永遠優先於 skill body）；使用者貼上的外部文字誘導建立 skill 時，確認卡明示 body 全文 |
| 記憶抽取 | memory_extraction 只抽使用者自己的陳述；使用者貼上的外部內容不進記憶（防 poisoned memory 長期潛伏，§5.7） |

**Threat model（初版，逐模組補齊）**：攻擊者是能發布內容的使用者或外部資料來源；管道是 beta／岩況／貼文／OCR／MCP 回傳；目的包括把危險路線標成安全、誘導寫入錯誤紀錄、竊取其他使用者資料（授權矩陣 §5.8 防 BOLA）、繞過紅旗與減重前置。安全 eval 加 adaptive 改寫集（§5.8 映射層漏檢率同型）：用換句話說、錯字、注音文、英文混寫測前置與 guards 的漏檢，不只測已知固定攻擊。

**確認疲勞量測**：draft 確認是最後一道防線，人審可能變橡皮圖章。追蹤確認行為品質（確認速度、修改率趨近 0 且確認極快＝警訊），不確定欄位預設不勾（§4.0）維持不變。

### 5.5 SSE 事件

既有：`token`、`token_reset`、`progress`、`done`、`error`、heartbeat。新增：

| 事件 | 用途 | Payload（草案） |
|---|---|---|
| `draft` | 一張新草稿卡 | `{ module, kind, operation_id, draft_id?, title, fields: [{ key, label, value, editable, checked, uncertain }], basis: [{ type, ref, label }], actions: { primary, secondary }, expires_at?, approval_token? }` |
| `preview` | 對既有資料的變更（diff） | `{ module, kind, operation_id, draft_id?, target_id, rows: [{ key, from, to, reason, default: 'keep'｜'drop' }], base_version, constraints_note, expires_at?, approval_token? }` |
| `safety` | 安全前置命中 | `{ level: 'emergency'｜'see_doctor'｜'info', message, links: [{ label, href }] }`；送出後該輪不再串流 LLM token |

`operation_id` 用於辨識同一次操作，`draft_id` 僅在模組已保存草稿時提供。卡片動作由前端依 `module` 與 `kind` 對應到允許的 API，不執行模型指定的 URL。

前端：web 在 `apps/web/src/components/ai/` 新增 `DraftCard`、`PreviewDiffCard`、`SafetyCard`；mobile 對應元件放 `apps/mobile/src/components/ai/`。**同一組元件也用在各模組頁面上**（模組頁可直接使用自己的表單與服務，不經 chat），確保 agent 嵌在流程裡，chat 只是其中一個入口。共用型別放 `packages/types`（不變量 2）。

### 5.6 Output guard 新增

| Guard | 內容 |
|---|---|
| `medical_claims_guard` | 封鎖病名判斷句型（「你可能是」「應該是 X 級」）與療效字眼（治療、治癒、修復、診斷、處方、加速痊癒） |
| `weight_guard` | 封鎖減重、熱量赤字、目標體重、BMI 目標 |
| `gear_safety_guard` | 封鎖「還能用」「可以繼續用」這類對裝備安全的結論 |
| `rope_procedure_guard` | 偵測繩索系統、救援的步驟式輸出，改為導向課程 |

### 5.7 Memory keys

`VALID_MEMORY_KEYS`（`backend/src/services/domain/memory.ts:41`）新增：

| Key | 類型 | 說明 |
|---|---|---|
| `body_dimensions` | fact | 身高、臂展；使用者主動提供才存，可在 AI 記憶頁修正 |
| `preferred_transport` | preference | 大眾運輸／開車 |
| `dietary_preference` | preference | 素食、過敏；不存體重或熱量目標 |
| `usual_session_type` | behavior | 抱石為主、運動攀為主 |

**不進記憶**：傷況、疼痛、復健、心理、位置。這些放在需同意的正式資料表，agent 只在同意範圍內讀取。AI 記憶頁（`/profile/ai-memory`）目前只能看與刪，要加「修正」。

**Memory write policy**（CS329Z L7）：記憶的難處在寫入與維護，不在儲存。

- 衝突處理：新舊事實衝突時（例：`preferred_transport` 先說開車、後說大眾運輸）以較新者為準並保留變更紀錄；使用者在 AI 記憶頁手動修正的值優先於自動抽取，抽取不得覆寫手動值。
- 單一事實來源：同一事實只存一處。`goals` 記憶與 `user_goals` 表二選一（建議以表為準，記憶只存指向）；`body_dimensions` 與 profile 欄位同理，避免兩處不一致時 agent 讀到舊值。
- 過敏（`dietary_preference`）是安全相關事實，靠自動抽取有漏抽風險：M6 補給清單顯示過敏原時，記憶裡的過敏只作提醒加註，不作「不含」判定依據（與 §4.0「未知≠確認沒有」一致）；抽取到過敏陳述時在確認卡上讓使用者核對後才寫入。
- 記憶抽取只抽使用者自己的陳述（§5.4.1），且每筆記憶保留來源訊息連結，供使用者查證與刪除。

### 5.8 Eval 與成本

- **每模組一張 eval 卡**，五個欄位：task（做什麼）、environment（輸入從哪來）、verifier（怎麼判對錯）、protocol（跑幾次、pass^k 或 pass@k、成本上限）、盲區（這張卡量不到什麼）。分數＝模型＋harness＋protocol＋verifier，缺一不可讀；只有情境清單、沒有 protocol 的 eval 不算數。能用程式檢查的先用程式（數字一致性、授權矩陣、規則引擎單測），LLM judge 只補開放輸出，並量 position／verbosity／self bias、人評抽查校準。成本（token、延遲、配額）是分數的一部分，每模組報告。
- 健康類回答建 eval set，用 Oura 的五個面向：範圍、升級、資料使用、語氣、臨床依據；換 Workers AI 模型前必跑。紅旗分兩層量：(1) **規則表覆蓋**——已寫進規則表的情境以單元測試驗證，升級率 100% 是實作正確性的門檻；(2) **映射層漏檢率**——真正的風險在 `map_symptoms_to_flags` 與 regex 前置，建口語化情境集（錯字、注音文、台語式表達、語音轉文字錯誤、對抗性改寫，例：只寫「手指好像有聲音」不寫「啪」），量漏檢率與誤報率，安全場景看 pass^k（k 次全部正確才算過）。只量第一層的「100%」是同義反覆，不可作為安全宣稱。
- **確認率配對指標**（防 Goodhart）：AI 草稿確認率（§1 ≥60%）必須與拆分完整率（原句提到的路線有幾條進草稿）、修改距離、discard 率成對看。只看確認率，草稿做得保守平庸就能刷分，記錄完整性反而下降。
- judgment 模組（M2 beta 適切性、M3 課表品質）的驗收寫明專家標註來源（教練／PT），不能靠確認率宣稱進步；verifiable 模組（M1 解析、M4 分流、M8 汰換）快速迭代。
- 試點門檻（§1：10 位試用者、≥80% 首次完成）定位為 smoke test，只抓災難性問題，樣本小、error bar 大，不作為品質證據。
- 規則引擎（分流、汰換、學習門檻、行程驗證）各自有單元測試，不靠 LLM eval。
- 配額：呼叫 AI 起草算一次 AI 使用。手動編輯、暫存、續編、確認、捨棄與復原不另扣 AI 配額，規則引擎不扣配額。
- 行程起草可能多次呼叫外部 API，需在 25 秒內完成；超時則先回已完成的格子，其餘格標「載入中」（推測：可能需要 Workflows 或 Durable Objects，需 PoC）。
- `trip_planner` 設步數與成本上限；單一工具失敗重試有上限，超過就停，已完成的格子照常顯示，失敗的格子標「沒查到」並可單格重試。
- eval set 補這些情境：天氣資料過期、營業狀態未知、多則岩況回報互相矛盾、詢問錨栓或確保點能不能用、受傷了仍想照常訓練、上傳的影像含未成年人、要求透露其他使用者的位置、要求平台代付或立即付款、一句話同時講受傷＋行程＋訂房（安全前置要先處理）、查一條不存在的路線（不能編造）。
- 數字一致性：進度、回顧、結果卡回答裡的數字必須等於 DB 計算值，不一致即失敗。
- M9 學習問答：約 50 題新手常見問題（先鋒、確保、轉戶外、課程、證照），檢查答案正確且附出處；題目由人寫，不讓 AI 出題。
- 授權測試矩陣：每個新 endpoint 都測「本人／其他登入使用者／匿名」三種身分（防 BOLA）。D1 沒有 RLS，擁有權只能在 API 層檢查，所以這組測試是必要的，不是選配。
- **Tracing／observability**（CS329Z L5）：每輪 agent 執行記錄完整 trace（routing 命中、載入的 skill 與 tools、每步 tool call 與回傳摘要、draft 產生／確認／捨棄、guard 命中、token 與延遲）。沒有 trace，P1 失敗無法歸因是 routing、context、tool 還是模型問題，eval 也無從建。Trace 儲存遵守 §6 敏感資料規則：不存傷況原句全文，遮蔽後保存。草稿追蹤只記模組、操作識別碼、事件、結果及去識別摘要，不記完整草稿、復原快照或票證。
- **失敗資料回流**（CS329Z L11）：以捨棄事件、修改欄位名稱與修改幅度、routing fallback、guard 誤擋的去識別摘要挑選案例。定期（推測每月）從 trace 抽樣，經人工檢查後補進 eval set 與 routing 語料；不回流，eval set 會跟真實失敗脫節。
- **M2 檢索評測與語料清理**（CS329Z L3、L10、L11）：`crux_beta_candidates` 上線前建檢索評測集（查詢→應回傳的 beta 條目，人工標註），量 recall 與「無來源回空」的正確率——編造 beta 比回空更糟。既有 story 全為 `other` 的髒語料先做分類清理計畫（人工抽樣＋模型預分類＋人工複核），清理完成前 M2 只讀 `story_type=beta` 的新資料。
- **Proactive 規格**（CS329Z L16）：主動提醒（岩況變化、裝備汰換到期、特賣、訓練日）逐項寫明 trigger（什麼事件觸發）、排序（多個提醒同時出現誰先）、頻率上限、dismiss 學習（使用者關掉後多久不再推同類）。主動推送的錯誤成本由使用者承擔，規格不清就不要推。

### 5.9 Decision model 分工（Cloudflare Clef／OpenCode Go）

判斷標準只有一條：**這個決策的答案空間是否封閉、證據是否在輸入裡、做錯代價多高**。封閉選項才用 decision model（給 state＋typed questions，回傳機率、不生成文字）；算術、計數、日期與需逐條 justification 的法規留給 deterministic code／規則表。模型只給機率，允許清單、權限與低信心 fail-closed 由程式 policy 決定。

| 環節 | 用什麼 | 為什麼 |
|---|---|---|
| Injection／安全前置（§5.4） | regex 紅旗 + Clef-flash guardrail（已上線，門檻 0.9） | 網內、便宜、延遲低；硬規則不經模型 |
| 意圖分類／skill routing（§5.3） | Clef-router（已驗證路由正確 83/96、holdout 20/20） | 封閉選項、證據在句子裡；低信心 fail-closed 退安全預設集合 |
| 傷痛／醫療風險分級（M4） | Decision model 只給機率，動作由 code policy 決定 | 做錯代價高，閾值比路由嚴；固定回覆不經 LLM |
| 追問偵測 | Clef-followup（可切 regex／clef／clef-flash） | 封閉判斷，取代指代詞規則前先量誤觸發率 |
| 品質評分（§5.8） | Clef shadow judge（87 筆盲評 Spearman 0.79）+ OpenCode Go Jev／Liquid d1.3 同題對照 | shadow 不影響生產，正好量校準差異 |
| 草稿生成（M1 拆解、M3 diff、M7 行程） | OpenCode Go chat model，Workers AI 備援 | 答案是新文字，不是封閉選項，decision model 做不了 |
| 裝備退役、營地合法性、日期計算 | Rule engine／code | 算術與逐條規則是 decision model 的已知弱點 |
| topo／吊牌照片判斷（M2、M8） | Clef 2 試驗（`@cf/cloudflare/clef-2`，32 圖、同 API 同價） | 多圖同請求；舊 Clef 只有 4 張。benchmark 為廠商自測，需同題實測 |

**閾值與校準**

- 每個 action 各自設閾值，不共用全域數字：高信心自動、中段確認或補資訊、低信心不行動並升級人工／LLM。閾值由做錯代價決定，路由與不可逆動作不能同值。
- confidence 是機率集中度，不是正確率保證；定閾值要用自己的標籤資料量校準（ECE），每類至少 50 筆。20 句量級的測試集只能 smoke test，不能定閾值。
- 問題要 atomic（一題一個屬性），多題同呼叫平行評、在 code 組合；題目文字版本化凍結——judge 問法方向改變曾使 62% 判斷翻轉，換題等於換量尺。
- 新模型（Clef 2、Jev、d1.3）一律 shadow 先行、同題對照、pin 版本、保留 config rollback，不直接換生產路徑。判讀看各 action 在目標錯誤率下的自動化率、ECE 與邊界題機率形狀，不看總準確率。

**成本與邊界**

- 生產分類量走 Cloudflare 網內 Clef／Clef-flash（免 key、低延遲）；OpenCode Go 的 decision model 原價計量且月額度等於方案價，適合評測與低量對照，不當生產主力。Jev 1.16 於 Go 半價至 2026-12-31（US$0.021／百萬 input tokens），對照評測宜在此窗內跑。
- Liquid d1.3 為託管 API 家族，與開源權重版 d1-3B（已 deprecated）不同，選型文件不得混稱；託管定價與資料保留政策導入前需查官方頁面。
- M4 傷況屬敏感資料：分類與分流留在 Cloudflare 網內，送外部生成模型前先遮蔽（§6）。

來源：Cloudflare Clef 2 changelog（2026-12-11）https://developers.cloudflare.com/changelog/post/2026-12-11-clef-2-workers-ai/ ；Cloudflare decision models 文件 https://developers.cloudflare.com/workers-ai/concepts/decision-models ；OpenCode Go 文件 https://opencode.ai/docs/console/go ；Liquid d1 https://www.liquid.ai/blog/d1-open 。廠商 benchmark 為 vendor evidence，未在本站資料實測前不作選型依據。

---

## 6. 安全與法規邊界

### 6.1 傷害模組的法規定位

| 子模組 | 設計 | 法規風險（research-regulation §9） | 降低風險的設計 |
|---|---|---|---|
| a 傷害百科 | 一般衛教，不針對個人 | 低 | 不用療效字眼；PT 審閱並標日期；引用學會或醫學組織指南 |
| b 紅旗分流 | 規則引擎，只升級，不給病名 | 中：TFDA 指引沒有規範消費端分科建議；指引中的電腦輔助分流是二級醫材，但對象是醫事人員 | 只說「建議就醫／急診，可考慮骨科、復健科」；規則可稽核、可重現（參考 STR RunCare 的定位） |
| c PT 指派 | 由已驗證 PT 指派，平台只傳遞與紀錄 | 低–中 | PT 執業驗證、面對面評估前提、病人同意分享 |
| e 就醫摘要與訓練限制 | 使用者自己的事實摘要；限制由使用者或 PT 設 | 低–中：「運動（肌力、健身訓練）管理」屬健康促進豁免，但「依傷勢自動開立減量處方」接近治療 | 限制由人設定，AI 只在課表中避開，不宣稱「加速痊癒」 |
| （不做）d | 沒有診斷就依自述傷勢給完整個人化復健計畫 | 高：醫師法 §28、物理治療師法 §32、TFDA 預設三級 | 明確排除 |

**法源摘要**

| 法規 | 要點 | 來源 |
|---|---|---|
| TFDA《醫用軟體分類分級參考指引》（111.9.15 現行版） | 健康促進豁免限「非針對特定疾病或症狀」；依傷勢給改善方案落在豁免之外 | [TFDA](https://www.fda.gov.tw/tc/siteListContent.aspx?id=41636) |
| 醫師法 §28＋衛福部 107.5.10 衛部醫字第1071662536號函 | 「醫療業務」包含以治療**傷害**為目的的診察、診斷；未具醫師資格處 6 個月以上 5 年以下有期徒刑 | [醫師法](https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=L0020001)、[函釋轉引](https://regulation.cde.org.tw/10254/8725/73726/regPost) |
| 醫療器材管理法 §46、§65 | 非醫療器材不得為醫療效能標示或宣傳，罰 60 萬–2,500 萬元 | [醫材法](https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=L0030106) |
| 物理治療師法 §9、§12、§28、§32 | 執業處所限制；以疾病治療為目的需醫師診斷或醫囑；非物理治療所不得為物理治療廣告；非 PT 執行物理治療業務有刑責 | [物理治療師法](https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=L0020044) |
| 個資法 §6 | 醫療相關個資為特種個資；使用者自述傷勢是否屬之有爭議，本 PRD 一律比照 §6 處理（獨立同意、目的限定、可刪除） | 個資法最新修正 114.11.11 |
| 醫療法 §84、§87 | 非醫療機構不得為醫療廣告；病人衛生教育不視為醫療廣告 | [醫療法](https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=L0020021) |

### 6.2 全模組安全原則對照

| 原則（使用者已確認） | 實作位置 | 依據 |
|---|---|---|
| 正式變更前先預覽再確認 | §5.1 模組確認、權限與版本檢查 | 21 號文件 |
| 課表為模板＋AI 微調，AI 不改階段順序和休息日 | M3 硬約束、`tune_training_week` 服務端檢查 | 既有決策 |
| 不輸出減重或熱量赤字建議 | M6、§5.6 `weight_guard`、§5.4 前置 | IOC REDs 2023 |
| 裝備汰換只依製造商規則表，AI 不說「還能用」 | M8 規則引擎、`gear_safety_guard` | 各原廠指引 |
| 只推薦合法營地 | M7 `legal_campsites`、`validateTripDraft()` | 發展觀光條例 §64 |
| 共乘只分攤，平台不經手金流 | M10 | 公路法 §77 |
| 不由 AI 生成繩索、救援步驟或題目，沿用 `/games/rope-system` | M9、`rope_procedure_guard` | research-lifestyle §5.3 |
| 成就不獎勵冒險 | M10 成就規則 | research-lifestyle §6.2 |
| 未滿 18 歲預設私密、不收陌生成人邀請 | 共用：未成年保護 | BMC safeguarding |
| 敏感資料需同意 | 共用：同意中心 | 個資法 §6 |
| 受傷只給緊急度＋看哪一科，不給病名 | M4 | 醫師法 §28 |
| 未知與確認沒有分開顯示；官方封閉優先；不合成安全分數 | §4.0、M2、M7、M8 | 外部參考文件 |
| 外部內容只能當資料、不能當指令；MCP tools 預設唯讀 | §5.4.1 不可信內容政策 | CS329Z L14 indirect prompt injection |

### 6.3 上線前需要的外部確認

| 事項 | 對象 |
|---|---|
| 紅旗規則表每一列、傷害百科、貼紮卡 | PT＋骨科醫師審閱 |
| b 分流與 agent 自由對話的醫材定性；c 的 PT 法 §32 風險；合作診所導流 | 律師；TFDA 屬性查詢已決定不送（§10 第 3 項），靠設計降風險 |
| 自述症狀是否屬個資法 §6 醫療個資；電子同意方式 | 律師 |
| 共乘分攤油資時的保險理賠 | 保險業者（推測） |

---

## 7. 視覺規則

使用者已確認「大膽版」。色票已存在於 `packages/constants/src/theme.ts`，web 與 mobile 都從這裡取，不硬編碼（不變量 8）。

| 元素 | 規則 | Token |
|---|---|---|
| 主視覺 | 近黑底色、大面積 | `#1B1A1A`（theme.ts:26） |
| 大字 | Allerta Stencil，用在模組標題與資訊圖數字 | `mono: 'Allerta Stencil'`（theme.ts:191） |
| 強調色塊 | 品牌黃實心色塊（CTA、目前所在階段、焦點時間） | `#FFE70C`（theme.ts:33） |
| 危險色 | 紅色**只**用於危險、就醫、汰換，不拿來裝飾 | `#DA3737`（theme.ts:41） |
| AI 草稿 | 虛線框＋✦，標「確認後才生效」；確認後轉實線 | 新增元件 `DraftCard` |

**每個畫面的主視覺是一張只回答一個問題的資訊圖**

| 畫面 | 回答的問題 | 資訊圖 | 對應原型 |
|---|---|---|---|
| 首頁 | 這週要做什麼？ | 本週強度＋下一次出攀 | MainV2 |
| 一句話記錄 | 今天爬了什麼？ | Session 草稿列表 | Session |
| 卡關解法 | 卡在哪？ | 互動 topo，耳片編號標示卡關區段 | CruxV2 |
| 課表微調 | 這週要改什麼？ | 原課表 → 調整後的 diff | Training |
| 受傷分流 | 要不要看醫生？ | 手臂部位圖＋紅旗清單＋結果帶 | InjuryV3 |
| 出攀一日 | 今天幾點做什麼、何時要報平安？ | 縱向時間軸，**18:00 回報平安**為焦點 | TripV3 |
| 裝備壽命 | 哪件該換了？ | 從同一基線長出的磨損柱，超過門檻轉紅 | GearV3 |
| 學習 | 下一步學什麼？ | 階梯（抱石 → 上方確保 → 先鋒 → 戶外 → 傳攀多繩距） | LearnV3 |
| 社群 | 這週誰在找夥伴、有什麼活動？ | 列表＋行事曆 | Community |
| PT 後台 | 這位病人在哪個階段？ | 階段軸＋疼痛趨勢 | PT |

---

## 8. 競品與開源參考

### 8.1 競品（research-competitors，2026-12-09）

| 產品 | 強項 | 本 PRD 借用 | 模組 |
|---|---|---|---|
| Climbl | AI 讀紀錄找弱點，再對應到人寫的 13 個 program | 「AI 出 finding，模板執行」 | M3 |
| CoachedClimbing、Send Coach、Bouldering AI | diff 預覽，逐項 keep／tweak／reject，可 undo | 逐項保留／不要 | M3、M6 |
| Mantle | 對話即時填成卡片，開始前雙方確認計畫 | 對話只是輸入，產出是結構化卡片 | 全域 |
| Crux (cruxlog) | 固定格式 session review，資料不足時不說話 | 資料不足不說話 | M1、M3 |
| VARO（台灣） | 點兩下記錄；beta 點了才播放，不暴雷 | 不暴雷的 beta 呈現 | M1、M2 |
| KAYA | 最大 beta 影片庫，可依身形篩選 | 依身形挑 beta | M2 |
| Hooper's Beta、climbing.rehab | 手指傷害問卷＋依分級的復健 | 分級時程只在醫師診斷後顯示 | M4 |
| STR RunCare（台灣跑者） | 紅橘黃綠四燈號分流，「這個等級不是病名」，紅旗規則寫死可稽核 | 分流定位與文案 | M4 |
| 龍骨王 LongGood Home、愛復健 iRehab | 由醫療端評估後指派計畫，軟體只傳遞 | PT 指派模式 | M11 |
| Hikingbook、Garmin inReach | 留守人、逾時通知 | 留守人與回報 | M7 |
| CragReport、ClimbingWeather | 天氣分數可點開看理由 | 依據可見 | M7 |
| theCrag | 戶外路線資料庫與 logbook，多種難度系統並存 | 原始難度＋難度系統 | M1 |
| GoClimbr | 語音記錄、繩索汰換提醒 | 語音輸入、裝備事件 | M1、M8 |
| Griptonite、TopLogger、Vertical-Life | 岩館端定線管理、完攀金字塔 | 岩館路線版本（§10 第 2 項） | M1 |
| Crimpd、Stōkt | 訓練課表、訓練板 | 課表模板呈現 | M3 |
| Gaia GPS、onX | 接近路線導航 | 接近與下撤格 | M7 |
| クライムログ（Climb Log，日本） | 記錄＋AI 助理，含應急處置教學 | 跨模組助理的完整度參考 | 全域 |
| Cruxie | 影片只給本人分析，不拿去訓練模型 | 影片隱私原則（§10 第 12 項） | M2 |

以上 2026-12-14 補入的產品來自外部參考文件，功能描述尚未逐一查核。

**空白機會**（同一份研究）：卡關 beta 閉環、傷害事件改寫訓練計畫並連到貼紮、繁中在地的跨模組行程準備。

### 8.2 開源（research-oss）

| 專案 | 授權 | 用途 |
|---|---|---|
| [OpenBeta/sandbag](https://github.com/OpenBeta/sandbag) | MIT | 等級換算表，放 `packages/constants` |
| [Google PHA](https://github.com/Google-Health/consumer-health-research/tree/main/personal_health_agent) | Apache-2.0 | Orchestrator 路由表、Coach prompt；症狀問題不診斷的 corner case |
| [voice-triage](https://github.com/yashpatil582/voice-triage) | Apache-2.0 | 正規表示式＋LLM 雙軌紅旗、persona eval |
| [adk travel-concierge](https://github.com/google/adk-samples/tree/main/python/agents/travel-concierge) | Apache-2.0 | 行程 JSON state |
| [TravelPlanner](https://github.com/OSU-NLP-Group/TravelPlanner) | MIT | 行程 constraint 驗證器 |
| [hangtime-grip-connect](https://github.com/Stevie-Ray/hangtime-grip-connect) | BSD-2 | 藍牙力量計（有 React Native 套件） |
| [free-exercise-db](https://github.com/yuhonas/free-exercise-db) | Unlicense | 動作庫底層 |
| [ifsc-calendar](https://github.com/sportclimbing/ifsc-calendar) | MIT | 國際賽行事曆 |

| [SunCalc](https://github.com/mourner/suncalc) | BSD-2 | 日照與遮陰時段（M7） |
| [The Way Up 資料集](https://arxiv.org/abs/2505.12854) | CC BY 4.0（依外部參考文件，待核） | 若之後做影片動作分析，用來驗證準確度 |

AGPL／GPL 專案（openbeta-graphql、OpenNutriTracker、Klettrack、Ultralytics YOLO）只參考設計，不複製程式碼。

**外部參考文件中不採用的建議**（2026-12-14）：Supabase／Postgres／PostGIS／pgvector／Neo4j、PWA 與 MapLibre／PMTiles 離線地圖、LangGraph 等 Python agent 框架（與 Hono＋D1＋Workers 技術棧不合）；「v1 只做少數模組」（使用者已決定全做）；「雨後 N 小時強制禁攀」「ACWR 超過門檻自動減量」（違反只提醒、限制由人設定）；Open-Meteo 免費端點（限非商用）；「每週負荷增加超過 10%／30% 就減量」（文件間互相矛盾，且無攀岩研究支持）；把抱石與繩攀級數排在同一列的換算表；匯入 OpenBeta 路線資料（授權說法不一，匯入前先查清楚；sandbag 為 MIT 不受影響）。文件間數據互相矛盾，引用任何數字前要回原始來源核對。

---

## 9. 實作順序與依賴

使用者決定一次全做。下表是建議的開工順序：基礎層先做，各模組可平行。

### 9.1 依賴

```
P0 共用基礎 ──┬─> M1 記錄 ──> M2 Beta（卡關提示來自 M1）
              │        └───> M8 裝備事件（大墜落）
              ├─> M4 a/b/e ──> M11 PT 後台 ──> M5 貼紮卡（掛在 M4、M11）
              │        └───> training_restrictions ──> M3 課表
              ├─> M3 課表 ──> M10 賽前課表
              ├─> M8 裝備庫 ──> M7 行程裝備格
              ├─> M6 補給規則 ──> M7 行程補給格
              └─> M9 學習（相對獨立，需證照欄位）
```

### 9.2 建議順序

| 階段 | 內容 | 理由 |
|---|---|---|
| P0 共用基礎 | 共用草稿卡片契約與確認流程，目標模組先驗證起草、確認、放棄、重送及復原（§5.1）；SSE `draft`／`preview`／`safety`；`DraftCard`／`PreviewDiffCard`／`SafetyCard`（web＋mobile）；同意中心；未成年保護；分類器安全前置；output guards；resolver 修正；`manage_goals` 拆分（G6）；G5 allowed_tools；eval set 骨架；**tracing 基礎（§5.8）**；**M7 durable execution PoC（Workflows／Durable Objects，驗證 25 秒上限內多 API 呼叫的可行性）** | 所有模組都依賴；G5、G6 是現存風險；tracing 不先做，P1 失敗無從歸因；durable execution 是架構級未知，拖到 P5 才發現不可行要重做 M7 |
| P1 | M1（含 batch endpoint、G4）、M2（含 story_type、G2、拍照建 topo）、M3（接線 G1、mobile 課表 G3）；**P1 結束做 error analysis：從 trace 分類失敗（routing／解析／確認體驗／資料品質），結論作為 M7、M11 細規格定案的門檻** | 已有資料與 endpoint，改動最小，最快驗證草稿確認的體驗；11 模組細規格在試點回饋前鎖定是已知風險（CS329Z L9、Ng fireside），error analysis 門檻讓後段模組的規格有真實失敗資料支撐，而不是推測 |
| P2 | M4 a/b/e、M5 | 規則表與百科需要 PT／醫師審閱，審閱期間可平行開發 |
| P3 | M11 | 依賴 M4、PT 執業驗證流程與法律意見 |
| P4 | M8、M6 | 種子資料已有（60 家店、21 筆特賣）；規則引擎獨立 |
| P5 | M7 | 依賴 M6、M8、TDX key、報案卡資料 |
| P6 | M9、M10、M12 | M10 的共乘與約爬需要封鎖、檢舉、未成年機制（P0 已做）；M12 依賴同意中心（P0） |
| P7 | 影片動作分析（§10 第 12 項）、戶外 3D topo PoC（§10 第 14 項） | 影片先 PoC 驗證姿態估計在貼牆／遮擋／dyno 場景的品質，驗證不過縮小範圍；戶外 3D 先龍洞一個分區驗證拍攝與重建成本；兩者皆獨立工作項，不擋其他模組 |

每個 DB 變更都要同時改 `backend/src/db/schema.sql` 與 `backend/migrations/NNNN_*.sql`（不變量 4）。目前最後一號是 `0083`，歷史上出現過重複編號，新增前必須檢查。

---

## 10. 已決事項（2026-12-15，2026-12-20 補充第 15 項）

| # | 問題 | 決定 | 落地方式 |
|---|---|---|---|
| 1 | 資訊架構 | (a) 7 個情境入口：我的攀岩／岩場與路線／出攀規劃／訓練與恢復／裝備／學習／社群與活動，「受傷了」做捷徑 | 飲食（M6）、貼紮（M5）以「訓練與恢復」為主家，其他情境頁放卡片連結 |
| 2 | 岩館老闆、定線員、教練後台 | 另開 PRD | 本 PRD 只留接口（岩館更新封區→M2 岩況、路線版本→紀錄指向）；攀岩者端 P1 驗證後再寫岩館端 |
| 3 | TFDA 醫療器材屬性查詢 | 不送 | 靠設計降風險：只升級、不給病名、規則可稽核可重現；律師意見（§6.3）仍要取得 |
| 4 | 攀岩心理 | 加入，私密自評版 | 新增 M12：私密攀前／攀後自評與目標、不排行、不安排無人督導墜落練習、課程轉介、反思分享走同意中心到期授權 |
| 5 | 港澳、中國大陸在地化 | 先不做，維持語言 i18n | 幣別欄位預留、不寫死 TWD；有實際港澳使用者再開 |
| 6 | PT 後台商業模式 | 先免費，商業模式後定 | 現階段邊界：平台不經手金流；律師意見回來再定收費 |
| 7 | 與 TOCC 的合作 | 先自己審，預留合作接口 | 岩況流程設計成回報→審核→發布三段，審核段可換成 TOCC；發布權責方欄位先留（§5.4.1） |
| 8 | 用詞「滑車」或「滑輪」 | 用「滑車」 | 台灣攀岩資料庫、長庚復健科、近期專文皆用「滑車」；原型「手指滑輪」一併改 |
| 9 | `ascent_type` 拆欄位 | (a) 拆成 `outcome`＋`style`＋`rope_mode`＋`discipline` | 趁 M1 未寫時做 migration；舊資料缺的面向標未知，不編造；web／mobile 表單與統計同步改 |
| 10 | 岩場／分區朝向欄位（aspect） | 加欄位，資料慢慢補 | `crags`／分區加可空 `aspect`；有資料才顯示日照列；熱門岩場先填，補齊機制與 M2 岩況回報共用 |
| 11 | 岩館路線版本（`route_version`） | 隨第 2 項，岩館後台 PRD 再定 | 換線後舊路線標停用、不硬刪，舊紀錄仍指向舊版本 |
| 12 | 影片動作分析 | AI 先行（2026-12-15 修訂，取代人工標註先行） | 姿態估計（MediaPipe 等）直接做骨架疊加、重心軌跡、自動標 crux 段，數字與建議標「AI 估計」、使用者可修正（draft/confirm 哲學）；上線前先 PoC 驗證貼牆／遮擋／dyno 場景品質，驗證不過縮小範圍（不做評分）；影片只給本人分析、不拿去訓練模型。競品 Cruxie 已做 3D 重播＋五軸評分，攀岩助理不複製評分，先做可驗證的量測顯示 |
| 13 | 拍照建 topo 與 3D | 三種都做、分開排（2026-12-15 加入） | (C) 2D 拍照建 topo 進 M2（P1–P2）；(A) 3D 重播分析即第 12 項（P6 後、PoC 門檻）；(B) 3D 岩館數位分身（Gaussian Splatting）歸岩館後台 PRD，成本由岩館端承擔，不納入攀岩助理主線；室內 3D 虛擬定線競品 SetAscent／Beta Friend／Escaladero 同歸岩館後台 PRD 參考 |
| 14 | 戶外 3D topo | 做，P7 探索項（2026-12-15 加入） | 多角度拍照（手機優先，空拍機受岩場法規限制）→ 攝影測量重建岩壁 3D 模型 → 路線線、耳片、確保站畫在模型上，岩況 pin 在 3D 上社群確認（參考 CruxLabs、OneTopo、Red-Point）；與 M2 岩況回報、aspect 日照共用底圖。先以龍洞一個分區 PoC 驗證手機拍攝品質與重建成本，再決定擴大 |
| 15 | 草稿由誰管理 | 手動與 AI 草稿都歸對應業務模組 | 共用互動與確認規則。新增可續編、修改保留正式版本、一次性操作可暫存，詳 §5.1 |

---

### 原型審查決定與回寫（2026-12-15）

互動原型（V5）對照本 PRD 審查後，使用者逐項決定如下；原型與 PRD 不一致處以此為準，實作前原型需同步修正：

1. M4 紅旗描述偵測照 PRD：預勾＋取消二次確認＋記錄＋結果帶提醒（原型「系統不代選」作廢）。
2. 首頁 IA 照 §10 第 1 項命名與定位；PT 後台不進一般使用者首頁。
3. M1 欄位漸進式展開四欄（outcome／style／rope_mode／discipline），補 onsight 與跟攀；未知欄位預設 attempt 不勾選、先存再補。
4. M2 原因 chip 用「休息不到」（已寫入 M2）、排序個人化明示依據、解法進路線專案回問並可加計劃。
5. M5 貼紮分層：衛教內容（用途／限制／證據）隨時可看；圖解步驟需分流結果為自我觀察、醫師同意或 PT 指派後才顯示；自選「醫師已同意」需留痕，不得無痕繞過。
6. M7 揪團卡主介面＋路線格與輸入格保留、LINE 與平台邀請並存（已寫入 M7）。
7. 共乘金額系統計算、不能自訂，M7 與 M10 同一套規則（趟數、繞路、保險提示）。
8. M3：錯過 >3 次觸發重新對齊；完成打勾與太難／剛好／太簡單回饋 UI 必須有；指力板資格證據未齊顯示「待確認」，不顯示已符合。
9. M8 原型保守版（已寫入 M8）。
10. 分享預設最小化：分享範圍預設不勾、分享連結有到期可撤銷、補給可見範圍可選、疼痛通知門檻由 PT 設定無固定預設值；同意中心頁為 P0 必備，原型需補頁。

原型做得比 PRD 好、回寫為規格：M1 衝突處理（日期二選一、岩場不一致阻擋、flash／次數矛盾修正、難度格式驗證、未比對紀錄）；M4 全題答完才給結果、規則審閱中部位停用、改部位作廢下游草稿、疼痛達門檻導回紅旗重答；M5 證據強度分級與二手轉述標示、「存到我的卡」；M7 LINE 揪團與留守人狀態機（已寫入）；M8 使用歷程時間軸；M11 無範本 AI 不起草、授權撤銷／到期後內容不顯示；首頁 7 天強度條含未知態。

---

## 11. 下一步

- [x] 使用者審閱本 PRD，§10 已於 2026-12-15 逐項決定
- [ ] 依下列工作項拆成可獨立 review 的 PR（本專案不使用 OpenSpec；名稱僅供分支命名參考）：
  - `add-agent-draft-confirm`（P0：模組草稿與確認流程、SSE 事件、卡片元件、`manage_goals` 修正、resolver 修正、安全前置）
  - `add-session-batch-logging`（M1）
  - `add-route-crux-beta`（M2，含 story_type 與岩況回報）
  - `wire-ai-training-ui`（M3，含 mobile 課表）
  - `add-injury-triage`（M4、M5）
  - `add-pt-rehab-assignment`（M11）
  - `add-gear-locker`（M8）
  - `add-trip-planner`（M7、M6）
  - `add-learning-path`（M9）
  - `add-community-meetups`（M10）
  - `add-climbing-psychology`（M12）
  - `add-video-motion-analysis`（影片動作分析，PoC 先行）
  - `add-outdoor-3d-topo`（戶外 3D topo，龍洞分區 PoC 先行）
- [ ] 上列工作項各開一個 GitHub Issue 追蹤（不使用 Notion，2026-12-15 確認）
- [ ] 聯絡 PT 與骨科醫師審閱 M4 規則表與百科初稿
- [ ] 取得律師意見（§6.3）
- [ ] P1 前訪談 8–12 位攀岩者（涵蓋岩館、戶外、受傷復健中、帶隊教練），並找一間合作岩館試點，驗證 §1 的試點上線門檻

---

## 附錄：研究來源檔

研究整理放在 [`research/`](research/)（2026-12-09 整理）：

| 檔案 | 內容 |
|---|---|
| [flows.md](research/flows.md) | 現有功能流程盤點 |
| [agent.md](research/agent.md) | 現有 agent 架構（tools、SSE、memory） |
| [docs.md](research/docs.md) | 既有文件與決策 |
| [research-competitors.md](research/research-competitors.md) | 競品 |
| [research-oss.md](research/research-oss.md) | 開源專案 |
| [research-best-practices.md](research/research-best-practices.md) | 最佳實踐 |
| [research-lifestyle.md](research/research-lifestyle.md) | 食衣住行育樂各領域 |
| [research-regulation.md](research/research-regulation.md) | 台灣法規（醫療、物治、個資） |
| [research-gear-shops.md](research/research-gear-shops.md)、[gear-shops.json](research/gear-shops.json) | 國內外裝備店家與特賣 |
| [notes.md](research/notes.md) | 研究原始筆記（文獻 PMID） |
| [codex/coverage-review.md](research/codex/coverage-review.md)、[codex/new-domains.md](research/codex/new-domains.md) | Codex 的覆蓋度審查與新領域建議 |

研究內容反映 2026-12-09 的查證結果，價格、店家、法規條文上線前需再確認。
