# #513 行程多來源延遲實驗

2026-12-27 查核。PRD §5、§9.2 要驗證行程起草在 25 秒內能否先交付已完成的格子。這個期限是產品驗收條件。本實驗沒有量測 Cloudflare 雲端的執行上限。

## 重播

在已安裝 workspace 依賴的 repo 根目錄執行下列指令。測試使用 Wrangler 4.64.0 附帶的 Miniflare 4.20260210.0、workerd 與暫存 SQLite，約需七十五秒。

```sh
pnpm exec tsc -p backend/poc/trip
node backend/poc/trip/run.mjs
```

[worker.ts](../../../../backend/poc/trip/worker.ts) 只由 [run.mjs](../../../../backend/poc/trip/run.mjs) 載入。Miniflare 攔截所有對外請求，用合成回應模擬預報、潮汐、交通、場館四個唯讀來源。alice 和 bob 是測試身分。沒有掛載到正式 API，沒有正式憑證、邀請、通知或行程寫入。

## 做法與驗收

每個測試帳號與行程版本對應一個 Durable Object。第一次請求建立四個 loading 格，以單一 alarm 平行讀取來源，每格獨立儲存結果與取得時間。前景每 750 毫秒檢查狀態，22 秒就回傳已有結果，預留 3 秒給傳輸。可用 Prefer: respond-async 立即取得初始狀態，讀取進度用 GET。成功的格子保留，僅自動重試失敗來源一次，兩次皆失敗可再手動重試該格一次。次數、間隔與期限只供實驗使用。

| 可推翻做法的情境 | 本機觀察 |
| --- | --- |
| 四個來源均在 150 毫秒完成 | 四格均 ready，每個來源只呼叫一次 |
| 潮汐等 26 秒，其餘各等 150 毫秒 | 首次回應約 22 秒，潮汐 loading 且值為空。重送原操作約第 26.5 秒補齊，其他三格含時間戳完全相同 |
| 兩個請求同時起草，潮汐等 26 秒，預報第一次 503 | 修正前兩格仍在載入。改為各來源獨立退避後，兩個請求都在約 22 秒拿到預報、交通與場館。只有潮汐仍在載入，約第 26.5 秒補齊，其他格子保持原值與時間戳 |
| 同時重送，預報第一次 503，交通一直 503 | 兩份結果一致。預報與交通各呼叫兩次，潮汐與場館各一次。交通 unavailable，沒有補造數值 |
| 另一帳號用同一個行程識別碼 | 初次讀取為空，各自更新不互相覆蓋 |
| 已完成後重啟執行環境 | SQLite 還原完整資料 |
| 三格完成、潮汐等待重試時重啟 | 初版等待六秒仍停在 loading。重設相同 alarm 時間也未恢復。改為冷啟動後首次讀到未完成格時，將原定時間與現在的較晚者再延後 10 毫秒排程。重跑只補抓一次潮汐，其他格維持原值 |

最後一項只驗證重新開啟行程後可恢復。未證明無人讀取時會自行恢復，也不能將模擬器觀察推廣為雲端承諾。不能依賴這項機制交付留守人逾時通知。

## 單格重試與資料有效期

2026-12-28 本機重播。原本等全部來源結束才安排第二輪，慢速潮汐會擋住能提早恢復的預報。現在同一個 alarm 裡的各來源平行執行，第一次失敗就各自記下重試時間，等待至少一秒再試。SQLite 以來源、載入狀態與已用次數核對每次請求。冷啟動後重新開啟行程時仍沿用已記錄的退避時間。測試在第一次請求後重啟，確認重啟前只送出一次，重啟前後兩次送出時間至少相隔一秒。這輪只測自動重試。

測試路徑 `POST /bob/one/retry/transit` 只允許已失敗兩次的交通格再嘗試一次。來源名必須在清單中。以 SQLite 主鍵記錄手動重試，並行點擊、重啟後再點擊都不增加預算。每次發送前先計入嘗試次數，因此中斷可能消耗一次額度。這是本機實驗的上限，尚未決定正式產品的成本策略。

### 潮汐尚未回應時手動重試交通

2026-12-29 以 Promise 暫停潮汐回應，讓交通連續兩次回傳 503。修正前，兩個並行重試雖然都收到受理回應，交通仍只送出了兩次請求。單獨修正背景執行後，普通的重試 POST 又會等到潮汐完成才回傳。

現在手動重試先在 SQLite 取得該格的唯一額度，立即執行並交給 [Durable Object 的 `waitUntil`](https://developers.cloudflare.com/durable-objects/api/state/#waituntil) 追蹤。後續 alarm 遇到同一個仍在執行的工作會共用它。單格重試的前景請求只等待該格，起草整份行程仍沿用原本的 22 秒期限。

- 測試先放行交通，收到第三次請求的結果時潮汐仍為 `loading`。再放行潮汐後，其他三格的結果和時間戳都沒改變。重啟後再按重試，交通總共呼叫三次，其餘來源各一次。
- 另一組測試在第三次交通請求送出後、回覆抵達前重啟。重新開啟行程仍標示交通 `unavailable`，沒有送出第四次請求，另外三格保留原值。兩組測試檢查完成順序和次數，未量測真實供應商延遲。

### 資料有效期

預報使用合成來源提供的毫秒時間戳 `expires_at`。每次讀取重新檢查，過期回傳 `stale` 和空值，保留期限。場館有回應但未提供營業時間時，回傳 `unknown` 和空值。查詢失敗則依重試結果標示 `unavailable`。這些狀態不推論場館營業或戶外安全。

可選擇將三輪新行程的觀察值寫入尚不存在的檔案。在包含 P0 評測腳本的整合分支可接著離線計分。

```sh
out=$(mktemp -d)
node backend/poc/trip/run.mjs "$out/weather.json"
(cd backend && pnpm exec tsx scripts/evaluate-assistant.ts "$out/weather.json")
```

僅測 `weather` 這一張卡。其他題目缺少試次，整體計分應回傳退出碼 1。沒有任何生成式模型呼叫或 AI 配額扣除。資料來自合成上游，延遲為本機測量。

## 選擇與限制

- [Climbable](https://climbable.app/) 列出風、濕度、岩壁朝向等資訊，沒有揭露等待期限與重試方式。
- [Cloudflare alarm 文件](https://developers.cloudflare.com/durable-objects/api/alarms/) 說明每個物件同時只能有一個 alarm，執行至少一次，處理器拋錯會有平台重試。實驗的 503 走程式內的逐格重試。參照 [SQLite API](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) 與[按協調單位切分的公開原始文件](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/durable-objects/best-practices/rules-of-durable-objects.mdx)，以來源主鍵與狀態條件防止重覆合併。
- [Workflows](https://developers.cloudflare.com/workflows/build/rules-of-workflows/) 可將各來源建成步驟，仍需冪等設計。這次選 Durable Objects 驗證併發讀取與局部恢復，沒有比較兩者的線上速度或成本。
- OpenCode 三個模型分別提出局部結果與時間戳、重送一致性、過期風險。測試驗證可觀察的行為。真實來源的更新週期、線上供應商延遲、真實身分與撤權、正式版本切換、輪詢成本及 UI 還需在 M7 開發前驗證。若實際延遲或輪詢成本不可接受，重新評估主動推送或 Workflows。
