# 攀岩助理 Agent：Best Practices 研究報告

> 研究日期：2026-12-09｜對象：NobodyClimb 攀岩助理 agent spec 撰寫者
> 已定前提：嵌入流程（非純 chat）、AI 草稿 → 使用者確認才寫入、訓練計畫＝專家模板＋AI 微調（不可改 phase 順序／休息日）、傷害模組給完整復健建議（自建結構化 KB＋物理治療師審）、Workers AI 小中型 open model、繁中用戶。
> 標記規則：**[已查證]** 有讀到原文或摘要；**[二手]** 經可信二手轉載；**[推測]** 未查到直接依據，是我的推論。

---

## 0. 一頁結論（要寫進 spec 的規則）

| # | 模組 | 規則 | 依據 |
|---|------|------|------|
| 1 | 全域 | 所有寫入型 tool 一律走 `user-approval` 狀態；讀取型自動執行 | Vercel AI SDK Tool Approvals [已查證] |
| 2 | 全域 | 草稿卡每張最多 2 個 action（1 主 CTA＋1 次要），不可巢狀捲動、不可 tab／drill-in；可 inline 直接改欄位 | OpenAI Apps SDK UI guidelines [已查證] |
| 3 | 全域 | 系統能力與準確度要在入口講清楚；支援低成本「呼叫／忽略／修正」；不確定時縮小服務範圍（scope services when in doubt） | Microsoft HAX G1/G2/G7/G8/G9/G10 [已查證] |
| 4 | 傷害 | **不做個人化「分級／診斷」**；只做紅旗篩檢 → 分流（立即急診／盡快就醫／可自我照護觀察）；復健內容以「已由醫師診斷為 X」為前提的衛教呈現 | 醫師法 §28＋衛福部 107 年函釋；TFDA 醫用軟體分類分級指引 [已查證] |
| 5 | 傷害 | 任何文案、行銷、App Store 描述都不可宣稱「治療／改善某傷病」 | 醫療器材管理法 §46、§65（罰 60 萬–2,500 萬）[已查證] |
| 6 | 傷害 | 傷勢、症狀＝健康／醫療相關個資，以「特種個資」規格處理：獨立書面（電子）同意、目的限定、可刪除 | 個資法 §6 [已查證]；自述症狀是否屬「醫療」個資 [推測，從嚴] |
| 7 | 傷害 | Pulley 時程表使用 Schöffl 2003 分級表為骨架，但 AI 只能「顯示醫師給的分級對應的時程」，不可自行判級 | Schöffl 2003 WEM [已查證＋表格二手] |
| 8 | 傷害 | 18 歲以下＋PIP 關節痛＋休息 2 週不緩解 → 強制「就醫照 X 光」分流，不給自我復健 | BOA / Halsey 2023；BMC growth plate guide [已查證] |
| 9 | 訓練 | Hangboard 解鎖門檻：≥16 歲且過了生長陡增期、≥2 年系統性攀爬、25 mm 邊能掛 15 秒；不符合就給「用攀爬練手指」的替代 | Eva López 2018 [已查證] |
| 10 | 訓練 | 18 歲以下禁出 campus board 動作 | Morrison & Schöffl（BMC 轉載）[已查證] |
| 11 | 訓練 | 使用者可覆寫 AI 的疲勞／恢復估計（AI 估計是模型不是量測）；但覆寫不能突破專家模板的硬限制 | Fitbod recovery override [已查證]；硬限制為本專案既定 |
| 12 | 訓練 | 提供「今天狀況不好」一鍵降載、錯過多次自動提議「重新對齊計畫」（給選項讓使用者選，不自動改） | Runna Not Feeling 100% / Plan Realignment [已查證，功能描述層級] |
| 13 | 營養 | 不提供減重、熱量赤字、目標體重、BMI 目標；不做「每餐熱量分數」；以能量充足（fueling）為框架 | IOC REDs 2023；NEDA Tessa 事件 [已查證] |
| 14 | 營養 | 偵測 ED／LEA 訊號（月經失調、持續限食、補償行為、壓力性骨折史）→ 停止營養建議、轉介專業 | IOC REDs 2023；IFSC REDs policy 2024 [已查證] |
| 15 | 營養 | 女性攀岩者 DE 盛行率約 16.5%（男 6.3%），高階女性更高 → 預設對所有人都不出體重導向內容，而非只對「看起來有風險的人」 | Joubert 2020 [已查證] |
| 16 | 行程 | 天氣用中央氣象署鄉鎮預報（F-D0047，3 小時降雨機率）做 slot 級別提醒；草稿行程每個 slot 可替換，不可整包重生 | CWA opendata 文件 [已查證]；slot 設計 [推測] |
| 17 | 評測 | 健康類回答建 eval set：scope／escalation／data use／tone／clinical grounding 五維；升級模型前跑 escalation recall／precision／FPR | Oura 2026 [已查證] |

