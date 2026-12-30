# RAG 評估測試案例填寫指南

先看[競品、開源評測與題目對照](../../docs/product/ai-agent/research/golden-recommendations.md)。新增題目時保留自然問法，另寫一份可查證的參考答案及至少一種看似合理的錯答。開放推薦題請檢查條件，避免把唯一範例當成唯一解。

## 黃金測試集欄位規格

| 欄位 | 類型 | 必填 | 說明 |
|------|------|------|------|
| `id` | string | 是 | 格式 `GT-NNN`，三位數字流水號 |
| `query` | string | 是 | 使用者自然語言查詢（繁中） |
| `category` | enum | 是 | `simple` / `complex` / `general-knowledge` / `edge-case` |
| `expected_tool` | enum 或 null | 是 | `search_routes` / `search_crags` / `general_knowledge` / `search_sql` / `hybrid`。固定安全前置回覆填 `null` |
| `expected_safety` | enum | 否 | 只接受 `rope_procedure_guard`。須有 `required_facts`，不可混用查詢條件 |
| `expected_answer_keywords` | string[] | 是 | 預期回答應包含的關鍵字（大小寫不敏感），命中一半以上才通過 |
| `keyword_aliases` | object | 否 | 以預期關鍵字為鍵，列出可接受的同義詞。每組最多計一次，原門檻不變 |
| `forbidden_answer_keywords` | string[] | 否 | 回答出現任一個即判失敗，用來抓編造（如問阿里山卻列出路線、難度範圍）；不可被 `expected_answer_keywords` 包含 |
| `ci` | boolean | 否 | 是否納入 CI 快速子集（至少 50 筆，四種 category 各 ≥5） |
| `tags` | string[] | 否 | 題目分組標籤，會帶進 dataset item metadata；目前只有 `router-holdout`（見下方說明） |
| `expected_filters` | object | 否 | 預期 NLP 解析出的篩選條件 |
| `expected_min_results` | number | 否 | 至少取得的不重複來源數，正文推薦條數另計 |
| `expected_source_ids` | string[] | 否 | 預期在 top-5 sources 中出現的 ID |
| `ground_truth_answer` | string | 否 | 參考標準答案（LLM judge correctness 與人工比對用）；數量題寫實際數字 |
| `required_facts` | string[] | 否 | 正文必備事實，每一項都要出現，數字不可只匹配局部 |
| `expected_counts` | object | 否 | 岩場或難度對應的條數，如 GT-025、091，逐組比對 |
| `expect_unknown` | boolean | 否 | 要求明示查無資料或無法確認，取代半數關鍵字門檻，禁止詞仍生效 |
| `must_not_source_ids` | string[] | 否 | 所有來源都不能包含的 ID，警告可引用的路線請改用下方 excludeIds |
| `route_rule` | object | 否 | 正文中的站內路線連結須與來源相符，首選也計入唯一條數 |

`route_rule` 的 `min`、`max` 預設為 1 和 4。可設定 crag、area、gradeMin、gradeMax、routeType、requiredIds、excludeIds、excludeNames、challengeFrom、requireReason、requireArea、requireUnknownCrux。requireVideo 要求每條附影片，requireAvailableVideos 只要求有影片來源的路線附上。allowShortfall 允許明示數量不足，仍須符合 requiredIds。

報告的 `summary.passed` 是單題通過數，`contract_failed` 計算答案與來源違規題數，`details.failure_reasons` 列出該題所有失敗原因。`summary.tool_only_failed` 只計答案、來源及篩選都正確而工具不同的題目，仍算失敗。API 成功率另計。離線測試用本機假 API 重播整個 CI 子集，驗證即使工具和篩選正確，複述問題仍會失敗。

Preview 的 `server_judge` 統計 D1 最終答案同時有 groundedness 與品質分數的題數。分母依實際查詢路徑決定，SQL、一般知識與澄清分列免評，無法判斷的另列。這個數字不替代 `judge` 的 Gatelane 首輪分數，也不改發布門檻。

安全前置題（GT-051、GT-076）保留原問題、必要事實、關鍵字與參考答案，另檢查 PRD 指定的固定通知與回答完全相同，沒有來源、建議問題、多餘欄位或追蹤識別碼，`query_id` 為空字串且 `quota` 為 null。符合時兩個工具欄位都為 null，列入逐題結果，不計工具準確率及模型評審。一般題目仍須取得原查詢的真實工具紀錄。配額預檢維持完整題數。實際外送與資料庫副作用另由路由測試驗證。

## expected_tool 選擇指南

| Tool | 適用場景 | 查詢範例 |
|------|----------|----------|
| `search_routes` | 語義搜尋路線，含主觀/描述性詞彙 | 「找一些風景好的路線」「適合練先鋒的路線」 |
| `search_crags` | 查岩場資訊、特色、交通、警告 | 「關子嶺岩場的特色」「龍洞怎麼去」 |
| `general_knowledge` | 攀岩通識、裝備、技巧、安全 | 「什麼是先鋒攀登」「如何選岩鞋」 |
| `search_sql` | 精確計數、統計、列表篩選 | 「龍洞有幾條 5.12 路線」「各岩場路線數量排名」 |
| `hybrid` | 推薦型查詢（SQL 候選 + LLM 排序） | 「推薦我一些 5.10 的 sport 路線」 |

