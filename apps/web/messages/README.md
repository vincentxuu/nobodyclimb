# i18n 訊息檔

訊息依**模組**拆成多個檔案，例如：

```
messages/
  zh/
    common.json      # Common
    chrome.json      # Navbar, Footer, LocaleSwitcher, MobileMenu, UserMenu
    crag.json        # CragPage, CragData, CragFaq, TrafficCameras
    ...
    index.ts         # 由 split-messages.mjs 產生，合併上面所有模組檔
  en/ ...
  ja/ ...
```

- 每個 JSON 檔的**頂層 key = namespace**（如 `CragPage`）。
- 模組 ↔ namespace 對應表在 `scripts/i18n/modules.mjs`（目前 16 個模組）。
- `index.ts` 會把同語系所有模組檔合併回一個物件，runtime 行為與舊的單一大檔完全等價。
- 命名已收斂（P4）：`Home`→`HomePage`、`GalleryPage`→`GalleryUI`、`StoryPage`→`StoryDetail`、`AuthPage`→`UserMenu`、`ProfilePagesMisc`→`ProfilePage`；catch-all 的 `LibMisc`/`BiographyMisc` 已分派、`misc` 模組移除。詳見 `docs/tech-debt/i18n-audit.md` 第六節。

## 新增 / 修改譯文

1. 在對應模組的 `zh` / `en` / `ja` / `ko` 語系檔都加上同一個 key，再跑 `pnpm i18n:zh-cn` 產生簡中（`zh-CN` 不手動改）。
2. 若是全新的 namespace，把它補進 `scripts/i18n/modules.mjs` 對應模組的陣列。
3. 跑 `pnpm i18n:check` 驗證（CI 也會跑）。

## 相關指令

```bash
pnpm i18n:check   # 下面三支一起跑（CI 也會跑）
pnpm i18n:hardcoded            # 只跑寫死中文檢查
node scripts/i18n/check-hardcoded.mjs --list     # 列出所有寫死中文（含基準內的）
node scripts/i18n/check-hardcoded.mjs --update   # 修掉既有違規後收緊基準
pnpm i18n:smoke https://preview.nobodyclimb.cc   # 檢查已部署站台的英文頁有沒有漏出中文
pnpm i18n:emit    # 重新產生 src/i18n/client-namespaces.ts
```

## 自動檢查涵蓋範圍

| 檢查 | 腳本 | 失敗條件 |
|------|------|---------|
| key 對齊 / 模組對應 | `check-i18n.mjs` 1–3 | 各語系 key 不一致、模組檔與 `modules.mjs` 不符 |
| 譯文品質 | `check-i18n.mjs` 5 | ICU 語法錯、譯文用了 zh 沒有的 `{參數}`／`<標籤>`、空字串、en / ko 含漢字（例外：`EN_CJK_ALLOWED`、`EMPTY_ALLOWED`）；少用參數只提醒 |
| 寫死中文 | `check-hardcoded.mjs` | 使用者端 `.tsx` 的 JSX 文字、JSX 屬性、JSX 表達式字串、`toast`/`alert`/`confirm` 參數含中文，且超出 `hardcoded-baseline.json` |
| route 接線 | `analyze-namespaces.mjs verify` | 有 route 沒包 `RouteMessages`、對應表過期 |
| 站內連結 | `scripts/check-conventions.sh` 規則 3 | 新增 `import … from 'next/link'` |
| 簡中同步 | `gen-zh-cn.mjs --check` | `zh-CN` 與繁中轉換結果不一致（改了繁中沒重跑 `pnpm i18n:zh-cn`） |
| 部署後冒煙 | `smoke-locales.mjs`（`deploy.yml` 部署後自動跑） | en / ko 列表頁出現漢字、zh-CN 列表頁出現繁體，或頁面非 200 |

**部署後冒煙在 CI 全部回 403 時**，工作流程只給警告，無法判定翻譯是否通過。請保留 Ray ID 並對照 Cloudflare Security Events。若來源為 Bot Fight Mode，WAF 自訂 Skip 規則無效，參考 [Cloudflare 說明](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/#limitations)。

從可信工作站的專案根目錄跑 `bash scripts/release/verify-preview.sh`，核對 Preview 33 個頁面的 HTML、語系與漏翻，以及 API health。嚴格模式遇到 challenge、轉址、錯誤語系或無法取得頁面會以 2 結束，漏翻以 1 結束。此結果與 Actions 分開記錄。

另需驗證 Golden 時，在可信環境設定 Preview 專用的 `EVAL_EMAIL`、`EVAL_PASSWORD`，再執行 `bash scripts/release/verify-preview.sh --golden`。這會送出真實評測請求並消耗配額，報告存於本機暫存目錄。缺少登入資訊或未跑完以 2 結束，完成但未達品質門檻以 1 結束。

寫死中文檢查不看後台（`/admin/`、`Admin*.tsx`），後台只給管理員用，刻意不做 i18n。
不是 UI 文字的中文（資料值、比對用）在該行或上一行加 `// i18n-ignore`。

## Client payload（P3）

只有該 route client 元件實際用到的 namespace 會送到瀏覽器，清單由
`scripts/i18n/analyze-namespaces.mjs` 靜態分析產生（`src/i18n/client-namespaces.ts`）。
新 route 若沒有自己的 `layout.tsx`，要新增一個並用 `<RouteMessages route="...">` 包住 children。

詳見 `docs/tech-debt/i18n-audit.md`。
