# NobodyClimb：「攀岩助理 agent」既有規劃與決策盤點（docs + openspec + 程式碼抽查）

盤點日期：2026-12-09。repo：<repo root>（develop 分支，最新 commit 4eef00dd）。只讀，未改任何檔案。
注意：docs/ 已被 `.claude/skills/project-rules/SKILL.md` 取代（docs/README.md 寫明「規範衝突時以 project-rules 為準，舊文件僅供參考」）。project-rules 沒有任何 AI 領域規則（沒有醫療、教練、成本等規定），只有流程、分支和事實表。

---

## 1. 既有的「agent-first／教練／垂直領域 agent」願景

### 1.1 docs/ai-agent/16-agent-first-architecture.md（2026-09-11）
- 目標：從「以 RAG pipeline 為主」改成「以 agent loop 為主，RAG 是 agent 的一個工具」。三套引擎（PipelineEngine、ai-graph、react-agent）共用同一個 `services/tools/`。
- 雙軌是有意的取捨：pipeline 可預測、成本好控；agent 有彈性、成本難預測。agent 失敗時退回 pipeline。
- Phase 0 改名 react-agent→agent，Phase 1 抽共用工具，Phase 2 加 `ai_mode` 路由並做 migration：**已完成**（PR #393–#396；migration 0072_ai_mode.sql）。
- Phase 3（工具拆細，用 `expand_query`／`judge_retrieval` 讓 agent 自己組合）：**未完成**。附帶條件是「orchestrator 要有足夠的多步編排能力，先跑 eval 驗證」。
- Phase 4（PipelineEngine 降為只跑 eval）：長期項目，沒有時程。
- Sandbox（`run_analysis`，用 Dynamic Workers）：排在 Phase 3 之後，**未做**。

### 1.2 docs/ai-agent/17-service-architecture-redesign.md
- 原話：「Agent 不只是問答機器人，它是攀岩領域 Agent。查詢只是其中一種能力，推薦、教練、數據分析、訓練計畫都是平行的服務。」
- 演進路線：
  - Phase A（目錄搬移）、Phase B（Capability Manifest＋動態 prompt＋`core/climbing-schema.ts`）：✅ PR #397
  - Phase C（依意圖動態載入工具）：✅ commit ce94151a「manifest-driven dynamic tool loading」
  - Phase D（Agent-as-a-Tool：推薦和教練做成 sub-agent）：**部分完成**。`sub-agents/coaching-agent.ts` 和 `recommend-agent.ts` 已存在；直接路由只走 coaching，recommend 留在 agent loop（commit 6f7c0c06）。
  - Phase E（拆成 MCP server、開放第三方能力）：未做（見 21-mcp-apps-plan）
- 文件寫明的「未來能力」範例：
  - coaching：`suggest_training_plan`、`analyze_weakness` → 已實作為 `suggest_training` 工具＋coaching sub-agent＋`weakness-analysis.ts`
  - 主動記憶：`recall_memory`／`save_memory` → 只有 `recall_memory`
  - **路線規劃／多天行程：`domain/route-planning.ts`＋`agent/tools/route-plan.ts`（`plan_trip`）→ 未實作**
- 工具數紅線：≤8 個全部載入；8–20 個要靠 manifest 和分類器；20 個以上用 Tool Search 或 Agent-as-a-Tool。sub-agent 的引入時機：「capability 超過 10 個且出現選錯工具時」。

### 1.3 docs/ai-agent/18-vertical-domain-agent-research.md（2026-09-11，研究文件）
- 最接近的參考案例：Google Personal Health Agent（Orchestrator，底下三個 sub-agent：Data Science、Domain Expert、Health Coach），文件標明「跟 NobodyClimb 最像」。
- 採用 VAA 七元件框架。結論是攀岩**不需要 HIPAA 等級的 audit trail**，但需要 domain schema adapter（難度系統、座標）和 long-horizon state store（攀登記憶）。
- 建議的演進：Capability Manifest → 動態載入工具 → Agent-as-a-Tool → MCP。分工：MCP 包純工具型能力（天氣、地理），sub-agent 包需要推理的能力（推薦、教練）。
- 文件中沒有任何醫療、傷害或營養的規劃。

