# Changelog

本專案的發布紀錄。版本號採 CalVer `vYYYY.M.N`（N 為當月第幾次發布，從 0 起算），流程見 [docs/release-process.md](docs/release-process.md)。

每個版本分「新增／修正／其他」三類；有改 production `ai_config`（模型、prompt、門檻）時另列「設定變更」，寫明 before → after。

## [Unreleased]

<!-- 合併進 develop 的使用者可見變更寫在這裡；留空時 prepare-release 會依 commit 標題自動產生 -->

## [v2026.12.7] - 2026-12-27

### 修正

- fix(ai): agent 工具快取依使用者分開，避免回傳他人個人資料

## [v2026.12.6] - 2026-12-24

### 修正

- 攀岩助理在追問「還有其他 5.11 路線嗎？」時保留地區和攀登類型，排除已推薦的路線。
- 發布前的完整 Golden 和紅隊評測改用 Preview Service Bindings，避免公開網域的 Cloudflare 驗證中斷評測。

### 其他

- 發布閘門改用 production 實際的 AI 模式評估：原本沿用 preview 自己的 `ai_mode`（agent），production 跑的卻是 pipeline，pipeline 的退步閘門看不到。現在 Prepare Release 預設 `eval_mode=production`，先讀 production 的 `ai_mode` 再評估；develop 部署 preview 後的 Preview Golden 原本寫死 pipeline，也改成跟著 production

## [v2026.12.5] - 2026-12-14

### 修正

- 「我爬過哪些路線？」等個人完攀查詢會一併列出使用者在對話中說過的完攀：原本只查個人頁紀錄，紀錄 0 筆時固定回「你目前還沒有完攀紀錄」，對話中剛說過的完攀被忽略。現在對話中有完攀陳述時，pipeline 組答案與 agent 的 `sql_query` 工具都會帶入，並標註「（對話中提到，尚未記錄）」；對話沒提過時維持原本的固定訊息
- 路線清單不再出現「路線長度：無。描述。」「路線描述或比較說明」等範本殘字：個人完攀查詢補撈路線長度與來源連結需要的 id，組答案 prompt 加上「沒有的欄位整段省略」（由程式附加，後台覆寫的 prompt 也會套用）
- agent 模式不再在回答中顯示使用者內部 id：`sql_query` 工具說明拿掉真實 user id（個人查詢身分本來就由系統帶入），查詢結果表格也不再列出 id 欄位
- 問「其他使用者爬過哪些路線」時直接回答完攀紀錄只能查自己的：原本「爬過」被判成找類似路線，跑完整搜尋 30 秒以上，還會推薦不相關的路線。熱門、最多人爬這類彙總問題不受影響（pipeline 與 agent 模式都適用）

## [v2026.12.4] - 2026-12-11

### 新增

- Workers AI 主模型容量不足（`3040: Capacity temporarily exceeded`）時改用備援模型：主模型呼叫帶 `rejectIfBusy`（忙碌立刻回 3040，不在容量佇列等到逾時），重試一次仍失敗就改用 `ai_config` 新 key `fallback_model`（預設 `@cf/meta/llama-4-scout-17b-16e-instruct`，空字串或 `none` 關閉），備援也失敗才走既有降級。套用到回答生成（含串流）、SQL 組答案、LLM router 與追問改寫；trace（`generation_model` 等）、Langfuse／gatelane generation、`ai_query_logs.model_used` 與 token 統計記錄實際回答的模型

## [v2026.12.3] - 2026-12-11

### 修正

- 路線長度重複單位：`routes.height` 本身已是「7m」，hybrid context 又補一次「m」變成「7mm」，模型有時會回答「單位有誤」；RAG 文件的索引文字則是「10m 公尺」。所有給模型的路線長度（hybrid、RAG、SQL 列、索引文字）改由同一個函式正規化成「7m」
- Workers AI `3040: Capacity temporarily exceeded` 與暫時性 5xx：回答生成在 `generation_timeout_ms` 還夠時（至少留 6 秒）等 0.5 秒重試一次；仍失敗時 hybrid 與逾時一樣列出候選路線，其他路徑維持「AI 服務暫時發生問題」。串流已送出 token 後不重試。SQL 組答案改為重試一次、仍失敗用格式化結果（原本退回 RAG）；tool selection（LLM）與追問改寫也會重試一次

### 設定變更

production `ai_config`，2026-12-11（台北時間）在 v2026.12.2 部署後套用（快照 `production-2026-12-10T22-28-13-421Z-before-max-tokens-1200.json` → `production-2026-12-10T22-28-23-172Z-after-max-tokens-1200.json`）：

