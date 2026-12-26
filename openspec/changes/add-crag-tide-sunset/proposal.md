## Why

龍洞、墾丁是海岸岩場，部分岩區的接近路線退潮才走得過去、漲潮會被淹沒，攀岩者出發前需要知道當天的乾潮、滿潮時間。所有岩場也都需要知道日落時間，才能估算下攀、撤退的時間。目前岩場頁只有天氣預報，這兩項資訊要另外查。

## What Changes

- 岩場頁新增「潮汐」區塊：顯示今天起 3 天的乾潮、滿潮時間與潮高，資料來自中央氣象署開放資料「潮汐預報－未來 1 個月潮汐預報」（F-A0021-001）
- 只有設定了潮汐預報點的岩場才顯示潮汐區塊（初期：龍洞、墾丁）；內陸岩場不顯示
- 後端新增 `GET /crags/:id/tides`，以岩場對應的 CWA 預報點查詢，回應快取以減少對 CWA 的請求
- `crags` 表新增 `tide_location_id` 欄位（nullable），存 CWA 潮汐預報點代碼；需同步修改 `schema.sql` 與新增 migration
- 岩場頁新增「日出日落」資訊：依岩場經緯度計算日出、日落與民用曙暮光結束時間（天黑前還能看清楚路的時間），所有岩場都顯示
- 日出日落在前端以公開的太陽位置公式計算，不需要 API、不新增依賴，也不需要翻譯資料內容
- 潮汐與日出日落的介面文字加入五種語系（zh、zh-CN、en、ja、ko）

## Capabilities

### New Capabilities
- `crag-tide-forecast`：岩場潮汐預報的資料來源、預報點對應、API 與顯示規則
- `crag-sun-times`：岩場日出、日落、民用曙暮光時間的計算與顯示規則

### Modified Capabilities
（無）

## Impact

- **資料庫**：`crags` 新增 `tide_location_id`（`backend/src/db/schema.sql` + 新 migration）；龍洞設為 `N00400`（潛點龍洞南口水域 C 區），墾丁設為 `N01100`（潛點船帆石）
- **後端**：`backend/src/routes/crags.ts`（新 endpoint）、`backend/src/services/domain/`（新 tide service）、OpenAPI 描述；沿用既有的 `CWA_API_KEY`
- **前端**：`apps/web/src/app/[locale]/crag/[id]/CragDetailClient.tsx`、新的潮汐與日出日落元件、`apps/web/src/hooks/api/` 新 hook、`apps/web/messages/*`
- **共用型別**：`packages/types` 新增潮汐回應型別（apps 吃 dist，需 rebuild）
- **依賴**：不新增（原本規劃用 `suncalc`，實作時改為自行實作公式，見 design.md）
- **mobile**：岩場頁同樣加上潮汐與日出日落卡片（`apps/mobile/app/crag/[id]/index.tsx`、`src/components/crag/`、`useCragTides` hook）；mobile 沒有多語系，文字為繁中
- **共用程式碼**：日出日落計算放在 `packages/utils`（`getSunTimes`、`taipeiDateString`），web 與 mobile 共用；mobile 新增依賴 `@nobodyclimb/utils`
