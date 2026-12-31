# NobodyClimb 攀岩助理 — 實作 Agent 背景包

給實作 agent（Claude Code 或同等工具）的交接文件。目標：照 PRD＋原型＋Issues 一塊一塊建，每塊可獨立 review。

## 必讀材料（依序）

1. **PRD（唯一規格來源）**：repo 內 `docs/product/ai-agent/climbing-assistant-prd.md`。12 模組 M1–M12、§10 十五項已決事項、原型審查十項裁決、P0–P7 階段表都在裡面。PRD 與其他文件衝突時以 PRD 為準。
2. **互動原型**：Vincent 的 Claude artifact 匯出 HTML（V5，12 頁，淺/深色）。流程手感以原型為準，但下列已裁決偏離以 PRD 為準（原型尚未同步修正）：
   - M4 紅旗：預勾＋取消二次確認＋記錄（原型「系統不代選」作廢）
   - 首頁 7 入口照 PRD 命名定位，PT 後台不進一般首頁
   - M1 漸進式展開四欄、補 onsight 與跟攀、未知先存再補
   - 共乘金額系統計算、不能自訂（M7/M10 同規則）
   - M3 補回饋 UI、錯過 >3 次、指力板證據未齊顯示「待確認」
   - M5 貼紮分層、自選「醫師已同意」留痕
   - 分享最小預設（預設不勾、連結到期可撤銷、PT 範圍逐項勾、疼痛門檻 PT 設定）
   - 原型缺頁：同意中心、M12 攀岩心理——照 PRD 新建
3. **Issues（工作拆解）**：#513–#525，共 13 個，與 PRD §11 一一對應。每個含範圍、PRD 章節、依賴、門檻。

接續 #513 或準備驗收時，先看 [P0 驗收紀錄與重播步驟](research/513-p0-acceptance.md)，核對受測環境的執行模式、目標工具及尚未完成的項目。

## 實作順序

P0 #513 先行（所有模組前置）→ P1 #514 M1、#515 M2、#516 M3 → P1 結束做 error analysis（門檻，結論決定 M7/M11 細規格）→ P2 #517 → P3 #518 → P4 #519 → P5 #520 → P6 #521 #522 #523 → P7 #524 #525（PoC 先行，獨立不擋主線）。

不要跳級：後段模組細規格在 P1 error analysis 前不要鎖死（CS329Z 教訓）。

## 不可違反的邊界（PRD 安全設計，實作時當硬約束）

- 草稿依 PRD §5.1、§10 第 15 項由業務模組管理，手動與 AI 共用同一流程。read tools 依權限讀取，write tools 只能起草，本人確認後才正式生效。
- #513 先以目標模組驗證。沿用模組自己的草稿狀態或表單，修改既有資料時保留生效版本。驗收涵蓋重送、放棄、越權、過期及復原衝突。舊 Issue 中的集中式草稿表與通用確認端點要求已由 PRD §5.1 取代。
- 安全邊界是規則引擎與硬約束，不是 LLM 判斷：不診斷、不給病名、紅旗只升級不降級、取消預勾需二次確認＋記錄 `agent_safety_events`。
- 飲食不給減重建議、不用餐點評分。
- 裝備退役依原廠規則表，不由 LLM 判斷「還能用」。
- 只列合法營地；共乘只分攤成本、金額系統計算不能自訂、平台不經手金流。
- 不生成繩索/確保/救援操作步驟。
- M12 心理紀錄不進 AI 記憶、不排行、不安排無人督導墜落練習。
- 不可信內容（beta、岩況、OCR、社群貼文、MCP 回傳）隔離處理，依 PRD §5.4.1。
- 用詞「滑車」不用「滑輪」；幣別欄位預留不寫死 TWD。
- 影片只給本人分析、不拿去訓練模型；姿態估計數字標「AI 估計」可修正，不做評分。

## 上線門檻（寫進對應 Issue，不是可選）

- P1 前：訪談 8–12 位攀岩者＋合作岩館試點。
- M4/M5 上線前：PT／骨科醫師審閱規則表每一列、傷害百科、貼紮卡。
- 律師意見（PRD §6.3）：醫療器材定性（不送 TFDA）、物理治療師法 §32、個資法 §6、電子同意。擋 M4 定性與 M11。
- M2 crux 候選上線前：檢索評測達 §5.8 標準（無來源回空優先於編造）。
- #524/#525：PoC 驗證通過才擴大，驗證不過縮小範圍。

## 驗收方式

- 每個 Issue 一個 PR，base develop，PR 描述引用 Issue 編號與 PRD 章節。
- Eval 依 PRD §5.8：每模組 eval card（task/environment/verifier/protocol/blind spots）、紅旗分規則表單元測試與 mapping 層洩漏測量（口語/對抗案例、pass^k）、確認率配對拆分完整性/修改距離/丟棄率防 Goodhart。
- DB 變更同時改 `backend/src/db/schema.sql` 與 `backend/migrations/NNNN_*.sql`；新增 migration 前先查現有最後編號（歷史有重複編號）。
- 偏離 PRD 的實作決定要在 PR 描述明說理由，不要默默改規格；規格要改先改 PRD。

## 現有系統背景（PRD research 摘要）

- 現有 `POST /api/v1/ai/ask`：classifier fast path → skill direct-route → ReAct loop；tools/sub-agents/skill/hook/MCP 機制已有；quota 依 Climber Rank。
- 已知缺口：training AI endpoint 無前端（G1）、`manage_goals` 無確認直接寫入（G6，P0 修）、no-skill-match 載入全部 tools（G5）、缺醫療/飲食 guardrails。
