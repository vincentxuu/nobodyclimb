# #513 攀岩助理 P0 驗收

依 [#513 驗收條件](https://github.com/vincentxuu/nobodyclimb/issues/513) 和 [PRD §5.1–5.8、§9.2](../climbing-assistant-prd.md) 核對至 `e0453b12`。**本機目標草稿流程已通過，Preview 雙帳號、手機實機和 PM 驗收仍待完成。** Preview API 已部署，部署後的問答評測因帳號配額不足停在預檢。

## 先確認這個環境能起草

1. 記錄受測 Web 和 API 的版本、時間和帳號類型。準備兩個獲授權的合成會員 A、B，分開瀏覽器設定檔。另開 A 的第二個分頁測衝突。先記下目標和草稿的筆數、剩餘問答次數。由工程核對本人可用的 token 餘額。額度有限時分批驗收，每批內完成同卡操作。
2. 請有權限的工程人員重新載入 `/admin/ai/settings`，看「已儲存模式」並與 `/admin/ai/agent` 的執行模式核對。切換會影響整個環境，驗收時保留原設定。若版本早於 [#565](https://github.com/vincentxuu/nobodyclimb/pull/565)，欄位缺值時選單可能誤顯 Agent，請核對本次讀取的 `ai_mode` 和 `rag_strategy`，勿記錄完整設定。
3. 在 `/admin/ai/skills` 查「目標追蹤」是否啟用及釘選版本，核對生效版本授權的工具。舊版 `manage_goals` [會展開為兩項工具](../../../../backend/src/services/agent/tools/db-registry.ts)。在 `/admin/ai/tools` 確認已啟用起草所需的 `draft_goal_change`，查詢或更新現有目標也要核對 `list_goals`。以一般會員實際取得可操作卡片為準。若只能問答，記下阻塞。
4. Web 直接開 `/chat`，聊天浮鈕另需建置時設定 `NEXT_PUBLIC_ENABLE_AI_CHAT=true`。從「攀岩目標 → 目標草稿 → 繼續編輯」在 `/profile/goals` 續編。Mobile 的浮鈕需 `EXPO_PUBLIC_ENABLE_AI_CHAT=true`。從「個人 → 帳號設定 → 個人資料」找到「攀岩目標」區塊，點「我的目標與草稿 → 續編 → 開啟草稿」在 `/profile/goal-drafts` 續編。
5. 以窄螢幕 Web 在首頁浮鈕輸入一句測試文字後展開全頁。語系和未送出的文字應保留，網址不含輸入內容，送出與停止按鈕都應可直接點擊。另試直接進入 `/zh-CN/chat`，全頁不應再出現浮鈕。

同一個起草請求經本機 `/api/v1/ai/ask`，使用固定模型回應並分別重建空白資料。Agent 開啟工具、未設模式但沿用舊設定 `rag_strategy=react` 各得到一張卡。未設定兩者、Pipeline、Pipeline 搭配圖形引擎、Agent 停用起草工具均未得到卡片。六組正式目標都維持零筆。參見[模式選擇](../../../../backend/src/services/core/config.ts)、[工具執行入口](../../../../backend/src/services/entry.ts)與[工具遷移](../../../../backend/migrations/0088_split_goal_tools.sql)。

[部署後 Golden](../../../release-process.md) 在 Preview 強制採用正式站的編排模式。#563 與 #567 的評測都解析到 `pipeline`。該值無法證明一般 Preview 使用者能取得草稿工具。只有聊天頁回 200、出現文字或問答評測達標，都不足以驗收草稿。管理員測試查詢也可能產生本人草稿，請到自己的目標頁核對與清理。

## 依序操作與核對

前三步沿用同一張卡。其餘各案使用不同名稱的合成資料。PM 核對畫面及操作前後的筆數，工程另核對狀態碼、重送及追蹤欄位。勿貼出帳號、原始對話、確認或復原票證。

| 情境 | 操作 | 通過條件 |
|---|---|---|
| 提案 | A 在新對話請助理起草一個挑戰 5.11b 的攀岩目標 | 看到「確認後才生效」，待確認多一張，正式清單不變，B 看不到 A 的內容 |
| 找回和編輯 | A 在原聊天卡把「目標」暫改成 5.11d，先不確認。另開目標頁重整，點「繼續編輯」。回原分頁試舊卡的確認，再到續編卡把「目標名稱」及「目標」改為「挑戰 5.11c」及 5.11c | 續編時看到原提案 5.11b，未帶入 5.11d。仍是同一筆草稿，舊卡不能套用，原期限不延長，正式清單不變 |
| 確認與復原 | 在續編頁確認，核對正式清單，在重整前從同卡復原 | 正式清單只多一筆 5.11c，復原後回到基準。重整和換到 B 都不會出現舊卡或殘留輸入 |
| 放棄 | 另起一張再放棄，重整目標頁 | 不新增正式目標，待確認清單不再顯示該筆，舊卡無法生效 |
| 重送與回應遺失 | 本機重播同一次起草與確認，另用新請求刻意新增相同內容。分案模擬放棄及復原時遺失回應 | 同一次起草只有一張，確認只建立一筆。新請求可另建。放棄及復原可查詢本人同卡的最終狀態 |
| 進度、達成 | 對本人進行中的測試目標分別請助理更新進度和標記達成 | 先看差異，確認後才變更，未再異動前可復原 |
| 版本衝突 | 準備兩個進行中的目標，各起草一張進度卡。第一案在 A 的另一個 Web 分頁按「標記達成」及「達成」後才確認進度。第二案先確認進度，再於 Web 手動達成並嘗試復原 | 在 Web 展開「已達成」核對。陳舊的確認、重送與復原均不得覆蓋手動變更 |
| 快取和歷史 | A、B 用相同問句各查本人目標。A 留下帶本輪標記的未送出文字，在原瀏覽器登出後登入 B，檢查輸入框、目標與歷史，重整再查 | B 看不到 A 的標記、回覆、卡片或目標。本人歷史可顯示提問與回答。歷史與管理端追蹤都不提供可執行卡片或票證 |

目標模組用 `goal_drafts` 保存提案，確認後才寫入 `user_goals`。草稿從建立起、復原從確認起各暫定 24 小時，到期先拒絕操作，資料另分批清理。確認回應遺失時，須兩個期限都有效、正式版本未變，才可用同卡同內容重送取回原收據。已持有復原票證者依復原期限操作。

本機 SQLite 以 10 萬筆合成草稿測試[待確認清單](../../../../backend/src/services/domain/goal-drafts.ts)。兩個帳號分別有 20 與 50,000 筆資料，各有 4 筆可續編，兩次查詢都執行 316 個 SQLite 虛擬機步驟。單一帳號有 5,000 筆可續編時會一次回傳全部。清單尚未分頁，仍需觀察每人有效草稿數、回應大小和過期資料積壓量。這些量測無法預測線上 D1 延遲。

「重新生成」會產生新請求，不能用來驗同一操作的重送。舊版缺少請求識別碼時僅能在同一輪去重。舊式隨機識別碼在原列清理後無法辨認重送。詳見[確認、換票和到期處理](513-goal-drafts.md)。

## 本機快速回歸

在已安裝鎖定相依套件的專案根目錄執行。以下 15 份檔案在受測版本共通過 545 項，後端 234、Web 159、Mobile 152，已計入全套。這些指令不操作已部署環境。

```bash
set -eu
pnpm --filter "./packages/*" build
(
  cd backend
  pnpm exec vitest run \
    src/services/orchestrators/pipeline/__tests__/catalog-lookup.test.ts \
    src/services/agent/__tests__/engine.test.ts \
    src/services/__tests__/answer-cache.test.ts \
    src/routes/__tests__/goal-drafts.test.ts \
    src/routes/__tests__/ask-goal-trace.test.ts \
    src/repositories/__tests__/stranger-contact.test.ts \
    scripts/__tests__/assistant-eval.test.ts
)
(
  cd apps/web
  pnpm exec jest --runInBand --runTestsByPath \
    'src/app/[locale]/profile/goals/__tests__/PendingGoals.test.tsx' \
    'src/app/[locale]/admin/ai/settings/__tests__/ExecutionMode.test.tsx' \
    src/components/layout/__tests__/SiteChrome.test.tsx \
    src/hooks/__tests__/useChatSession.test.ts \
    src/components/ai/__tests__/ChatNavigation.test.tsx
)
(
  cd apps/mobile
  pnpm exec jest --runInBand --runTestsByPath \
    src/components/ai/__tests__/GoalDraftInteractions.test.tsx \
    src/components/ai/__tests__/ChatWidgetSafety.test.tsx \
    src/components/profile/__tests__/PendingGoalDrafts.test.tsx
)
```

## 功能與證據範圍

- **共用基礎**　[快取隔離 #555](https://github.com/vincentxuu/nobodyclimb/pull/555) 與 [#556](https://github.com/vincentxuu/nobodyclimb/pull/556) 各自合併版的快取子集各通過 34 項。現版子集共 40 項。[P0 #558](https://github.com/vincentxuu/nobodyclimb/pull/558) 加入模組草稿、三種串流卡片、工具限制、追蹤、[同意與撤回](513-consent-center.md)、未成年保護及七個首頁情境。
- **Web 與 Mobile**　[#564](https://github.com/vincentxuu/nobodyclimb/pull/564) 以五種語系核對 Web 目標導覽。320 px 下的長標題不再把操作推出畫面。本機另有 31 個 Chrome 測試案例。[#561](https://github.com/vincentxuu/nobodyclimb/pull/561) 修正資源引用，兩平台已離線匯出，未在實機驗證。8 個既有動畫檔仍是空圖層。
- **評測**　[17 張任務卡](../../../../backend/tests/assistant-eval.md) 檢查跨模組行為。各自的合成測試中有 10 題連過三次，包含實際共用邀請規則搭配模擬收件匣。M1 的批次攀登草稿與 M12 的反思隱私只取得部分觀察，另有 5 題未執行。各組分別跑判定器均退出 1，不能合成整套通過率。
- **M7**　[四來源實驗](513-trip-durability.md) 在合成慢來源下約 22 秒交付三格，約 26.5 秒補齊。無法保證 25 秒內四格全到。
- **後台設定**　[#565](https://github.com/vincentxuu/nobodyclimb/pull/565) 加入 24 項回歸。僅在獨立本機 D1 測試切換。兩個入口各送一次 `ai_mode`，五次重讀均保留原本的 `deep` 策略。切回 Agent 後，普通會員起草、續編、確認及復原的正式筆數依序為 0、0、1、0。
- **聊天與連按**　[#566](https://github.com/vincentxuu/nobodyclimb/pull/566) 修正簡中版聊天浮鈕遮住送出鍵的問題。本機以五種語系、兩種入口、四種寬度驗證 40 組版面。另在瀏覽器攔下合成問答請求，10 組送出與停止操作均通過。Mobile 以元件搭配延遲回應測試，確認、放棄與復原各自連按只送出首個操作。
- **岩區與來源**　[#567](https://github.com/vincentxuu/nobodyclimb/pull/567) 修正一般岩區清單被誤判為操作教學的問題。指名路線仍保留完整描述，清單保留原有警示與封閉狀態。用站內資料核對 38 個岩區和 16 個目錄題，兩組內容有重疊。成人與未成年各跑一輪，共 108 次本機 API 請求通過。其中 8 次依隱私規則只保留精簡追蹤。Mobile 已驗證來源展開、站內導覽、外部影片及換帳號後忽略舊卡。iOS、Android 離線匯出均含新增的操作文字，導覽仍待實機驗證。
- **全套測試**　`6590876c` 共 3,391 項、`1d2830b4` 共 3,415 項、`85245c63` 共 3,431 項通過。`e0453b12` 的後端 2,317、Web 599、Mobile 458、共用常數 17、發布腳本 24、照片儲存 14、內容工具 22，共 3,451 項通過。不同版本不累計。瀏覽器重播、離線匯出及線上問答各自計算。

## 發布與仍待驗收項目

| 位置 | 已確認 | 仍待驗證 |
|---|---|---|
| Preview API | [#558 部署](https://github.com/vincentxuu/nobodyclimb/actions/runs/52782463933/job/163375409890) 套用 0090 至 0103 共 14 份遷移。[#567 私有照片桶預檢](https://github.com/vincentxuu/nobodyclimb/actions/runs/52872824384/job/163682235085)通過，[API 部署](https://github.com/vincentxuu/nobodyclimb/actions/runs/52872824384/job/163682675835)為 `e0453b12`，無新遷移。部署後兩個健康端點均回 200 | 雙帳號草稿及照片上傳、公開、撤回、刪除與清理 |
| Preview Web | [#560](https://github.com/vincentxuu/nobodyclimb/pull/560) 修正等待 API 的流程。[#564](https://github.com/vincentxuu/nobodyclimb/actions/runs/52800757618/job/163437333137)、[#565](https://github.com/vincentxuu/nobodyclimb/actions/runs/52813598585/job/163481300063)、[#566](https://github.com/vincentxuu/nobodyclimb/actions/runs/52817515869/job/163494610467) 先後部署，受測版為 `85245c63`。服務綁定與獨立公開檢查各通過 en、ko、zh-CN 共 33 頁的漏翻檢查 | GitHub 執行器對公開網域收到 Cloudflare 403。獨立公開檢查未涵蓋登入與後台實際設定 |
| Production | [#556 API](https://github.com/vincentxuu/nobodyclimb/actions/runs/52536342285/job/162543060643) 發布快取修補。[公開檢查](https://github.com/vincentxuu/nobodyclimb/actions/runs/52536342306/job/162544956357) 遇 403，另次獨立檢查首頁與 API 健康端點 200 | P0 尚未發布。[照片桶預檢](https://github.com/vincentxuu/nobodyclimb/actions/runs/52779012565) 曾回 404，桶與權限、既有公開網址撤回待核對 |

### Preview 問答評測

[追蹤修正 #562](https://github.com/vincentxuu/nobodyclimb/pull/562) 和[新手裝備回答 #563](https://github.com/vincentxuu/nobodyclimb/pull/563) 已合併。以下 51 題問答檢查與前述 17 張助理任務卡分開判定。

| 評測工作 | 結果 |
|---|---|
| [#563 首次](https://github.com/vincentxuu/nobodyclimb/actions/runs/52794122114/job/163416150136) | 配額不足，未開始答題 |
| [#563 重跑](https://github.com/vincentxuu/nobodyclimb/actions/runs/52794122114/job/163664099745) | 前 35 題通過，GT-083 鐘塔清單收到非預期安全回覆，餘 15 題未執行 |
| [#567 部署後](https://github.com/vincentxuu/nobodyclimb/actions/runs/52872824384/job/163683195845) | 配額預檢未過，退出碼 2，未開始答題，未產生報告 |

評測帳號可用次數至少 51 次且 token 餘額大於零時，可重跑對應版本失敗的問答工作。核對工作版本、處理題數、GT-083 回覆及整體門檻。一般會員另驗以下兩項，缺少條件時分別記錄阻塞，保留原環境設定。

- **Web**　在中文介面另起對話，查詢「龍洞鐘塔有哪些路線？」並重整。由工程確認該輪 Pipeline 追蹤為 `catalog_lookup` 後，依受測資料比對回答總數、最多十筆來源及路線連結。其他分流記錄實際結果。
- **Mobile**　另用中文新對話送出相同問題。若有四筆以上且第四筆是站內路線，在回答下方「參考資料」按「顯示全部 N 筆來源」，點第四張卡。確認聊天浮層關閉並進入對應路線，返回後重開浮鈕應保留原對話。

驗收結束後只移除該輪合成資料，復原原始設定並比對基準筆數。分別記錄工程驗證、部署與 PM 驗收，勿以合併或測試總數推定 Issue 已完成。