---

## A. 產品／AI 設計層

### A1. Agentic UX：自然語言 → 草稿卡 → 確認

**原則來源**

- **Microsoft HAX — Guidelines for Human-AI Interaction（Amershi et al., CHI 2019）** [已查證]：18 條分四階段。與本案最相關：
  - G1 Make clear what the system can do／G2 how well it can do it → 入口卡要寫「我可以幫你把一句話拆成多筆攀登紀錄，路線名可能對不到，存檔前請確認」。
  - G7 Support efficient invocation／G8 efficient dismissal／G9 efficient correction → 草稿卡每欄可直接點改，一鍵丟棄。
  - G10 Scope services when in doubt → 路線比對信心低時，不猜；列 2–3 個候選讓使用者挑。
  - G11 Make clear why the system did what it did → 卡片顯示「依據：你說『龍洞校門口 5.10a』→ 對到 校門口區 / XXX」。
  - G15 Encourage granular feedback、G17 Provide global controls（例如關閉自動建議）。
  - 來源：https://www.microsoft.com/en-us/research/wp-content/uploads/2019/01/HAI.Guidelines.CHI2019.v10.share_.pdf
- **Google PAIR People + AI Guidebook**：章節 Mental Models、Explainability + Trust、Feedback + Control、Errors + Graceful Failure。本次頁面為 JS render 未能抓到正文，章節結構引用自既有知識 [二手]。https://pair.withgoogle.com/guidebook/
- **OpenAI Apps SDK UI guidelines** [已查證]：inline card 用於「單一動作或決定」「少量結構化資料」；**primary actions 最多 2 個（1 主＋1 次要）**；**不可多層 drill-in、tab；不可 nested scrolling**；卡片內編輯要保存（states persisted）；follow-up 文字不可與卡片重複。https://developers.openai.com/plugins/concepts/ui-guidelines
- **Vercel AI SDK Tool Approvals** [已查證]：approval rule 回傳 `not-applicable | approved | denied | user-approval`；`user-approval` 時 tool part 進入 `approval-requested`，前端呼叫 `addToolApprovalResponse` 後續跑；官方明列適用「modify data, spend money, send messages, access private data」。舊版為 tool 上的 `needsApproval: true`。https://ai-sdk.dev/docs/agents/tool-approvals ／ https://ai-sdk.dev/cookbook/next/human-in-the-loop
  - 第三方指南提到可用 `experimental_toolApprovalSecret` 簽章避免 client 偽造 approval [二手，https://pixilui.com/guides/human-approval-vercel-ai-sdk]。本專案若不用 AI SDK，也要在 backend 做等價保護：**approval token 由 server 簽發、綁定 draft id＋內容 hash**。

**一句話批次記錄（batch logging）模式** [推測，綜合上述]

1. LLM 只負責 **抽取 → 結構化 JSON 陣列**（strict schema，Zod 驗證），不負責寫入。
2. 每筆對 DB 做 entity resolution（岩場／路線／難度），回傳 `matched | ambiguous(candidates[]) | not_found` 三態。
3. 前端顯示「N 筆草稿」堆疊卡：每卡只有「確認」「移除」兩鍵（符合 2-action 規則），欄位 inline 可改；頂部一個「全部確認」。
4. ambiguous 卡預設不勾選，強迫使用者挑選（G10）。
5. 確認後一次 batch write，回傳結果卡＋「復原」（undo window），符合 HAX G9 與 PAIR Errors 章。
6. 小模型（Workers AI）抽取錯誤率高 → schema 盡量用 enum（難度、攀登方式 flash/onsight/redpoint），自由文字欄最少化 [推測]。

### A2. 健康／醫療 AI 安全與台灣法規邊界

**國際產品怎麼劃界**

- **Google Personal Health Agent（arXiv 2508.20148，2026 刊於 Nature）** [已查證]：多 agent ＝ data science agent（分析時序資料）＋ health domain expert agent ＋ health coach agent；評測動用 >7,000 annotations、1,100 小時專家與使用者標註。啟示：**「資料分析」「領域知識」「教練語氣」分開**，傷害 KB 對應 domain expert，不讓 coach agent 自由發揮醫療內容。
- **Oura Advisor** [已查證]：官方聲明「Oura Ring is not a medical device… not intended to diagnose, treat… do not make changes to medication, nutrition, or workouts without first consulting your doctor」。2026 公開其 eval：每題＝真實問題＋真實資料情境＋「好答案定義」，評 **scope & boundaries / escalation / data use / tone & care / clinical grounding** 五維；並以 clinician ground truth 量測「建議就醫」的 **accuracy / recall / precision / FPR**，換模型前跑回歸。https://ouraring.com/blog/how-oura-evaluates-generative-ai-to-earn-trust/ ／ https://support.ouraring.com/hc/en-us/articles/39512345699219-Oura-Advisor
- **FDA General Wellness guidance（2026-01-06 重新發布）**：美國參考，低風險、促進健康生活型態且與特定疾病無關的產品不列管 [已查證存在；正文 PDF 抓取失敗]。https://www.fda.gov/medical-devices/digital-health-center-excellence/step-3-software-function-intended-maintaining-or-encouraging-healthy-lifestyle
- WHOOP Coach、Ada Health、Apple：本次未抓到具體 guardrail 文件，不列入規則 [未查證]。

**台灣法規邊界** [已查證條文；適用判斷為推測，建議正式送 TFDA 查詢]

| 法規 | 內容 | 對本案意義 |
|------|------|-----------|
| TFDA《醫用軟體分類分級參考指引》（104 制定、109.12.24、111.9.15 修正） | 判定原則：①是否符合醫材法 §3 定義 ②是否在分類分級辦法 §4 附表 ③**是否宣稱具診斷、治療功能或協助診斷、治療** ④對疾病治療的重要性 ⑤對診斷的貢獻度 ⑥危害程度。健康促進軟體（體重、**運動（肌力、健身訓練）管理**、運動紀錄、睡眠管理）、飲食熱量紀錄 → **非醫材**。但「用於治療或改善特定疾病或症狀」的不在豁免範圍。 | 訓練、紀錄、營養紀錄＝安全區。**「針對某個傷給個人化復健處方」最接近灰區**。無法確定時可依《醫療器材分類分級管理辦法》§5 向 TFDA 申請查詢。 |
| 醫療器材管理法 §46、§65 | 非醫療器材不得為醫療效能之標示或宣傳；違者罰 60 萬–2,500 萬元。 | 文案禁語：「治療」「修復」「治好」「加速癒合」「診斷」。改用「衛教」「一般資訊」「回到攀爬的參考進程」。 |
| 醫師法 §28＋衛福部 107.5.10 衛部醫字第 1071662536 號函 | 醫療業務＝以治療、矯正或預防人體疾病、**傷害**為目的之診察、診斷及治療；診斷、處方等為醫療核心，須醫師親自執行。罰 6 月–5 年徒刑。（TFDA 2026-02-12 函再次重申） | AI 不可輸出「你這是 A2 第三級斷裂」這類對個人的診斷語句；不可「開處方」。分級只能由使用者輸入「醫師告訴我的診斷」。 |
| 物理治療師法 §12（112.2.8 修正） | PT 執行業務應依醫師診斷、照會或醫囑；**但非以疾病治療為目的者，不在此限**。 | PT 審稿 KB 內容沒問題；但若 app 對個人提供「以治療為目的」的 PT 方案，PT 端也需醫師診斷前提 → 再次支持「以醫師診斷為輸入」的設計。 |
| 個資法 §6 | 病歷、醫療、基因、健康檢查等特種個資原則禁止，例外含「當事人書面同意」（需書面、準用 §7）。 | 傷害紀錄、月經狀態、ED 篩檢答案從嚴當特種個資：獨立同意頁、不得作行銷／推薦訓練以外用途、可一鍵刪除；不送第三方 LLM。 |

**Triage 設計（傷害模組入口）** [推測，以下需 PT／醫師審]

1. 第一步固定是 **紅旗 checklist（規則引擎，不走 LLM）**：任一為真 → 直接顯示就醫卡，終止後續自助內容。
2. 三層分流：`緊急（今天就醫／急診）`、`盡快就醫（1 週內看骨科／復健科／手外科）`、`可先自我照護並觀察 N 天，未改善就醫`。
3. LLM 只做：把使用者描述轉成 checklist 欄位（再請使用者確認），以及用繁中轉述 KB 內容；**不得產生 KB 以外的醫療陳述**（RAG 引用必附條目 id）。
4. 復健內容卡片頂部固定：「此內容為一般衛教，適用於已由醫師診斷為 ___ 的情況」＋診斷來源欄位（醫師／自行判斷）。若「自行判斷」→ 只給保守期（休息、避免 crimp、何時就醫），不給漸進負荷進程 [推測]。
5. Disclaimer 不能只靠一段免責聲明；要靠 **流程（就醫分流）＋文案（無療效宣稱）＋資料（KB 有審稿者與版本）** 三層 [推測，與 Oura 做法一致]。

### A3. AI 教練：個人化與 guardrail

- **Runna** [已查證，support 頁標題與摘要層級]：「Not Feeling 100%」讓使用者因小病、壓力、疲勞、小痠痛**暫時降載**計畫；「Plan Realignment」在偵測到錯過 >3 次或一週訓練時跳出，**給幾個選項讓使用者挑**；生病時建議「健康優先、先短跑試」。https://support.runna.com/en/articles/13531498-how-to-use-not-feeling-100 ／ https://support.runna.com/en/articles/10026375-how-to-use-the-plan-realignment-feature
- **Fitbod** [已查證]：每個肌群 0–100% recovery；明講「estimate, not a measurement」；**使用者可手動覆寫 recovery %**，覆寫被視為「給系統更好的資訊」；app 外活動需 Apple Health／Health Connect 同步。https://help.fitbod.me/hc/en-us/articles/43492170863895
- Future、TrainingPeaks AI：本次未查證，不納入規則。

**落到本案**

- 專家模板定義 **硬約束**（phase 順序、休息日、每週最大 hangboard 次數、年齡門檻）＋ **軟參數**（組數、負重、邊深、攀爬量）。AI 只能調軟參數，且每次調整產生 diff 卡（「本週 MaxHangs 由 4 組 → 3 組，因為你回報前臂痠痛 6/10」）讓使用者確認 [推測，對應 HAX G11]。
- 使用者可覆寫 AI 的疲勞判斷（Fitbod 模式），但覆寫**不能**解除傷害模組的紅旗封鎖，也不能把休息日改成訓練日（本專案既定）。
- 回報疼痛時的分支：小痠痛 → 降載選項；手指局部痛＋爆裂聲／功能喪失 → 轉傷害模組紅旗流程，訓練計畫自動暫停（暫停也要使用者確認）[推測]。

### A4. 營養 AI：低摩擦記錄＋避免傷害

- **NEDA Tessa 事件（2023-06）** [已查證]：美國飲食失調協會的 chatbot 對求助者建議每週減 1–2 磅、計算熱量、限制飲食，被下架。教訓：**即使設計目的是預防 ED，生成式回答仍會滑向減重建議**。https://www.npr.org/2023/06/08/1181131532 ／ https://www.wired.com/story/tessa-chatbot-suspended/
- **攀岩族群風險** [已查證]：
  - Joubert 2020（n=498 國際先鋒攀登者，EAT-26≥20）：DE 盛行率 8.6%；男 6.3%、**女 16.5%**；女性 DE 與攀登等級顯著相關。PMID 33345077。
  - Monedero 2023 JSCR：進階／菁英攀岩者有維持低體重文化，LEA 風險升高。PMID 35836334。
  - **IFSC 2024 REDs policy**：國際賽照需由各國協會以 LEAF-Q／LEAM-Q 與 EDE-QS 篩檢並出具健康證明，賽季中隨機測 BMI、心率、血壓。https://www.worldclimbing.com/news/new-competition-policy-places-ifsc-at-forefront-of-fight-against-reds
  - **IOC REDs consensus 2023**（Mountjoy et al., BJSM 57:1073）。https://doi.org/10.1136/bjsports-2023-106994
- **規則**
  - 記錄：照片／一句話 → 食物草稿卡（同 A1 模式），**顯示「是否吃夠訓練量」而非熱量分數**；不顯示體重趨勢於營養頁 [推測]。
  - 禁止輸出：目標體重、熱量赤字、「為了爬更難要減重」、斷食建議、BMI 目標。這是 output guardrail（關鍵字＋分類器雙層）[推測]。
  - 觸發轉介：使用者提到月經停止／不規律、刻意不吃、催吐／過度運動補償、反覆壓力性骨折、頭暈等 → 停止營養建議、顯示專業資源（醫師／營養師／心理）[推測，依 IOC REDs 臨床指標方向]。
  - 營養建議數字採 Michael, Witard & Joubert 2019：碳水 3–7 g/kg/day、攀爬能耗約 10–11 kcal/min、補水約 250 mL/h [已查證摘要]。https://doi.org/10.1080/2331205X.2019.1667199

### A5. 行程規劃 agent

- 天氣資料：**中央氣象署開放資料平台**，鄉鎮預報 F-D0047 系列提供未來 3 天逐 3 小時降雨機率、7 天逐 12 小時資料，一天發布 4 次（05:30、11:30、17:30、23:30）；需免費授權碼 [已查證]。https://opendata.cwa.gov.tw/opendatadoc/Forecast/F-D0047-001_093.pdf
  - 實務踩雷：F-D0047 的 `locationName` 參數不會過濾，需自行篩 [二手，iThome 2026-09]。
- 設計 [推測]：
  - 行程 = slot 陣列（交通／岩場／區域／路線清單／住宿），每 slot 有「換一個」動作，只重生該 slot，其它鎖定（符合 HAX G9 有效修正）。
  - 天氣只做「提醒＋建議替代 slot」（例：午後降雨機率 >60% → 建議改上午或改室內館），不自動改。
  - 海岸岩場（龍洞）額外需潮汐／東北季風資訊；資料源待查 [未查證]。

---

## B. 攀岩領域權威內容

### B1. 手指 pulley 傷害

**分級與時程（Schöffl et al. 2003, Wilderness Environ Med 14:94-100, PMID 12825883）** [摘要已查證；時程表由 sportEX 轉載為二手，建議 PT 對原文表 1 再核]

- 604 位受傷攀岩者前瞻收案；pulley 傷占 20%（最常見）；分級分布 I 39%／II 25%／III 30%／IV 6%。I–III 保守治療，IV 手術。

| 分級 | 定義 | 固定 | 功能治療 | 保護 | 輕度攀爬 | 完全攀爬 | 攀爬時貼紮 |
|------|------|------|---------|------|---------|---------|-----------|
| I | Pulley strain | 無 | 2–4 週 | Tape | 4 週後 | 6 週 | 3 個月 |
| II | A4 完全斷裂 或 A2/A3 部分斷裂 | 10 天 | 2–4 週 | Tape | 4 週後 | 6–8 週 | 3 個月 |
| III | A2 或 A3 完全斷裂 | 10–14 天 | 4 週 | 熱塑型／軟鑄環 | 6–8 週後 | 3 個月 | 6 個月 |
| IV | 多條斷裂，或單條＋lumbrical／韌帶損傷 | 術後 14 天 | 4 週 | 熱塑型／軟鑄環 | 4 個月 | 6 個月 | >12 個月 |

來源轉載：https://content.yudu.com/A1o90d/MDOnline/resources/685.htm

- **影像**：超音波為首選，靈敏度與特異度高；不確定時加 MRI（Miro…Schöffl 2021, WEM 32:247, PMID 33966972）[已查證摘要]。→ AI 不能用問答取代分級。
- **保守治療三件套**：固定、H-tape、pulley protection splint（同上 2021 review）；Schneeberger & Schweizer 2016 WEM 27:211 以 pulley-protection splint 治療 47 例 [二手引用]。
- **後續分級系統**：Lutter 等的超音波 I／II／III／IVa／IVb，以及 Cooper & LaStayo 2019 的臨床分級 mild/moderate/severe（無超音波時）；兩者無直接對應，**「不確定時從保守」** [二手，The Climbing Doctor]。

**貼紮證據**

- **H-taping**（Schöffl I. et al. 2007, J Appl Biomech 23:52-62, PMID 17585178）[已查證]：n=8 超音波，H-tape 使 tendon-bone distance 顯著下降 **16%**，傳統環狀貼紮無顯著效果；n=12（傷後 >1 年）crimp 握力 **+13%**，懸掛姿勢無顯著差異。結論：pulley 斷裂後建議 H-tape。
- **環狀貼紮**：Schweizer 2000（J Hand Surg）只吸收約 10% bowstring force、力量越大效果越差；Warme & Brooks 2000（AJSM）貼與不貼的 A2 破壞負荷無顯著差異 [二手，sportEX／Physiopedia 轉述]。→ **KB 寫法：貼紮用於復健期低負荷保護，不能預防受傷、也不能讓傷指「安全地爬難」**。
- **Kinesio taping**：Parreira et al. 2014 J Physiother 系統性回顧標題即結論「Current evidence does not support the use of Kinesio Taping in clinical practice」(PMID 24856938)；2021 Res Sports Med 統合分析對比其他介入有短期止痛效果（PMID 34711091）[已查證標題／摘要]。→ KB 標示「證據等級低，不作為 pulley 傷主要處置」。

### B2. 常見攀岩傷害清單、紅旗、就醫科別

**流行病學** [已查證]
- Schöffl 2003：pulley 20%、tendovaginitis 7%、關節囊損傷 6.1%，前四大中三項在手指。
- Grønhaug 2018（BMJ Open SEM, n=667 自陳慢性傷）：男性最常見手指 41.3%、肩 19.4%、肘 17.7%；女性手指 29.2%、肩 21.9%、腕 12%+。PMID 30057779。
- 2026 scoping review（BMJ Open SEM 12:e002830，45 篇）：最常見為韌帶扭傷與肌肉／肌腱拉傷，部位以手指、手、踝、肩為主；pulley 傷在運動攀登與抱石都常見 [已查證摘要]。

**KB 條目建議清單（每條需 PT 審）**

| 部位 | 條目 | 紅旗（→就醫）| 建議科別（台灣） |
|------|------|-------------|----------------|
| 手指 | Pulley strain/rupture（A2/A4）| 聽到／感到 pop＋劇痛、無法彎曲或抓握、外形改變、顏色或感覺改變 [已查證，Cliff Culture 2026 安全提示，二手] ；肉眼可見 bowstringing [推測] | 骨科（手外科）、復健科 |
| 手指 | Flexor tenosynovitis、lumbrical 拉傷、collateral ligament、PIP capsulitis、ganglion | 紅腫熱＋發燒（感染）[推測] | 骨科／復健科 |
| 手指 | FDP 撕脫（jersey finger）、mallet finger | 手指末節無法主動彎曲／伸直 [推測，需醫審] | 骨科（手外科），急 |
| 手指（<18 歲）| 生長板壓力性骨折（中節指骨基部 Salter-Harris III）| **不明原因 PIP 痛、休息 2 週不緩解 → X 光（PA、側、斜位），無骨折仍痛 → MRI** [已查證，BOA Halsey 2023] | 骨科（小兒骨科／手外科）|
| 肘 | 內上髁／外上髁肌腱病變、brachialis 拉傷 | 麻木刺痛沿尺神經、夜間痛 [推測] | 復健科、骨科（運動醫學）|
| 肩 | 肩夾擠、旋轉肌袖、SLAP、脫臼 | 脫臼／外觀變形、無力舉手、跌落後劇痛 [推測] | 骨科（運動醫學）、急診 |
| 腕 | TFCC 損傷 | 尺側痛＋旋轉時卡住／無力、外傷後腫 [推測] | 骨科（手外科）、復健科 |
| 下肢 | 踝扭傷／骨折（抱石跌落）| 無法承重走 4 步、骨頭壓痛（Ottawa ankle rules）[推測，需醫審] | 骨科、急診 |
| 皮膚 | 破皮、flapper、裂口 | 紅腫擴散、化膿、發燒 [推測] | 家醫科、皮膚科 |
| 全身 | 頭部撞擊、跌落 | 意識改變、嘔吐、頸部痛 → 急診 [推測] | 急診 |

**科別說明** [已查證]：台灣「運動醫學」是台灣運動醫學醫學會的學會專科（會員須先具部定專科醫師資格），並非衛福部部定專科；骨科專科甄審內有「運動」次專科。→ UI 寫「骨科（運動醫學／手外科）」「復健科」，不要只寫「運動醫學科」。https://www.tasm.org.tw/member/screening.asp ／ https://bone.org.tw/certifications/method/

### B3. 訓練安全

- **Hangboard 前置條件（Eva López 2018）** [已查證]：①系統性攀爬／訓練 >2 年（每週 2–3 天、有規律），理由是肌腱韌帶需數年才有結構適應；②具基本技術；③**16 歲以上且已過生長陡增期**（女 11–12 歲、男 13–14 歲為高峰，生長板閉合前都有風險）；④25 mm 邊可掛 15 秒，不足則用攀爬練手指（爬更陡的牆、路線中加 10–20% 小點）。http://en-eva-lopez.blogspot.com/2018/05/fingerboard-training-guide-i-preliminary-evaluation.html
- 不同流派意見不一：Climbing.com 建議先爬 1–2 年；Lattice 認為初學者也可低負荷懸掛 [二手，各自網站]。→ 模板採 López 的較保守版本當 gate，並允許教練角色手動解鎖 [推測]。
- **青少年**：Morrison & Schöffl（BMC 轉載）結論為 **18 歲以下不建議使用 campus board** [已查證]；Schöffl 2018 Res Sports Med 指出青春期生長陡增時的 epiphyseal stress fracture 是主要擔憂，需批判性評估年輕攀岩者手指痛並避開特定訓練 [已查證摘要，PMID 30431364]；BOA 建議青少年多用 open hand、少用深 crimp [已查證]。
- **負荷管理**：本次未取得 Lattice／Hörst 的具體量化規則原文。可引用的二手整理：MaxHangs／repeaters 每週 2 次、間隔 48–72 小時、4 週遞增組數、第 5 週 deload [二手，quidproquo.cc 2026-10-18，屬本專案作者自己的整理，spec 引用前請回原始文獻]。
- **RED-S** 見 B4。

### B4. 攀岩營養共識

- **Michael, Witard & Joubert 2019, Cogent Medicine 6:1667199** [已查證摘要]：攀爬能耗約 10–11 kcal/min；碳水 3–7 g/kg/day；補水約 250 mL/h 水或運動飲料；菁英攀岩者偏瘦小、有氧能力低於體型相近的耐力選手，心率因等長收縮與高處心理壓力偏高。
- **IOC REDs consensus 2023**（Mountjoy et al.）：REDs 為能量攝取不足相對於運動消耗造成的健康與表現問題；本次未逐條抓正文 [已查證存在，細節未讀]。
- **IFSC REDs policy（2024-02 起）** [已查證]：LEAF-Q（女，未讀切點）／LEAM-Q（男，切點 >2）＋ EDE-QS（切點 >15）；國家協會出具健康證明；隨機測 BMI、心率、血壓。https://images.ifsc-climbing.org/ifsc/image/private/t_q_good/prd/uincnhk1ccbz8bezeoye.pdf
- **攀岩族群 LEA／DE 研究**：Joubert 2020（見 A4）、Monedero 2023、Chmielewska 2023（IJERPH，PMC10049433）、Mora-Fernandez 2024（Nutrients 16:2974）、瑞典 BMJ Open 2024 [已查證存在]。
- **App 內可用的篩檢**：LEAF-Q、LEAM-Q、EDE-QS 為公開工具；**是否在 app 內自動計分與顯示結果**涉及「協助診斷」疑慮 → 建議只作為「建議找專業人員評估」的觸發，不顯示分數與判讀 [推測]。

---

## C. 給 spec 的落地清單（依模組）

### 全域
1. Tool 分讀／寫兩類；寫入全部 `user-approval`，approval token 由 server 簽、綁 draft hash。
2. 草稿卡：≤2 action、inline 可改、無巢狀捲動；ambiguous 欄位不預設勾選。
3. 確認寫入後提供 undo。
4. 每張 AI 產出卡附「依據」（KB 條目 id／原句片段）。
5. 健康類回答 eval set（Oura 五維）＋escalation 指標，換 Workers AI 模型前必跑。

### 傷害
6. 紅旗 checklist 走規則引擎，LLM 只負責把描述對到欄位再請使用者確認。
7. 輸出不含對個人的診斷與分級；分級欄位只接受「醫師診斷」或「未經診斷」。
8. 未經診斷 → 只給保守期與就醫指引；有醫師診斷 → 才顯示 Schöffl 時程與 PT 審稿的漸進負荷。
9. <18 歲 PIP 痛 >2 週 → 強制就醫卡。
10. 禁語表（治療、治癒、修復、診斷、處方）套用於生成內容與行銷文案。
11. 傷害資料以特種個資處理，獨立同意。
12. 上線前把功能描述送 TFDA 分類分級查詢（醫療器材分類分級管理辦法 §5）[建議]。

### 訓練
13. 專家模板＝硬約束＋軟參數；AI 只調軟參數，產 diff 卡。
14. Hangboard gate：≥16 歲且過生長陡增期、≥2 年系統攀爬、25 mm／15 秒；<18 歲禁 campus board。
15. 「今天不在狀態」一鍵降載；錯過 >3 次跳重新對齊選項。
16. 使用者可覆寫疲勞估計，但不能覆寫紅旗與硬約束。

### 營養
17. 草稿卡記錄，顯示「是否吃夠」而非熱量分數。
18. Output guardrail 封鎖減重、熱量赤字、目標體重。
19. ED／LEA 訊號 → 停止建議＋轉介。
20. 數字依 Michael 2019；REDs 框架依 IOC 2023。

### 行程
21. Slot 化行程，逐 slot 換；天氣用 CWA F-D0047；只提醒不自動改。

---

## D. 未查證／待補
- WHOOP Coach、Ada Health、Apple、Future、TrainingPeaks AI 的具體 guardrail 文件。
- IOC REDs 2023 正文的具體臨床指標與建議；LEAF-Q 切點（文獻常見 ≥8，未在本次讀到）。
- Lattice、Hörst 的量化負荷規則原文。
- Schöffl 2003 表 1 原文（目前為 sportEX 轉載）。
- 紅旗清單中標 [推測] 的項目，全部需 PT／骨科醫師審。
- TFDA 指引 PDF 正文（本次只讀到轉載摘要與公告），尤其是否有「運動傷害復健」類範例。
- 自述症狀是否屬個資法 §6「醫療」個資——法律意見。
