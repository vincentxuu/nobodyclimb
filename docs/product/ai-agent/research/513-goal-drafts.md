# #513 目標草稿的確認、重送與復原

2026-12-20 查核。對照 PRD §5.1 和本機 feature/513-agent-drafts（基底 1c5357ad，含未提交變更）。這是研究建議，產品規格尚未更動。

**建議保留伺服器端草稿，先解決同一請求產生多張草稿的問題。** 同一張卡片連按兩次已受保護。若網路重試讓同一次操作產生兩張卡，兩張都能生效。純粹以內容判重又會阻止使用者刻意新增相同目標。

## 可重播的實驗

本機 Miniflare D1 使用 0087 migration、測試帳號、實際 draft_goal_change 工具與 JWT 路由。每個案例從空目標清單開始，第三項接續第二項。直接呼叫工具，沒有連線真實模型或操作兩台實體裝置。

| 情境 | 操作 | 實測結果 |
|---|---|---|
| 同卡重送 | 對同一張草稿並行呼叫兩次 confirm | HTTP 200 和 409，只新增一筆 |
| 兩張同內容卡片 | 同帳號連續兩次起草同樣的難度目標 5.12a，再各確認一次 | 兩個不同 ID，兩次 200，新增兩筆。現有介面無法識別是否為同一次意圖 |
| 人工修改後復原 | 更改其中一筆標題，再以該卡的 undo_token 撤銷 | 409，人工修改保留 |

## 依據與限制

| 來源 | 支持的判斷 | 不能據此推論 |
|---|---|---|
| [Sequence 提案與復原](https://docs.sequence-app.com/assistant#proposals) | 15 分鐘內可調整、套用或放棄，最近一批可復原，保護之後的人工修改，整份課表另有規則 | 15 分鐘也適用攀岩紀錄 |
| [Airon 核准流程](https://airon.coach/en/docs/ai-with-approval.html) | 未核准會過期，核准後能編輯或刪除正式紀錄 | 後端有特定資料表 |
| [Train Libre 使用指南](https://github.com/rfivesix/train-libre/blob/main/documentation/user_guide/ai_chat.md) | 分開處理讀取授權與套用訓練提案 | 兩個權限能互相替代 |
| [Zalando Incubator migration 024](https://github.com/zalando-incubator/agentic-identity-broker/blob/main/migrations/024_create_tool_approvals.up.sql) | 對待核准且未消耗的請求，以主體、Agent、工具名與參數雜湊建立部分唯一索引 | 可以直接沿用於刻意重複的攀登紀錄 |
| [AgentOS SQL](https://github.com/joyboy257/agentos/blob/main/app/lib/approval/db-schema.sql) | 拆開待批及決策表，註解點出重啟後記憶體等待流程失效 | 只靠資料表就能恢復互動 |
| [LangGraph PostgreSQL 實作](https://github.com/langchain-ai/langgraph/blob/main/libs/checkpoint-postgres/langgraph/checkpoint/postgres/base.py) | 保存 checkpoint 和待寫入資料 | 單一步驟的確認需要完整圖狀態 |

Codex 用 Groundlane 讀取公開文件與原始碼，未執行第三方服務。OpenCode Go 的 GLM-5.3 Flash、DeepSeek V4.1 Flash 與 Muse Ember 1.1 分析同一份摘要。排除沒有證據支持的「Sequence 核准條件較寬鬆」推論。三份摘要共用來源，不能算三次獨立查證。

## 待決策與驗收

1. **期限**。暫留草稿、復原各 24 小時，分別從建立和確認起算。先量測確認延遲、過期與衝突比例，再決定是否縮短。到期拒絕操作和資料清除分開驗收，現行清理由新草稿觸發。
2. **重複提案**。建議由客戶端為一次送出產生穩定識別碼，重試沿用，另一次明確送出換新。一次回答有多個操作時還要區分項目。於 backend/src/services/domain/goal-drafts.ts 和 migration 驗證同一帳號、同請求、同項目只產一張有效草稿，識別碼相同但內容不同時回報衝突。另測跨帳號隔離及刻意重複。若只用內容雜湊，必須先排除誤合併。
3. **重新整理**。目前票證僅在記憶體，收合視窗能復原，重整後不能從歷史取回。建議提供登入後的待確認清單，重新核對擁有者、期限和版本再簽發票證。測試舊票證失效、切換帳號及兩裝置競爭；不要將明文票證寫入聊天歷史。
4. **共用範圍**。先共用確認、放棄、到期及擁有者規則。0087 仍限定目標操作。待 M1 批次紀錄接入時再決定是否拆出各模組資料與復原快照。驗收需包括批次中途失敗、部分人工修改，以及私人資料是否被不必要地保留。

上述建議尚未實作。下一輪先在 backend/src/routes/__tests__/ai-drafts.test.ts 加入請求重試與刻意重複的成對案例，再以真實模型與跨裝置流程複核。