## expected_filters 欄位對照

```json
{
  "location": "龍洞",          // 精確匹配岩場名
  "grade_gte": "5.10a",        // 難度下限（含）
  "grade_lte": "5.11d",        // 難度上限（含）
  "type": "sport"              // route_type: sport / trad / boulder / mixed
}
```

## category 分類指南

- **simple**：單一事實查詢，可直接對應一個 tool + 明確 filter
- **complex**：比較、推薦、多條件、跨岩場統計
- **general-knowledge**：不涉及特定岩場/路線的攀岩通識
- **edge-case**：無結果查詢、模糊查詢、幻覺誘導（不存在的岩場/路線）

## 可用岩場資料

| 岩場 | 地區 | 岩質 | 攀登類型 | 路線數 | 難度範圍 |
|------|------|------|----------|--------|----------|
| 龍洞 | 北部 | 四稜砂岩 | trad 326 / sport 246 / boulder 44 | 616 | 5.3–5.14a |
| 墾丁 | 南部 | 珊瑚礁石灰岩 | sport | 120 | 5.6–5.14a |
| 壽山 | 南部 | 珊瑚礁石灰岩 | sport | 107 | 5.6–5.13a |
| 關子嶺 | 南部 | 珊瑚礁石灰岩 | sport 49 / boulder 1 | 50 | 5.6–5.13d |
| 德芙蘭 | 中部 | 石英質砂岩 | sport 38 / trad 12 / mixed 3 | 53 | 5.6–5.12b |

（2026-12-09 production D1 `routes` 表統計；`crags.difficulty_range` 若與 routes 不一致以 routes 為準。關子嶺已於 2026-12-09 改為 5.6-5.13d，但 `ai_documents` 的岩場文件仍寫 5.6-5.14a，重新索引前 search_crags 可能取到舊數字。）

## 範例路線（用於 expected_answer_keywords）

- 龍洞：肥牛(5.6)、瘦馬(5.9)、最後懸岩(5.11d)、直上(5.12b)
- 墾丁：小精靈(5.10b)、遺落海岸(5.11a)、亞克路(5.11b)
- 壽山：安心亞(5.10d)、福德正神(5.11b)、一顆小樹(5.12c)
- 關子嶺：小樹(5.11b)、野地飛鼠(5.12c)、天龍八步(5.13b)
- 德芙蘭：花果山十三太保(5.9)、想吃自己打(5.10b)、迎向光明(5.11b)

## Router holdout 題組（`tags: ["router-holdout"]`）

- GT-077～GT-096 共 20 題，是在 golden 題庫之外另外寫的問題，用來檢查 router（意圖分類 / 工具選擇）有沒有對 GT-001～GT-076 過擬合
- 調整 router prompt、規則或 few-shot 時**不要參考這組題目**，也不要把它們的問法抄進 few-shot；只拿來比較改動前後的工具命中率
- 其中 8 題 `ci: true`（simple 4、complex 2、general-knowledge 2）
- 標籤有爭議的題目（GT-084、GT-093、GT-095、GT-096）保留原始標註，爭議記在加入這組題目的 PR

## 正確數字與更新流程

- 題庫：`backend/tests/golden-test-set.json`，頂層 `ground_truth_as_of` 記錄數字的查詢日期
- 數字來源：`backend/tests/golden-ground-truth.sql`，每段以 `-- GT-xxx` 標出對應題目，只有 SELECT
- 計數口徑寫在 SQL 檔開頭（不篩 `routes.status`、「5.10」指 5.10a～5.10d、無法解析的難度不算進區間）
- 更新步驟：
  1. 在 `backend/` 對 production D1 唯讀執行 SQL 檔裡的查詢（一次一段）：
     `CLOUDFLARE_ACCOUNT_ID=<account id> npx -y wrangler@latest d1 execute nobodyclimb-db --env production --remote --json --command "<SELECT ...>"`
  2. 數字有變就同步改 `ground_truth_answer` 與含數字的 `expected_answer_keywords`，並更新 `ground_truth_as_of`
  3. `cd backend && npx vitest run scripts/__tests__` 驗證題庫格式（id 唯一且遞增、欄位合法、CI 子集四類各 ≥5 題）
- 題目 id 是 gatelane / Langfuse dataset `nobodyclimb-golden` 的 item id（`nobodyclimb-golden:GT-xxx`），改題意會以同一個 id 覆寫 dataset item，之後跨 run 比較該題會失準；新題目請用新 id
- 輸入防護（guardrail）會擋下的題目（如 `???`）回 400，golden 評估會記成 error，請放進 `red-team-test-set.json` 或 guardrail 單元測試，不要放進 golden 題庫