### 1.4 docs/ai-agent/19-coaching-session-handoff.md（2026-09-14，「AI 攀岩教練」）
- 已合併：#405（coaching agent 串接人格型態＋訓練學派）、#406（Layer 3 AI 微調：訓練歷史、完成模式、回饋）、#407（10 個整合測試案例）、#408（`GET /coaching/analysis`）、#409（`/profile/training` 教練頁）、#413（Cascading Intent Router）。
- Cascading Intent Router 的分流：
  - greeting／system → 固定回覆（0 次 LLM 呼叫）
  - general_knowledge → 小模型直接回答
  - coaching 觸發詞唯一命中 → 直接進 coachingSubAgent
  - 其他 → agent loop，失敗再退回 pipeline
- 現況：`detectDirectRoute` 已被 **SkillResolver** 取代。Skills 存在 DB（migration 0076_skills.sql），SKILL.md 放在 R2，所以 sub-agent 的 system prompt 可以從 R2 熱替換（`agent/index.ts:288-330`）。這套 skills、hooks、plugins、MCP client 的機制**在 docs/ai-agent 沒有對應文件**，只能從程式碼看出來。
- 內建 8 個 skill：search、weather、data、profile、memory、goals、recommend、coaching。教練觸發詞為「訓練、練習、怎麼進步、弱點、指力」，需要登入。
- 教練回答品質排名：deepseek-v4-flash > llama-4-scout > glm-5.3-flash > qwen3-30b。
- 待辦：
  - 批次模型測試腳本（超時時間、token 過期）
  - CF API token 補 Workers AI 權限
  - qwen3.8 的 thinking 模式
  - recommend 路由在小模型上會選錯工具
  - gatelane eval 整合
  - streamChat 支援新 SSE 格式
- （這份文件含 preview 測試帳號；本檔不轉錄密碼。）

### 1.5 docs/ai-agent/13-multi-agent-architecture.md（2026-03-08）
- 設計是 Supervisor 加上幾個專責檢索的 agent：RAG、SQL、Knowledge、Validation、Synthesis、Memory，**全部是檢索導向，不是依主題（教練、傷害等）分 agent**。
- 規劃用 Durable Objects 存 SupervisorDO 和 Memory 狀態，Workers 硬限 30 秒，整體請求超時設 25 秒。
- 成本與配額表：multi-agent 約為 pipeline 的 4–6 倍、plan-execute 約 5–8 倍。對使用者扣配額：multi-agent 扣 1 次（token 上限 ×2），plan-execute 扣 2 次（token 上限 ×3）。
- Phase 5（用 Durable Objects 做持久化 agent 狀態）沒有被實作的跡象（未深查）。

### 1.6 docs/ai-agent/21-mcp-apps-plan.md（2026-10-20，規劃中，未開 OpenSpec）
- 階段 1：公開的唯讀 MCP server，提供岩場、路線、天氣卡片。
- 階段 2：需登入的寫入卡片，例如**「快速記錄攀登」：「我今天完攀了 XX」→ 預填表單 → 使用者在卡片上確認後才呼叫 `POST /ascents`**。卡關點是沒有 OAuth 伺服器。
- 決策：「**不讓模型直接呼叫寫入工具**」；寫入一律走「預覽 → 使用者確認」，並設 `visibility:["app"]`。
- 階段 3a：在自家 chat 用 SSE `{"type":"card"}` 推送卡片（建議做）。

