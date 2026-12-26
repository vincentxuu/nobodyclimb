## ADDED Requirements

### Requirement: 岩場潮汐預報點設定

每個岩場 SHALL 可以設定一個 CWA 潮汐預報點代碼（`tide_location_id`）。沒有設定預報點的岩場 SHALL NOT 顯示潮汐資訊。

#### Scenario: 海岸岩場有預報點
- **WHEN** 使用者打開龍洞的岩場頁
- **THEN** 頁面顯示潮汐區塊，資料來自預報點 `N00400`（潛點龍洞南口水域 C 區）

#### Scenario: 內陸岩場沒有預報點
- **WHEN** 使用者打開關子嶺的岩場頁
- **THEN** 頁面不顯示潮汐區塊

### Requirement: 潮汐預報 API

後端 SHALL 提供 `GET /crags/:id/tides`，回傳該岩場預報點今天起 3 天的潮汐預報。每天的資料 MUST 包含日期、潮差等級（大／中／小潮），以及每次乾潮、滿潮的時間（台灣時間）與潮高（公分，相對當地平均海平面）。回應 MUST 使用既有的 API 回應信封，並包含預報點名稱。

#### Scenario: 有預報點的岩場
- **WHEN** 呼叫 `GET /crags/longdong/tides`
- **THEN** 回應 `success: true`，`data` 包含預報點名稱與 3 天的乾潮、滿潮時間及潮高

#### Scenario: 沒有預報點的岩場
- **WHEN** 呼叫 `GET /crags/guanziling/tides`
- **THEN** 回應 `success: true`，`data` 為 `null`

#### Scenario: 岩場不存在
- **WHEN** 呼叫 `GET /crags/not-exist/tides`
- **THEN** 回應 HTTP 404

#### Scenario: CWA 服務失敗
- **WHEN** CWA API 逾時或回傳錯誤
- **THEN** 回應 `success: false` 與錯誤訊息，且不快取這次的失敗結果

### Requirement: 潮汐預報快取

後端 SHALL 依預報點快取 CWA 潮汐資料至少 6 小時，同一個預報點在快取期間內 SHALL NOT 重複呼叫 CWA API。

#### Scenario: 快取命中
- **WHEN** 6 小時內第二次呼叫 `GET /crags/longdong/tides`
- **THEN** 後端回傳快取的資料，不呼叫 CWA API

### Requirement: 岩場頁潮汐區塊

岩場頁的潮汐區塊 SHALL 依日期列出乾潮、滿潮時間與潮高，標示潮差等級，並顯示預報點名稱。區塊 MUST 註明資料為預報值、實際潮位可能因天氣不同。時間 SHALL 以台灣時間顯示並標示時區。區塊文字 MUST 支援 zh、zh-CN、en、ja、ko 五種語系，非繁中語系 SHALL NOT 顯示 CWA 回傳的中文字串（例如「乾潮」「滿潮」「大」）。

#### Scenario: 英文頁顯示潮汐
- **WHEN** 使用者以英文打開龍洞的岩場頁
- **THEN** 潮汐區塊以英文顯示 Low tide／High tide、時間與潮高，不出現中文

#### Scenario: 潮汐資料載入失敗
- **WHEN** 潮汐 API 回傳錯誤
- **THEN** 潮汐區塊不顯示，頁面其他內容正常顯示