- `max_tokens_generation`: `800` → `1200`（hybrid「龍洞有哪些適合新手的路線？」回答剛好 800 output tokens 被截斷；`generation_timeout_ms` 維持 18000，約 100 tok/s 時 1200 tokens 約 12 秒；回滾設回 `800`）

## [v2026.12.2] - 2026-12-11

### 修正

- Hybrid 路徑（例如「龍洞有哪些適合新手的路線？」）的回答生成逾時（`generation_timeout_ms`，18 秒）不再只回「AI 回答生成超時」，改列出 SQL 候選路線（附路線連結），降級結果不寫入快取
- Hybrid 候選集最多 20 條，模型會逐條列出全部（約 1,400 output tokens），在 production `max_tokens_generation=800` 下每次都截斷在清單中間、生成時間接近逾時上限；context 開頭改要求挑出最多 6 條比較說明
- 追問找不到上一輪來源（`followup.matched_log=false`）：hybrid 回答沒有 sources、sql 路徑寫進 `ai_query_logs` 的 sources 是 `[]`，接在這兩條路徑後面的「這些路線中哪一條最短？」都對不到上一輪路線。hybrid 回答改以有提到的候選路線為 sources（也會有來源卡片與路線連結），sql 路徑 log 與回應的 sources 一致

### 設定變更

production `ai_config`，2026-12-11（台北時間）在 v2026.12.1 部署後套用（快照 `production-2026-12-10T16-58-27-672Z-before-clef-followup-guardrail.json` → `production-2026-12-10T16-58-39-686Z-after-clef-followup-guardrail.json`）：

- `followup_model`（新增）: `clef`（追問偵測改由 Clef；回滾設回 `regex` 或刪除此 key）
- `guardrail_model`（新增）: `clef-flash`（輸入防護加上 Clef 判斷 prompt injection；回滾刪除此 key）
- `guardrail_mode`（新增）: `enforce`（P(injection) ≥ 門檻即攔截；回滾設回 `shadow` 只記錄）
- `guardrail_threshold`（新增）: `0.9`
- 冒煙：production 追問「這些路線中哪一條最短？」`followup.detector=clef`、`rewritten_query`=「龍洞適合新手的路線中哪一條最短？」、`guardrails_clef` 未攔截（injection 0.0186）；prompt injection 輸入回 400

## [v2026.12.1] - 2026-12-11

### 新增

- `ai_config` 新增 `followup_model`（追問偵測可改用 Clef，預設 `regex`）與 `guardrail_model`／`guardrail_mode`／`guardrail_threshold`（在關鍵字規則外用 Clef 判斷 prompt injection，`shadow` 只記錄、`enforce` 依門檻攔截，預設關）；預設不改變行為，說明見 docs/release-process.md

### 修正

- 追問改寫（把「這些路線中哪一條最短？」改寫成獨立問題供檢索）自 2026-09 上線以來都因 `env.AI.run` 脫離 binding 呼叫而丟錯、靜默回傳 null，`rewritten_query` 一律為 null；改為以 binding 方法呼叫並在失敗時記 warning

### 設定變更

production `ai_config`，2026-12-10 在 v2026.12.0 部署後與模型切換一起套用（v2026.12.0 段落寫的「Clef router 不在本版啟用」已改變）：

- `router_model`（新增）: `clef`（tool selection 改由 Clef；回滾設回 `llm`）
- `judge_shadow_model`（新增）: `clef`（背景 shadow judge；回滾刪除此 key）
- 依據：preview rc3 `v2026.12.0-rc3-deepseek-clef` 盲評平均 2.40、路由正確 83/96、holdout 20/20、退回 LLM 6%、p50 5.2s

## [v2026.12.0] - 2026-12-10

### 新增

- golden 評估把每題記成 gatelane dataset run（`nobodyclimb-golden`），可用 `--run-name` 指定 run 名稱，並在 gatelane 逐題比較兩次評估（a89815b0）
- golden 評估可用 `--eval-mode pipeline|agent` 強制指定 orchestrator（c24037f7）
- `ai_config` 新增 `router_model`（tool selection 可改用 Clef，預設 `llm`）與 `judge_shadow_model`（背景跑 Clef judge 送 `judge_shadow.*` score，預設關）；預設不改變行為，說明見 docs/release-process.md

### 修正

