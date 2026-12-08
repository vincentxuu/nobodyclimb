<!-- release-pr：由 prepare-release workflow 產生（scripts/release/release.mjs pr-body），auto-pr-description 不會覆寫這段 -->
## 發布 {{VERSION}}

上一版：{{PREVIOUS}}　流程說明：[docs/release-process.md](https://github.com/vincentxuu/nobodyclimb/blob/develop/docs/release-process.md)

### 這版內容（CHANGELOG）

{{NOTES}}

### D1 migration

新增或修改的 migration：

{{MIGRATIONS}}

需要人看的語句：

{{DESTRUCTIVE}}

### 發布閘門（merge 前全部打勾）

- [ ] CI Quality Gate 全綠（lint / typecheck / test）
- [ ] preview 已部署 develop 最新 commit（Deploy API 的 develop run 成功）
- [ ] golden 評估閘門通過：gatelane run `{{VERSION}}` 對比上一版 `{{PREVIOUS}}`，平均分數與 judge 分數沒有退步、沒有新的幻覺題（見下方 bot 留言）
- [ ] 若閘門未通過但仍要發：在此說明原因並取得另一人同意：
- [ ] migration 已讀過：只用擴充式變更（加表／加欄位）；`DROP`／`RENAME` 已拆到下一版；沒有覆寫 production `ai_config` 的語句，或已確認要覆寫
- [ ] 這版有沒有同時要改 production `ai_config`（模型、prompt、門檻）？有的話已先跑 `ai-config.mjs snapshot --env production --label before-{{VERSION}}`
- [ ] 記下 merge 前的 D1 bookmark：`npx wrangler d1 time-travel info nobodyclimb-db --env production`（在 backend/ 執行）：

### merge 後（發布者負責）

- [ ] Release workflow 建好 tag 與 GitHub Release
- [ ] production 冒煙測試通過（health、/ai/ask 範例、gatelane 有 judge 分數）
- [ ] 有改 `ai_config`：改完再快照一次，把 `ai-config.mjs diff` 的結果貼到 Release 說明或 CHANGELOG
- [ ] 30 分鐘內看一次 Sentry 錯誤數與 gatelane 的 production 分數
