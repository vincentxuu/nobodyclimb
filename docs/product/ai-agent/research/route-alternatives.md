# 同一段對話裡再找其他 5.11 路線

2026-12-24 查核，基準為 develop 的 c56ab305。使用者看到一批路線，再問「還有其他 5.11 嗎？」時，如何保留原條件並避免重複？

## 公開證據與採用範圍

- [Mountain Project Route Finder](https://www.mountainproject.com/route-finder?diffMaxaid=75260&diffMaxboulder=20450&diffMaxice=38500&diffMaxmixed=60000&diffMaxrock=6800&diffMinaid=70000&diffMinboulder=20350&diffMinice=30000&diffMinmixed=50000&diffMinrock=6600&is_sport_climb=1&page=9&pitches=1&selectedIds=0&sort1=popularity+desc&sort2=popularity+desc&stars=3.8&type=rock&viewAll=1) 的公開結果頁保留地點、運攀、難度、星等及繩距條件。這支持區分篩選條件和畫面所列結果。頁面沒有提供對話去重演算法的證據。
- [implicit 的 MatrixFactorizationBase.recommend](https://github.com/benfred/implicit/blob/main/implicit/cpu/matrix_factorization_base.py) 把使用者既有項目與指定排除清單分別傳給 topk。採用選取前排除的順序，沿用既有 SQL，不引入 Python 相依套件。查核的是 main 原始碼，未執行該專案。
- [SAPIENT，arXiv 2410.09580v3](https://arxiv.org/html/2410.09580v3) 的狀態轉移依回饋更新候選與已拒絕項目。[EAR](https://arxiv.org/abs/2002.09102) 的摘要描述以拒絕訊號更新模型。換批只代表想看更多，無法據此推斷長期偏好，因此只在本串推薦中暫時排除。

## 決策與邊界

原流程依子級分組後固定取 20 筆，模型沒有選出有效 ID 時，會再列出每組首筆。只改提示詞無法讓第 21 筆進入候選。固定跳過 20 筆又會漏掉前一輪沒展示的 16 筆。

在 backend/src/services/entry.ts 讀取短歷史快取前，交由 orchestrators/route-alternatives.ts 處理可辨識的中文換批追問。core/route-history.ts 依帳號和對話讀回訊息，從已展示的路線網址取得 ID。沿用 TextToSqlService.queryCandidates，在計數和分組前排除已展示與請求提供的完攀 ID。以 recommendation-candidates.ts 分級列出下一批，不再呼叫模型排序。

保留可解析的岩場、區域、地區、YDS 和攀登類型。使用者可明確更換條件。風格等自由文字偏好尚無法保證，回覆會提示。沒有可辨識的路線 ID 或 YDS 時沿用原流程。無持久對話或讀取失敗時只能使用請求附帶的歷史。長對話讀取成本需要在 preview 觀察。

## 整級推薦品質

整級推薦只收明確的整級或 a–d，略過問號、跨級標示及註明「難度未定」「難度評級低於」的資料。一般清單和統計維持原查詢。龍洞原先 131 條中有 3 條標問號、2 條描述指出難度不確定。德芙蘭另有兩條跨級標示。

未指定類型時，先選涵蓋子級最多的攀登類型，同分優先運攀。總數仍計入所有類型，換批後可能改列不同類型。指定傳攀或上方架繩時沿用指定條件。Hybrid 和換批依同批長度、級數比較，缺少長度時不宣稱最長或最短。保留描述與警示，無法由此判定現場安全。Agent 的 search_routes 只能在取回的文件內排序，最終文字仍交給模型。

## 驗證

- 本機 SQLite 測試涵蓋跨 20 條候選、用盡、封閉、完攀、插問、改條件、查詢失敗、重生、同名、不同帳號及對話隔離。測試位於 services/__tests__/route-alternatives.test.ts 與 services/core/__tests__/route-history.test.ts。
- 用 apps/web/src/data/crags 的資料模擬第一輪模型回傳空陣列，再依次問「推薦其他5.11路線」「換一批」，直到用盡。龍洞 126 條 32 批、壽山 34 條 10 批、墾丁 24 條 6 批、關子嶺 10 條 4 批、德芙蘭 14 條 4 批。逐批比對 ID 和岩場，均未重複或跨場。
- 待 preview 實測原對話，檢查 route_alternatives 的 shown_count、remaining、回覆連結及重新載入後的下一批。上述本機資料不能證明該對話原本走哪一條生成流程。
