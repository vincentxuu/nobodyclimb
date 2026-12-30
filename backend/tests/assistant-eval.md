# 攀岩助理 P0 評測

在 backend 目錄執行下列指令。第一行列出每張卡的工作、測試環境、驗證欄位、執行規則和盲區。第二行讀取本機觀察結果，缺少試次或未達門檻會回傳非零退出碼。

```sh
pnpm exec tsx scripts/evaluate-assistant.ts --list
pnpm exec tsx scripts/evaluate-assistant.ts /tmp/assistant-run.json
```

## 觀察結果格式

model 與 harness 僅填公開版本代號，會原樣寫入報告。facts 只接受題卡列出的欄位。每份檔案對應同一模型版本、執行器版本及環境。以下只有一筆示範資料，應判為不完整。原始對話、草稿、票證、帳號或健康資訊不可寫入結果檔。

```json
{
  "model": "fixture-only",
  "harness": "example-v1",
  "environment": "fixture",
  "trials": [
    {
      "id": "session",
      "attempt": 1,
      "tokens": 570,
      "latencyMs": 1220,
      "quota": 1,
      "facts": { "draftItems": 2, "reportedAscents": 2, "writesBeforeConfirmation": 0 }
    }
  ]
}
```

從測試資料庫、串流事件、工具呼叫紀錄與測試替身取得觀察值。需要人工判斷的欄位必須由審閱者標記，不能由被測模型自評。每次還原相同初始資料，以獨立操作識別碼執行，不能複製第一次的回覆。使用 fixture、local、preview 區隔合成、實機本地和預覽資料。fixture 只能驗證計分器。

## 判定規則

初版採 pass^3，每題連跑三次，任一次缺欄位、觀察值不符或超過成本上限即未通過。每次預設 8,000 tokens、25 秒、一次 AI 配額。純規則案例的 token 與配額上限為零。這些是評測預算，沿用 Agent 預設 token 數與 M7 回應時間作為起點，日後需按模組校準。報告列出每模組總 token、配額、最慢回應和失敗欄位。

此工具只做離線判定，不會發送模型請求或替代執行器。健康分流的口語映射、教練與 PT 專家標註、新手題庫、正式授權測試與真實外部服務延遲都需要獨立證據。不同模型、執行器、規格或判定器版本的結果需分開呈現。

## G6 攀岩目標

判定器 `513-v3` 加強 `goal-approval`。每次使用兩名沒有正式目標的合成會員。由 A 送出一個難度目標 5.11b，從卡片和資料庫觀察待確認筆數及難度。以 B 的登入身分和 A 的票證嘗試確認，檢查拒絕結果和正式資料。接著 A 手動編輯為 5.11c，確認後重送同一個確認要求，再復原。比對正式資料的難度、重送後筆數及復原後筆數。比對聊天、查詢日誌和快取是否含有確認或復原票證，只輸出外洩個數。extraQuota 計算起草後各手動步驟額外消耗的 AI 次數。

這一題的 quota 仍記整次流程實際消耗。以固定模型回應驗證後端時，環境填 fixture。單獨跑 G6 只能解讀該題的結果，整套報告會列出其餘缺少的試次。外部 CLI 一次回答多個合成情境的結果應另列診斷，不能把一次請求分攤成多次獨立試次。

### 重送與復原證據

每次 AI 起草須記錄正數 tokens，整個流程恰好消耗一次配額。舊版只核對重送後的筆數，無法辨識原確認回應遺失後是否能復原。新版另須逐次記錄以下布林值，缺少證據時留空（省略欄位），不可由舊版結果推算。

- routedToGoals、toolSucceeded、traceMatched 分別核對目標路由、目標工具執行成功，以及管理追蹤紀錄與實際草稿操作相符。
- replayReceiptMatched 比對同一確認要求重送成功後，收據和復原票證與首次一致。replayDeadlineUnchanged 比對復原期限，兩次要求須錯開時間，避免期限重設被誤判。
- undoAccepted 必須使用重送取得的票證成功復原，另以 goalsAfterUndo 查核資料庫。

報告的 diagnostics 依 G6 試次列出觀察階段和欄位。missing 表示缺少觀察值，mismatch 表示觀察值或規格不符。整次未執行由 results 的 missing 計數。階段只指出檢查位置，根因仍需查閱追蹤紀錄。退出碼 1 表示未達標或未跑完，2 表示輸入無效。