### 1.7 目前 agent 實際工具（backend/src/services/agent/tools/）
search_routes、search_crags、sql_query、crag_info、weather、user_profile、recommend、recall_memory、manage_goals、suggest_training、manage_skill；另有 coaching 和 recommend 兩個 sub-agent，以及 proactive.ts（主動 context：近期攀登、目標、記憶）。
**沒有寫入 ascent 的工具，也沒有 trip、injury、nutrition、taping 相關工具。**

---

## 2. 已規劃但未建、與你 8 個主題相關的項目

| 主題 | 既有規劃 | 狀態 |
|---|---|---|
| 攀登紀錄（ascent logging） | 21-mcp-apps 階段 2「快速記錄攀登」寫入卡（必須經使用者確認）；combine-climbing-records-plan Phase 2 在 ascent 新增 `beta_notes`、`max_bolt_reached`、`session_type`，並加 ascent→bucket list 里程碑自動連動、`route_project` 類別 | **未實作**（schema 和 types 中找不到這些欄位；`BucketListCategory` 沒有 `route_project`）。目前 agent 只能讀 ascent，不能寫 |
| Beta／動作討論 | SYSTEM_PROMPT 規則 11：**只在使用者明確詢問單一特定路線時**才附「Beta 建議」和「訓練建議」區塊，列清單、比較、問岩場資訊時一律不加；`beta_notes` 欄位（同上，未建） | prompt 規則已上線；結構化 beta 資料不存在 |
| 訓練建議與計畫 | 測驗 → 8 種人格 → 6 大學派模板（4 週 × 3 天）→ AI 微調 → coaching sub-agent；PRD release-roadmap Phase 3「訓練計畫」[ ] | **大部分已實作**（見第 5 節）。這是最成熟的一塊，新 agent 應該沿用，不要重做 |
| 傷害／就醫／復健 | 沒有任何 AI 規劃。只有：biography 欄位 `injury_recovery`（故事題「有受過傷嗎？怎麼復原的？」）、人物誌「傷痛勳章」標籤（`sys_injury_badge_a2/elbow/shoulder/skin/back/none/rehab`）、bucket list 類別 `injury_recovery`；PRD 新手痛點「害怕受傷」 | **空白**，可以作為新能力，也可以拿這些既有資料當 context |
| 營養 | 只出現在 roadmap/README 商業圖的「攀岩者的一天：食品營養」 | 空白 |
| 貼布（taping） | 完全沒有提到 | 空白 |
| 旅程規劃 | 17 號文件的 `plan_trip`／`domain/route-planning.ts`（多天行程）；PRD persona Jamie「規劃攀岩旅行（國內外岩場）」；roadmap Year 3「旅行」營收；人物誌標籤 `sys_lifestyle_travel` | **未實作**。現在可以拼湊的工具是 weather、search_crags、crag_info |
| 教練（真人） | PRD 4.3.4 教練／課程系統（認證、預約、評價）P2；roadmap「教練市場」Year 2 | 未實作（是平台功能，不是 AI） |
| 其他相關 | `add-climbing-banter-stories`（OpenSpec 規劃中，沒有 tasks.md）；`add-ai-harness-byok`（0/13） | 未實作 |

---

## 3. Persona（使用者畫像）

注意：`docs/persona/` 的內容是**「人物誌」（biography 個人頁的題目與標籤設計）**，不是使用者 persona。使用者 persona 寫在 `docs/prd/product-requirements.md` §2（v1.0，2025-12-30，Draft）：

- **P1 攀岩新手 Alex**
  - 背景：25–35 歲，上班族或學生，攀岩經驗不到 1 年
  - 需求：找附近岩館、學基礎知識和安全、找入門路線、認識同好
  - 痛點：**不知道從哪開始、害怕受傷、缺乏同伴**
- **P2 進階攀岩者 Jamie**
  - 背景：28–40 歲，專業人士或教練，攀岩經驗 2–5 年
  - 需求：挑戰性路線、學進階技巧（Lead／Trad）、**規劃攀岩旅行（國內外岩場）**、記錄成就
  - 痛點：資訊分散，難找高品質的進階內容
