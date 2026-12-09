## 1. 資料庫

- [x] 1.1 檢查現有 migration 最大編號（歷史上有重複編號），新增 migration：`crags` 加 `tide_location_id TEXT`
- [x] 1.2 同一個 migration 設定龍洞 `N00400`、墾丁 `N01100`
- [x] 1.3 同步修改 `backend/src/db/schema.sql`
- [x] 1.4 `apps/web/src/data/crags/longdong.json`、`kenting.json` 加上 `tideLocationId`，`scripts/crag-data` 的 JSON → DB 遷移帶入此欄位

## 2. 後端

- [x] 2.1 新增 `backend/src/services/domain/tide.ts`：呼叫 CWA F-A0021-001（以 LocationId 查詢），解析成每天的乾潮、滿潮時間、潮高（相對當地平均海平面）與潮差等級
- [x] 2.2 用 KV（`env.CACHE`）依預報點快取 6 小時，失敗結果不快取
- [x] 2.3 新增 `GET /crags/:id/tides`（Zod validator + OpenAPI 描述），回應走既有信封；沒有預報點時 `data: null`
- [x] 2.4 單元測試：以 CWA 文件的範例回應測試解析邏輯（含一天只有一次乾滿潮的情況）

## 3. 共用型別

- [x] 3.1 `packages/types` 新增潮汐回應型別，rebuild packages

## 4. 前端：潮汐

- [x] 4.1 `apps/web/src/lib/api/services.ts` 新增潮汐 API，`apps/web/src/hooks/api/` 新增 TanStack Query hook
- [x] 4.2 新增潮汐元件：依日期列出乾潮、滿潮時間與潮高、潮差等級、預報點名稱、預報值註記；載入失敗時不顯示
- [x] 4.3 掛到 `CragDetailClient.tsx` 天氣預報區塊下方

## 5. 前端：日出日落

- [x] 5.1 自行實作太陽位置公式（不新增依賴，見 design.md）
- [x] 5.2 新增 `packages/utils/src/sun-times.ts`（web 與 mobile 共用）：依經緯度與台灣日期回傳日出、日落、民用曙暮光結束時間
- [x] 5.3 單元測試：與 CWA A-B0062-001 的新北市、屏東縣官方值比對，誤差不超過 3 分鐘
- [x] 5.4 新增日出日落元件，掛到岩場頁

## 6. Mobile

- [x] 6.1 `apps/mobile` 新增 `useCragTides` hook
- [x] 6.2 新增 `SunTimesCard`、`TideCard`（繁中、使用 `@nobodyclimb/constants` tokens），掛到岩場頁天氣預報下方
- [x] 6.3 台灣時間格式化單元測試（與手機時區無關）
- [ ] 6.4 在實機或模擬器確認畫面

## 7. 多語系與驗證

- [x] 7.1 五種語系的介面文字（zh、en、ja、ko 手動，zh-CN 用 `pnpm i18n:zh-cn` 產生）
- [x] 7.2 `pnpm i18n:check`、typecheck、lint、測試
- [x] 7.3 本機瀏覽器確認龍洞、墾丁、關子嶺在五種語系的顯示
- [ ] 7.4 部署 preview 後實際打 CWA API，確認潮汐資料與 CWA 網站一致
