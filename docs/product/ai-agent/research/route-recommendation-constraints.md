# 路線推薦的篩選與排序

2026-12-23 核對。使用者說「墾丁可以爬什麼 12 的路線」時，若漏掉級數、只給模型最低難度的前 20 筆，就可能得到「最高只有 5.10a」的錯誤結論。

## 取捨與參考

- [Mountain Project Route Finder](https://www.mountainproject.com/route-finder) 區分地區、級數、排序與結果數。[Google 推薦架構](https://developers.google.com/machine-learning/recommendation/overview/types) 分開候選、評分與重排。兩者支持分開設計篩選與排名，沒有證明哪一種排名最適合台灣岩場。
- [OpenBeta 協同過濾教學](https://github.com/OpenBeta/openbeta-tutorials/tree/main/climb-recommendation-system) 使用 Red Rocks 的評分資料。站內互動彙總尚無重複支持的共同完攀配對，先做可重播的內容與難度排序。未引入範例程式、資料或模型。
- [OpenBeta 描述搜尋實驗](https://openbeta.substack.com/p/using-ai-to-analyze-climbing-route) 提醒描述不完整的限制。第一版優先選有名稱、描述的候選，無法保證所有風格偏好都有資料支持。

## 實作與驗收

1. SQL 與向量檢索共用 core/yds-filter.ts 的目標級數。數量、長度、日期和能力背景不能直接當成指定級數。多岩場、排除特定級數與多輪修正仍需獨立評測。
2. TextToSqlService.queryCandidates 依發布狀態、地點、類型、難度與既有封閉規則過濾。domain/candidate-ranking.ts 在截取前計數，依難度分層取 20 筆。若難度種類超過 20，仍不保證每級都有代表。
3. Pipeline 和 AI Graph 共用 orchestrators/recommendation-candidates.ts。空候選與 SQL 故障回傳不同訊息。指定難度的 hybrid 推薦等候模型選出 ID，依資料列提供名稱、級數、描述與來源。未知 ID 不顯示，無有效 ID 時回傳候選。此流程會延後首段文字。其他問答及 Agent 工具的最終自由文字不受這道 ID 驗證保證。
4. 在 backend 跑 vitest run。candidate-ranking.test.ts 以原始問題、固定的 Clef 分類、真正的 SQLite 與模擬的錯誤模型回覆驗證兩條流程。另將程式產生的候選 SQL 包在唯讀彙總查詢，正式 D1 命中 34 條，20 條具名候選涵蓋 5.12a 至 5.12d 各 5 條。這只驗證查詢，尚待部署後重播實際模型與 SSE。
5. 上線前確認實際模型的 selection_fallback 比例與首段延遲，檢查無符合條件、無法查詢、混入其他級數、同名或未命名路線的來源連結。若回退率高或候選風格不合，需調整選擇提示或排名並和本版比較。未新增追蹤、資料表或變更 PRD。