- **P3 內容創作者 Taylor**
  - 背景：25–45 歲，YouTuber、部落客或教練，攀岩經驗超過 5 年
  - 需求：教學和旅行日誌，經營個人品牌
  - 痛點：平台分散，流量也分散
- 次要使用者：岩館經營者、器材品牌。
- 地理分布：台灣 70%、港澳 15%、中國 10%。
- 價值主張表另列「戶外愛好者：探索自然岩場、規劃攀岩旅行」。

可當 agent context 的使用者資料：
- 攀岩人格 3 軸 8 型（PGB 碎岩者 … TFS 禪者）
- Climber Rank（麓／壁／稜／巔）
- 人物誌三層題目和標籤（訓練取向如 `sys_training_approach_hangboard`、傷痛勳章、旅行派）
- 使用者記憶（memory-extractor）

---

## 4. 明確的決策與限制

1. **AI 訓練計畫採「模板 + AI 微調」**（add-quiz-ai-training proposal）。理由是「LLM 從零生成訓練計畫，品質不穩定且有安全風險（可能生成導致受傷的計畫）」。
   - AI 可以調：組數、強度、等價練習的替換、難度描述、鼓勵文字、本週重點。
   - AI 不能調：**週期化階段的順序、核心練習類型、休息日安排**。
   - 攀登紀錄少於 5 筆或 AI 不可用時，退回原始模板。
   這是目前唯一「為了避免受傷而限制 AI」的明文決策。
2. Coaching prompt 的硬規則（coaching-agent.ts）：
   - 分析只能根據真實數據，不可捏造
   - 建議要具體（頻率、強度、組數）
   - **入門者不建議指板**
   - 最多 3–4 條核心建議
   - 以使用者人格對應的訓練學派為基底
3. **明文的醫療／營養免責或禁令：沒有找到。** docs 和 backend 都 grep 不到「醫療、醫生、medical、就醫、診斷、免責」相關的 prompt 或 guard。只有舊 pipeline SYSTEM_PROMPT 規則 3：「超出知識庫範圍（裝備選購、技術教學、**急救**、天氣）→ 回『建議參考專業攀岩書籍或請教教練』」。guards.ts 沒有醫療相關規則。
   → 傷害／醫療的界線**尚未決定**，你的設計需要自己訂（可以參考 18 號文件的 Amazon Health AI auditor／sentinel 模式）。
4. 不捏造原則（多處重申）：
   - agent prompt 要求「回答具體問題前**必須先呼叫工具**；禁止用訓練知識捏造路線、難度、岩場、完攀記錄」。
   - 推薦只能推薦 context 裡出現的路線。
   - 最新 commit d3313567：問到資料庫沒有的地點時不走通識路徑。
5. 寫入安全（21 號文件）：模型不可直接呼叫寫入工具，一律「預覽 → 使用者確認」。
6. 語言：一律繁體中文（prompt 最高優先）；術語中文化（sport＝運攀 等）。
7. 模型（19 號文件的 code defaults，DB 可以覆寫，後台 `/admin/ai/agent` 可切換）：
   - orchestrator：`@cf/zai-org/glm-5.3-flash`（fallback 為 glm-4.7-flash）
   - judge：qwen3-30b（刻意用不同家族，避免評分偏誤）
   - embedding：bge-m3；rerank：bge-reranker-v2-m3
   - 全部走 Cloudflare Workers AI。
   - MEMORY.md 記錄的舊預設是 gemma-3-12b；add-quiz-ai-training 寫的是 gemma-3-12b-it。以程式碼為準。
8. 成本與配額：
   - Climber Rank 每日配額：麓 2 次／5k token、壁 6／15k、稜 12／30k、巔 24／60k。
   - 原子化扣配額；斷線退還；完成後校正 token 差額。
   - 有 `agent_max_turns`、`agent_token_budget` 設定。
   - react-agent 規劃的成本告警（預設 NT$500／日）**未實作**。
   - Workers AI 以 neurons 計費（每天 10k neurons 包含在方案內）。