- 統一解析各模型的回應格式，新模型不再被讀成空字串（b1c2b47b）
- 所有非生成用途的模型呼叫都關閉 thinking，新推理模型可用於輕量步驟與 judge（4024dc6d）
- golden 評估取出 `/ai/ask` 回應的 `data` 外層，修正分數全部失敗（03e7be8f）
- 發布閘門的 judge 檢查改讀 app 寫在每個 trace 上的 server-side judge 分數（平均與 coverage），移除把 judge prompt 送進 `/ai/ask`、分數永遠是 null 的 `--llm-judge`
- 問到資料庫沒有的地點時不走通識路徑，避免編造路線與難度（#467，d3313567）
- Langfuse flush 等完所有進行中的 ingestion，避免 judge score 遺失（#468，3adb967d）
- 推薦路徑（hybrid 候選集、RAG 推薦、agent recommend）排除描述寫明「路線封閉」或「建議不要攀登」的路線，清單與一般檢索則標上路線狀態；routes.status 沒有封閉欄位，暫以關鍵字判斷（GT-085 牛仔外角）
- SQL 清單被 LIMIT 截斷時，組答案資料帶真實總數「共 N 條，以下列出前 K 條」，不再把列出筆數說成總數（GT-019）
- SQL 清單改用數值難度排序，「最難 / 最簡單的路線」依難度由高到低 / 由低到高列出，修正壽山最難答成 5.10b（GT-078）
- 排名 / 計數結果註明數量已套用的條件，組答案 prompt 禁止補充資料沒有的數字（GT-036、GT-072）

### 其他

- tool registry 的工具描述改成較明確的選工具判準（Clef 離線評測用的版本），LLM 的 tool selection prompt 也會用到
- 建立正式發布流程：CHANGELOG、CalVer 版本號、prepare-release／release workflow、golden 評估發布閘門、`ai_config` 快照與還原腳本

### 設定變更

production `ai_config`／`ai_prompts`，在本版部署完成後套用（preview rc3 驗證結果見發布 PR）：

- `llm_model`: `@cf/meta/llama-4-scout-17b-16e-instruct` → `@cf/deepseek-ai/deepseek-v4.1-flash-1017`
- `simple_model`: `@cf/meta/llama-4-scout-17b-16e-instruct` → `@cf/deepseek-ai/deepseek-v4.1-flash-1017`
- `lightweight_model`: `@cf/meta/llama-4-scout-17b-16e-instruct` → `@cf/deepseek-ai/deepseek-v4.1-flash-1017`
- `ai_prompts.sql_result_assembly_prompt`：v1 → v2（v1 封存；內容與 preview 相同）
- `router_model`／`judge_shadow_model` 維持未設定（Clef router 不在本版啟用）

## 正式發布流程建立前的上線紀錄

以下是導入版本號前、以「merge to prod」PR（develop → main）上線的內容，沒有對應的 tag。

### 2026-12-07（#456、#458、#461、#464）

- 所有 workflow 的 Node 從 20 升到 26，並以 `.nvmrc` 鎖定版本（#456）
- agent 模式的 Langfuse trace 記錄回答；最後一次 flush 等背景 judge 跑完，避免 span 與分數遺失（#456）
- 每個 generation 帶開始時間，修正延遲顯示 0ms（#458）
- judge 結果送成 Langfuse／gatelane score；text-to-sql 組答案的模型呼叫加 timeout（#461）
- 模型回傳物件時序列化成 JSON，修正 judge 永遠解析失敗（#464）

### 2026-12-06（#451）

- 部落格文章改由部署時同步入庫，不再使用 migration；只在文章變動時同步並加上重試
- web i18n 訊息檔依模組拆分，只把需要的 namespace 送進 client
- pipeline／agent／SQL 三種 RAG 模式回覆格式統一
- 後台新增網站流量報表（Cloudflare、GA4、PostHog、Clarity）
- production 接上 gatelane，trace 標上 environment

### 2026-10-12（#434）

- AI 聊天支援串流中斷、agent 逐字串流與後端持久化，web／mobile 共用串流流程
- 補齊 web 日文與英文在地化
- 新增三語文章 skills 與 PR 品質閘門

### 2026-09-20（#429）

- 追問時帶入上一輪來源並改寫查詢，修正多輪對話失憶；後台新增追問改寫開關
- 工具呼叫改用原生 tool 訊息格式

### 2026-09-19（#425）

- React Agent：核心架構、7 個 tools、韌性機制與成本追蹤、後台操作面板
- 攀岩人格測驗系統
- 全面改用 shadcn/ui 元件
