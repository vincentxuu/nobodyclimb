# 後台網站流量報表設定

後台 `/admin/site-analytics`（側欄「網站流量」）彙整四個工具的流量數字與熱門頁面，資料來自 backend `GET /api/v1/admin/site-analytics?days=7|30|90`。

## 前台收集與後台拉數字是兩件事

- **前台收集**：`apps/web/src/components/shared/analytics.tsx`，由 build 時的 `NEXT_PUBLIC_ENABLE_ANALYTICS`、`NEXT_PUBLIC_GA_ID`、`NEXT_PUBLIC_CLARITY_ID`、`NEXT_PUBLIC_POSTHOG_*` 決定（GitHub secrets，見 `.github/workflows/deploy.yml`），只在正式網域載入。Cloudflare Web Analytics 由 Cloudflare 邊緣注入，不在程式裡。
- **後台拉數字**：backend 用下表的 var 與 secret 向各工具 API 查詢。缺什麼，後台頁面的工具卡就列出名稱；不回傳任何值。

## 運作方式

- Cloudflare、GA4、PostHog：後台開頁時即時查詢，結果存 `CACHE` KV（key 前綴 `site-analytics:cache:v1:`）1 小時。一個工具失敗只影響自己那張卡。
- Clarity：Data Export API 一個專案一天只給 10 次，資料列沒有日期，所以由每日 cron（`0 16 * * *`，台灣 00:00）拉一次前 24 小時的資料，以台灣日期存成快照（`site-analytics:clarity:day:<日期>`，保留 400 天）。後台只讀快照，設定後隔天才有第一筆。
- 區間以 UTC 日期計算；Clarity 快照以台灣日期為 key，兩者差 8 小時。

## 設定步驟

非機密 ID 放 `backend/wrangler.toml` 的 `[env.production.vars]`；憑證一律 `wrangler secret put <名稱> --env production`，不寫進任何檔案。本機開發放 `backend/.dev.vars`（不 commit）。

### Cloudflare Web Analytics

1. 沿用 Analytics Engine 查詢已在用的 `CLOUDFLARE_ACCOUNT_ID` 與 `CLOUDFLARE_API_TOKEN`；token 要有 **Account Analytics: Read**（Analytics Engine SQL API 也需要同一個權限）。
2. 取得 site tag：`GET /accounts/{account_id}/rum/site_info/list` 找 nobodyclimb.cc 那筆的 `site_tag`（不是頁面 beacon 的 token）→ `CF_WEB_ANALYTICS_SITE_TAG`。

### Google Analytics 4

1. GA 管理 → 資源設定的資源 ID（純數字）→ `GA_PROPERTY_ID`。
2. Google Cloud Console 建專案 → 啟用 **Google Analytics Data API** → 建 service account → 新增 JSON 金鑰。
3. GA 管理 → 資源存取權管理，把 service account 的 email 加成「檢視者」。
4. `wrangler secret put GA_SERVICE_ACCOUNT_JSON --env production < key.json`，存完刪掉本機 key.json。

### PostHog

1. Project settings 的 Project ID（數字）→ `POSTHOG_PROJECT_ID`。
2. App 網域 → `POSTHOG_API_HOST`（US `https://us.posthog.com`、EU `https://eu.posthog.com`；與前台的 ingest 網域 `*.i.posthog.com` 不同）。
3. 個人設定 → Personal API keys 建一把只給 **Query: Read** 的 key → `wrangler secret put POSTHOG_PERSONAL_API_KEY --env production`。

### Microsoft Clarity

1. Settings → Data Export → Generate new API token（只有專案管理員能產）→ `wrangler secret put CLARITY_API_TOKEN --env production`。
2. （選填）Settings → Overview 的 Project ID → `CLARITY_PROJECT_ID`，後台「開啟後台」連結會直接連到該專案。

## 變數總表

| 名稱 | 種類 | 用途 |
|---|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | secret（既有） | GraphQL 帳號 |
| `CLOUDFLARE_API_TOKEN` | secret（既有） | GraphQL 憑證 |
| `CF_WEB_ANALYTICS_SITE_TAG` | var | Web Analytics 網站 |
| `GA_PROPERTY_ID` | var | Data API 資源 ID |
| `GA_SERVICE_ACCOUNT_JSON` | secret | Data API 憑證 |
| `POSTHOG_PROJECT_ID` | var | Query API 專案 |
| `POSTHOG_API_HOST` | var | Query API 網域 |
| `POSTHOG_PERSONAL_API_KEY` | secret | Query API 憑證 |
| `CLARITY_PROJECT_ID` | var（選填） | 後台連結 |
| `CLARITY_API_TOKEN` | secret | 每日快照 |