9. 架構限制：
   - 同時載入的工具 ≤8 個（17、18 號文件）。目前 11 個工具已靠 manifest 和 skill 動態載入。
   - 新能力的接法：做成 skill（DB＋R2 SKILL.md）＋ sub-agent，或做成工具＋manifest。
   - sub-agent 只在「需要推理」時使用。
10. Workers 硬限 30 秒，整體請求超時 25 秒（13 號文件）。

---

## 5. 相關 OpenSpec change 狀態（tasks.md 勾選比例）

| change | 完成 | % | 未完成的主要是 |
|---|---|---|---|
| add-quiz-personality-model | 51/51 | 100% | — |
| add-quiz-mobile | 58/58 | 100% | — |
| add-quiz-ai-training | 32/33 | 97% | preview migration 驗證 |
| add-quiz-backend | 23/25 | 92% | preview migration、Scalar UI 驗證 |
| add-quiz-web-flow | 37/41 | 90% | 手動瀏覽器／RWD／部署驗證 |
| enhance-tool-selection | 49/54 | 91% | 人工驗證（confidence、fallback、SWITCH_TOOL） |
| add-quiz-training-ui | 27/31 | 87% | E2E、optimistic update、畢業流程、RWD 驗證 |
| add-quiz-ai-recommend | 23/28 | 82% | 需 RAG 環境的驗證 |
| add-quiz-profile | 24/29 | 83% | 手動驗證 |
| enhance-crag-self-rag | 19/23 | 83% | — |
| enhance-rag-observability | 21/25 | 84% | — |
| react-agent | 85/109 | 78% | retry、成本、熔斷、分類器單元測試；**成本 dashboard 與告警（NT$500／日）**；E2E 與 A/B |
| add-rag-evaluation-framework | 42/55 | 76% | — |
| optimize-agentic-rag-plan-execute | 23/30 | 77% | 全是手動驗證項 |
| add-quiz-evolution | 36/50 | 72% | 單元測試、preview 驗證 |
| add-quiz-visual-identity | 26/36 | 72% | 8 個 Lottie 還是 placeholder |
| fix-react-agent-no-record-recommendation | 3/7 | 43% | 零紀錄帳號的推薦測試 |
| add-ai-harness-byok | 0/13 | 0% | 全部未做（使用者自帶 provider key、雙層配額） |
| add-climbing-banter-stories | 沒有 tasks.md | — | 規劃中 |

綜合判斷：quiz 和訓練這條線的程式碼基本完成，未勾選的大多是需要部署環境或手動執行的驗證；react-agent、plan-execute、tool-selection 的核心已上線，剩下測試、dashboard 和告警。

---

## 6. 其他已讀但與主題關係低的文件
- docs/plan.md：Admin 岩場匯入匯出規劃（無關）。
- docs/roadmap/current-status.md、task-list.md（2026-01-27）：故事、評論、通知等 MVP Sprint，全部完成；沒有提到 AI 教練。
- docs/roadmap/README.md：商業化路線，Year 3 列旅行；「攀岩者的一天」圖含營養、傷痛恢復、旅行；教練市場排在 Year 2。
- docs/log-design/NOBODYCLIMB_LOGGING_DESIGN.md：D1 query log、pipeline trace、Langfuse、console 的盤點和缺口；建議加 structured domain log（與新 agent 的可觀測性有關，但沒有領域決策）。
- docs/prd/release-roadmap.md Phase 3（v2.0，Q1 2027）：攀岩日誌（攀登紀錄、進度、目標、訓練計畫）、教練與課程、賽事、電商，全部 [ ]。PRD 的勾選狀態已經過時（攀登紀錄、目標、訓練其實已有）。
