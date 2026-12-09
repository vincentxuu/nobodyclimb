---
name: add-db-migration
description: 改 D1 資料庫結構（加表、加欄位、改 index）的標準步驟。schema.sql 與 migrations 必須同步修改，編號有重複陷阱
---

# 新增 D1 Database Migration

D1 = Cloudflare 的 SQLite。本 repo 有**兩套並存、不會自動同步**的 DB 定義：

1. `backend/src/db/schema.sql` — 全量快照（`CREATE TABLE IF NOT EXISTS`），供全新環境
2. `backend/migrations/NNNN_*.sql` — 增量 delta，供既有 DB 逐步升級

**任何結構變更必須兩處都改**，只改一處就是不完整的變更。

## 步驟

### 1. 決定 migration 編號（必做，有重複編號的歷史事故）

```bash
ls backend/migrations/ | grep -E '^[0-9]{4}_' | sort | tail -3
```

取最大編號 +1，4 位數零填充。命名：`NNNN_snake_case_description.sql`。
注意：歷史上出現過兩個 0071——所以**一定要先列出現有檔案確認**,不要憑記憶。

### 2. 寫 migration 檔 `backend/migrations/NNNN_xxx.sql`

- SQLite 語法。加欄位用 `ALTER TABLE x ADD COLUMN ...`（SQLite 的 ALTER 能力有限：
  不能 DROP COLUMN（舊版）、不能改型別——需要時用「建新表→搬資料→改名」模式，
  參考既有 migration 檔的做法）。
- 慣例：table 複數、欄位 snake_case、boolean INTEGER 0/1、
  timestamp `TEXT DEFAULT (datetime('now'))`、enum 用 `CHECK (col IN (...))`、
  owned child 加 `ON DELETE CASCADE`、PK 是 `TEXT PRIMARY KEY`（app 端產 id）。

### 3. 同步改 `backend/src/db/schema.sql`

schema.sql 由 `backend/scripts/dump-schema.mjs` 從 preview 的 `sqlite_master` 產生
（曾長期手寫未同步，落後幾十張表）。兩種做法擇一：

- migration 套用到 preview 後，在 `backend/` 執行 `node scripts/dump-schema.mjs` 重新產生（建議）
- 還沒套用到 preview 時，手動把變更反映到快照（新表加整段 `CREATE TABLE IF NOT EXISTS`；
  加欄位則改該表的 CREATE 定義），之後再用腳本產生覆蓋

### 4. 本機套用與驗證

```bash
cd backend
pnpm db:migrate                      # 用 schema.sql 重建本機 DB（--local）
npx wrangler d1 execute nobodyclimb-db --local --file=./migrations/NNNN_xxx.sql
```

驗證 SQL 語法沒錯、與 schema.sql 不衝突（在已套用 schema.sql 的 DB 上跑增量，
重複建立會報錯的語句要處理成 IF NOT EXISTS 或確認欄位不存在）。

### 5. 遠端套用：由 CI 自動執行，不要手動套用

`.github/workflows/deploy-api.yml` 在 push 到 `develop` 時對 preview、push 到 `main` 時對 production
執行 `wrangler d1 migrations apply`，依 `d1_migrations` 表的紀錄只跑尚未套用的 migration。
所以 **PR 合併、部署時就會自動套用**，不需要也不應該手動套用。

**不要用 `wrangler d1 execute --remote --file=migrations/NNNN_xxx.sql` 套用 migration**：
這不會寫入 `d1_migrations`，CI 之後會再跑一次；`ALTER TABLE ... ADD COLUMN` 這類不可重複執行的語句
會失敗，導致部署中斷。真的需要提前在 preview 驗證時，改用
`wrangler d1 migrations apply nobodyclimb-db-preview --remote --env preview`（會寫入紀錄），
而且仍須使用者明確同意。

## 陷阱

- `backend/package.json` 的 `db:migrate` / `db:migrate:remote` 跑的是 **schema.sql**，
  不是 numbered migrations。numbered migrations 由 CI 的 `wrangler d1 migrations apply` 套用（見步驟 5）。
- migration 會被 CI 自動執行，請盡量寫成可重複執行（`IF NOT EXISTS`）；`ADD COLUMN` 無法加
  `IF NOT EXISTS`，所以絕不能用 `d1 execute --file` 先手動套用。
- `scripts/crag-data/backup-d1-sql.sh` 的備份會連同 `d1_migrations` 一起還原；用備份重建的資料庫
  不會重跑 migration（曾因此遺失索引，見 migration 0085）。
- 另有舊目錄 `backend/src/db/migrations/`（少數 npm scripts 指向它）——新 migration
  一律放 `backend/migrations/`，不要放舊目錄。
- 資料搬移類 migration（UPDATE/INSERT SELECT）先在 --local 測過再進 PR。
- 改了 schema 之後，對應的 TypeScript 型別（`packages/types`）與 Zod schema
  （route 檔或 `packages/schemas`）通常也要改，檢查一遍。
