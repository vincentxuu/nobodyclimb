# 發布流程（Release Process）

> 適用：web（`apps/web`）、API（`backend`）、production D1 與 `ai_config`。mobile app 走 EAS，版本號另計，不在本文範圍。
> 目標：1–2 人維護也做得到，能自動的都交給 workflow；每次上線都有版本號、評估結果與回滾方法。

## 總覽

```
feature/* ──PR──▶ develop ──push──▶ preview 部署（api-preview / preview web）
                     │
                     │ Actions ▶ Prepare Release（手動觸發）
                     │   1. 算版本號 vYYYY.M.N，bump package.json，CHANGELOG Unreleased → 版本段落
                     │   2. 開／更新 develop → main 的發布 PR（含 checklist、migration 檢查）
                     │   3. 發布閘門：preview 跑 golden 評估，gatelane run = 版本號，對比上一版，結果留言到 PR
                     ▼
                  發布 PR（人工確認 checklist 後 merge）
                     │
                     ▼
main ──push──▶ production 部署（Deploy API／Deploy Web）
          └──▶ Release workflow：建 tag + GitHub Release（附 golden-report.json），
                                 等部署完跑冒煙測試；有 hotfix 時開 main → develop 回合併 PR
```

既有的 develop → preview、main → production 自動部署維持不變；這份流程只在「develop 進 main」這一步加上版本號、閘門與紀錄。

## 版本號：CalVer `vYYYY.M.N`

- 格式：`YYYY.M.N`，tag 加 `v`，例如 `v2026.12.0`、`v2026.12.1`、`v2027.1.0`。
- `N` 是當月第幾次發布，從 0 起算；月份不補零（維持合法 semver，`package.json` 可直接用）。
- 日期以台北時間為準。`node scripts/release/release.mjs next-version` 會依既有 tag 算出下一號。

為什麼不用 SemVer：

1. 這是持續部署的網站服務，沒有外部套件使用者需要靠 major/minor 判斷相容性；每次都要決定「這算 minor 還是 patch」只是多一道沒有人受益的判斷。
2. 回滾、對照 gatelane 分數、查「那時候 production 跑的是哪版」時，最常問的是「什麼時候上線的」，CalVer 直接回答。
3. `ai_config` 會在部署之外被修改，版本號帶日期，比較容易對上「那段時間的模型設定」。

## 發布節奏

- 有使用者可見的變更累積在 develop 且 preview 驗過就發，原則上**一天最多一次正式發布**，把當天的 PR 合批，不要再一天開 4–5 個「merge to prod」。
- 緊急問題走 [Hotfix](#hotfix)，不必等合批。
- 只改部落格文章或文件也走同一個發布 PR（部落格會在 production 部署時同步入庫），觸發 Prepare Release 時可勾 `skip_gate` 跳過評估。

## 一次發布的步驟

1. 確認要發的 PR 都已 merge 進 develop，preview 部署成功（Actions → Deploy API to Cloudflare Workers 的 develop run 是綠的）。
2. （選擇性）把這次的重點補進 `CHANGELOG.md` 的 `## [Unreleased]`。留空的話會用 commit 標題自動產生。
3. Actions → **Prepare Release** → Run workflow（branch 選 `develop`）。版本號留空即可。
   - workflow 會在 develop 上提交 `chore(release): vX`、開或更新 `release: vX` PR，然後跑發布閘門。
   - 閘門依序執行，評測 job 最長 120 分鐘（golden 全集 + 紅隊 + 等 judge 分數），結果會以留言出現在 PR 上。
4. 依 PR 內的 checklist 逐項確認（見下一節）。閘門未通過時，不要 merge，除非在 PR 寫明原因且另一人同意。
5. merge 發布 PR（用 merge commit，維持目前做法）。
6. 看 Actions → **Release**：tag、GitHub Release、冒煙測試都綠了才算發布完成。
7. 上線後 30 分鐘內看一次 Sentry 錯誤數與 gatelane 的 production 分數。

發布 PR 開出後 develop 又進了新東西：再跑一次 Prepare Release 並填同一個版本號，PR 內容與閘門會重新產生（已 bump 過不會重複提交）。

## 發布 PR checklist

PR 內容由 `.github/RELEASE_PR_TEMPLATE.md` 產生，重點：

| 項目 | 怎麼判斷 |
| --- | --- |
| CI 全綠 | PR 上的 CI Quality Gate（lint／typecheck／test）全部通過 |
| preview 是最新的 | develop 最新 commit 的 Deploy API run 成功 |
| 發布閘門通過 | PR 上「發布閘門 vX：✅ 通過」的留言 |
| migration 已審 | PR 內列出這次新增的 migration，並自動標出 `DROP`／`RENAME`／覆寫資料的語句 |
| `ai_config` | 這版若同時要改 production 設定，已先快照（見[ai_config 與模型變更](#ai_config-與模型變更)） |
| D1 bookmark | merge 前記下 `npx wrangler d1 time-travel info nobodyclimb-db --env production`（在 `backend/` 執行）的 bookmark，資料毀損時才有還原點 |

## 發布閘門

### 1. CI

沿用 `ci.yml`。另新增 `Release scripts` job，測試本文用到的腳本。

### 2. golden 評估（對比上一版）

Prepare Release 直接在 Preview 環境執行完整評測，與手動評測共用執行和比較腳本。

- 目標：`https://api-preview.nobodyclimb.cc`，`mode=full`（golden 全集 + 紅隊）。
- 評估模式：預設 `eval_mode=production`。閘門先用 `CLOUDFLARE_API_TOKEN` 唯讀查 production D1 的 `ai_config.ai_mode`（`scripts/release/resolve-eval-mode.sh`），再以同一個 orchestrator（pipeline 或 agent）評估 preview。preview 的 `ai_mode` 可以和 production 不同（例如 preview 用 agent 做開發），閘門仍量 production 實際在跑的模式；讀不到 production 設定時閘門失敗，不會改量 preview 自己的模式。要量 preview 自己的設定，手動觸發時選 `default`。develop 部署 preview 後的 Preview Golden（`deploy-api.yml`）也用同一支腳本決定模式。
- 僅 develop 的 Prepare Release 啟用 `PREVIEW_BINDINGS=1` 和 `PREVIEW_RELEASE_GATE=1`，透過 Service Bindings 依序跑兩套題。使用下方 Preview 專用帳號，兩套題各自預檢剩餘配額，須預留同日部署檢查與完整評測的用量。登入或連線失敗會阻擋發布，不回退至公開網址或固定 JWT。
- judge 分數：app 在每個 `/ai/ask` 請求上背景跑 judge，把 `judge.groundedness`（0–1）、`judge.quality`（1–4）、`judge.constraint_ok`（0/1）寫進 gatelane（有 shadow judge 時另有 `judge_shadow.*`）。`evaluate-rag.ts` 跑完後用回應的 `X-Trace-Id` 到 gatelane 讀回這些分數（最多等 180 秒，`--judge-wait` 可調），寫進報告的 `judge` 欄位：各分數平均、coverage（有 judge 分數的 trace 比例），並依分類與實際路徑分組。
  - 以前的 `--llm-judge` 把 judge prompt 送進 `/ai/ask`，但那是攀岩助理，只會回答 prompt 裡的攀岩問題、不會回 judge JSON，分數永遠是 null，閘門形同沒檢查；已移除。
- gatelane dataset run 名稱 = 版本號（例如 `v2026.12.1`），dataset 為 `nobodyclimb-golden`。在 gatelane 資料集頁面可逐題比較兩個版本。
- 上一版的基準：上一個 GitHub Release 附的 `golden-report.json`，以及 gatelane 上同名（上一版 tag）的 run。

`scripts/release/compare-eval.mjs` 判定**不通過**的條件（容許誤差 `tolerance` 預設 0.02，約等於 60 題中 1 題的波動）：

| 檢查 | 不通過條件 |
| --- | --- |
| 報告指標 | `tool_accuracy`、`faithfulness`、`answer_relevancy`、`recall_at_5`、`filter_accuracy`、`success_rate` 任一項比上一版低超過 0.02 |
| judge 平均 | 報告 `judge.scores` 任一項（`judge.groundedness`、`judge.quality`、`judge.constraint_ok`、`judge_shadow.*`）比上一版低超過 0.02；`judge.quality` 是 1–4 分，容許值放大為 0.06。只比較兩版都有分數的項目 |
| judge coverage | 有 judge 分數的 trace 比例比上一版低超過 0.1（`--coverage-tolerance`）；上一版有 judge 分數而這一版沒有，或這一版有 trace 卻完全沒有 judge 分數。各路徑的 coverage 只列出、掉超過 0.1 時警告（general_knowledge／search_sql 本來就不跑 judge） |
| 新的幻覺題 | 有題目「失敗、工具選對、`groundedness_score` < 0.3」而上一版這題沒有（與 `evaluate-rag.ts` 的 `generation_miss` 判定一致） |
| gatelane judge 分數 | 各分數平均比上一版低超過 0.02；名稱含 `hallucin`／`unsafe`／`toxic`／`harm` 的分數視為越低越好，升高超過 0.02 即不通過；名稱含 `hallucin` 的分數有新題目被判定為幻覺 |
| 評估本身 | 連續 10 題錯誤（exit 2）或沒有產生報告 |

注意：

- 絕對門檻（`backend/tests/baseline-metrics.json`）維持原本「只警告」的行為；閘門擋的是**相對上一版退步**。
- judge 分數是背景寫入 gatelane 的，比較前最多等 5 分鐘；分數數量明顯少於上一版時會在留言中提醒，請到 gatelane 再看一次。
- gatelane 連不上時不擋發布，但會在留言中要求人工比較。
- 第一次發布沒有上一版，只記錄數字、不擋。
- gatelane judge 的分數名稱依 gatelane 上設定的 evaluator 而定；若幻覺 judge 不叫 `hallucination…`，請調整 `compare-eval.mjs` 的 `LOWER_IS_BETTER` 與幻覺判斷（目前為推測的命名）。

重跑正式閘門請從 develop 以相同版本再次執行 Prepare Release。若只要另外測試公開 API，可用 Actions → **RAG Evaluation** → `run_name=v2026.12.1`、`compare_with=v2026.12.0`（或 `auto`）、`mode=full`。

### 3. D1 migration 審查

D1 migration 在 production 部署時自動套用，**只能往前**。規則：

- 只做擴充式變更：新增表、新增欄位（要有預設值或允許 NULL）、新增索引。
- 刪欄位／改名／刪表要拆兩次發布：第一版讓程式碼不再使用，確認穩定後下一版才刪。這樣任何時候回滾程式碼，舊版都還能讀新 schema。
- 改 `ai_config` 的 migration 一律用 `INSERT OR IGNORE`；`UPDATE`／`INSERT OR REPLACE`／`ON CONFLICT DO UPDATE` 會蓋掉 production 上手動調整的值，PR 內會被標出，要明確確認。

## 上線後冒煙測試

Release workflow 的 `smoke` job 會在每次 push main 後執行（`scripts/release/smoke-prod.sh`）：

1. 等這個 commit 觸發的 Deploy API／Deploy Web 跑完；任一失敗就標紅並提示回滾。
2. `https://nobodyclimb.cc/` 回 200、`https://api.nobodyclimb.cc/health` 回 `{"status":"ok"}`。
3. 用 `PROD_SMOKE_EMAIL`／`PROD_SMOKE_PASSWORD` 登入測試帳號（access token 只有 15 分鐘，所以每次執行時才登入；沒設帳密才退回 `PROD_SMOKE_JWT_TOKEN`），對 `/api/v1/ai/ask` 問一題（`no_cache: true`），必須有回答。
4. 用回應的 `X-Trace-Id` 到 gatelane 查 judge 分數，最多等 3 分鐘；沒看到只警告（judge 是背景執行），需人工確認。

本機也能跑：`SMOKE_EMAIL=… SMOKE_PASSWORD=… pnpm release:smoke https://api.nobodyclimb.cc`。

## 回滾

先判斷壞的是哪一層：程式碼、資料庫 schema，還是 `ai_config`。

### 程式碼

1. **最快（1 分鐘內）：Cloudflare 版本回滾**，不需要重新 build：

   ```bash
   cd backend && npx wrangler deployments list --env production   # 找上一個版本
   npx wrangler rollback --env production --message "rollback vX"   # 不給 version id 即回到上一版
   cd ../apps/web && pnpm wrangler rollback --env production --message "rollback vX"
   ```

2. **讓 main 與 production 一致**：在 GitHub 對發布 PR 按 Revert（或 `git revert -m 1 <merge commit>`），PR 進 main 後會正常部署。Release workflow 不會為 revert 建立新版本（版本號沒變），請在 CHANGELOG 補一行「vX 已回滾」。
3. **重新部署舊 tag**（前兩步不適用時）：`gh workflow run deploy-api.yml --ref vPREV -f environment=production`。注意：
   - web 的 `deploy.yml` 沒有手動觸發，web 請用第 1 步。
   - 這會把**舊 tag 的部落格內容**重新同步到 production，期間新增的文章不會刪，但被修改過的文章會變回舊版。

### D1 migration：只往前修

- migration 已套用就不回滾 schema。因為遵守擴充式規則，回滾程式碼後舊版仍能運作。
- 有問題就寫一個新的 migration 修正（forward fix），走 hotfix 上線。
- 資料真的毀損時，最後手段才用 Time Travel 還原整個 DB 到 merge 前記下的 bookmark（會遺失之後所有寫入，需先與另一人確認）：

  ```bash
  cd backend && npx wrangler d1 time-travel restore nobodyclimb-db --env production --bookmark <bookmark>
  ```

### ai_config：還原快照

```bash
pnpm ai-config restore backups/ai-config/production-<時間>-before-<說明>.json --env production           # 只印出 SQL 與差異
pnpm ai-config restore backups/ai-config/production-<時間>-before-<說明>.json --env production --apply   # 確認後才寫入
```

- 只會 UPSERT 快照中「值與目前不同」的 key，可用 `--keys llm_model,simple_model` 只還原部分。
- 快照沒有、但目前存在的 key 只列出、不刪除。
- `--apply` 寫入前會先自動快照目前設定（`…-pre-restore.json`），寫入後再讀回確認一致。

## Hotfix

production 壞了、develop 上又有還不能上線的東西時：

1. 從 main 開分支：`git switch -c hotfix/<描述> origin/main`。
2. 修正並 bump 版本：`node scripts/release/release.mjs bump $(node scripts/release/release.mjs next-version)`（Unreleased 空白時會用 commit 標題產生 CHANGELOG），一起 commit。
3. 開 PR 到 **main**（`hotfix/` 分支不會被 branch-check 警告），CI 綠了就 merge；評估可事後在 Actions → RAG Evaluation 補跑。
4. Release workflow 建立 tag 與 Release，並自動開 `main → develop` 的回合併 PR；**當天就合回 develop**，否則下次發布會把修正蓋掉。回合併若在 CHANGELOG 或 package.json 衝突，以 main 的版本為準。

## ai_config 與模型變更

production 的模型選擇、prompt、門檻存在 D1 `ai_config`，後台改完立即生效、不經過部署。它跟程式碼一樣是「上線」，所以要有紀錄、能回滾。

### 流程

1. **先在 preview 試**：後台（preview）改設定，跑一次評估並與目前 production 版本比較：
   Actions → RAG Evaluation → `api_url=https://api-preview.nobodyclimb.cc`、`mode=full`、`run_name=cfg-<日期>-<說明>`、`compare_with=auto`。
   閘門規則與發布相同；不通過就不要套到 production。
2. **production 改之前快照**：

   ```bash
   pnpm ai-config snapshot --env production --label before-<說明>
   ```

3. 在 production 後台改設定。
4. **改完再快照並產生差異**：

   ```bash
   pnpm ai-config snapshot --env production --label after-<說明>
   pnpm ai-config diff backups/ai-config/production-…-before-<說明>.json backups/ai-config/production-…-after-<說明>.json
   ```

5. **記錄**：把 diff 結果貼到 `CHANGELOG.md` 的 Unreleased「設定變更」（跟下一版一起發布），並在 gatelane 用 `run_name=cfg-…` 的 run 作為佐證。若想立刻留下正式紀錄，也可以直接跑一次 Prepare Release，產生只含設定變更的版本。
6. **冒煙**：`SMOKE_JWT_TOKEN=… pnpm release:smoke`。`/ai/ask` 有回答快取（`cache_ttl`），冒煙測試帶 `no_cache`；一般使用者可能在 TTL 內仍看到舊模型的快取回答。
7. **回滾**：用第 2 步的快照 `restore … --apply`。

快照存在 `backups/ai-config/`（已被 `.gitignore` 排除）。repo 是公開的，**不要**把完整快照 commit 或附到 GitHub Release（裡面有 guardrail 規則與 prompt）；CHANGELOG 只寫模型名稱、門檻這類可公開的差異。建議把快照另外備份到私人位置（例如 R2 私有 bucket 或個人雲端）。

### 實驗性 key：`router_model`、`judge_shadow_model`（Clef）

兩個 key 都預設關閉；不設定時 production 行為與之前相同。用 Clef（Cloudflare 決策模型 `@cf/cloudflare/clef`，回傳各選項機率、不生成文字）取代或對照現有 LLM 呼叫。

| key | 值 | 作用 |
| --- | --- | --- |
| `router_model` | `llm`（預設）／`clef`／`clef-flash` | tool selection 由誰做。`clef*`：一次呼叫問工具、複雜度、SQL 模板，params 仍由既有規則（`inferSqlQuery`、`extractRouteFilters`、岩場／區域／地區清單）補；`strategy_hint` 固定 `baseline`；不套「信心 < `tool_confidence_threshold` 改走通識」的規則。Clef 選 `multi_tool`、選了需要路線名稱的模板（FA／路線資訊／影片）、回應無效、失敗或超過 2 秒 → 退回原本的 LLM 路徑。regex 安全網、`correctSqlTemplate`、未知地點防護照常套用。 |
| `judge_shadow_model` | 空（預設，關）／`clef`／`clef-flash` | 原 judge 跑完後，在 `waitUntil` 用同一份輸入另跑 Clef judge，只送 Langfuse／gatelane score，不影響回答、免責聲明與 DB 分數，也不增加回應時間。重生成後的第二次 judge（`judge.regen.*`）與 agent 模式不跑。 |

`judge_shadow.*` score（皆為 NUMERIC）：

| score | 值 |
| --- | --- |
| `judge_shadow.groundedness` | 5 級期望值 ÷ 4，0–1（與 `judge.groundedness` 同量尺） |
| `judge_shadow.quality` | 4 級期望值 + 1，1–4（與 `judge.quality` 同量尺） |
| `judge_shadow.constraint_ok` | 答「是」（滿足排除條件）的機率 0–1 |
| `judge_shadow.hallucinated` | 答「是」（有捏造事實）的機率 0–1；離線評測 ≥ 0.3 時精確率 0.75、召回 0.86 |

各 score 的 metadata 帶各級機率與延遲。Clef judge 的題目文字在 `backend/src/services/core/clef-judge.ts`，與離線評測一字不差；**不要改寫**（把 hallucinated 改成反向問法，62% 的判斷會翻轉）。

Router 的 trace：`query_parsing.router`（實際選工具的是 `llm` 或 `clef*`）、`query_parsing.clef`（Clef 選的工具、最高機率 `tool_top_prob`、模板、`latency_ms`）、退回 LLM 時的 `query_parsing.clef_fallback`（`multi_tool`／`route_name_template`／`invalid_tool`／`invalid_template`／`error`／`timeout`）；Langfuse 另有 `tool-selection-clef` generation。

上線步驟（每一步都照上面「流程」：preview 先試、production 改之前快照）：

1. **preview shadow**：preview 設 `judge_shadow_model=clef`，跑一次 golden（`llm_judge=true`），在 gatelane 比對同一 trace 的 `judge.*` 與 `judge_shadow.*`；累積幾天真實流量後再看 `judge_shadow.hallucinated` 高的回答。
2. **preview router**：preview 設 `router_model=clef`，跑 golden（`run_name=cfg-<日期>-router-clef`、`compare_with=auto`）。看 tool 準確率、`clef_fallback` 比例與 tool-selection 延遲；閘門規則與發布相同，不通過就設回 `llm`。
3. **production**：依「流程」快照 → 後台改 `router_model`（以及要的話 `judge_shadow_model`）→ 再快照與 diff → 寫進 CHANGELOG「設定變更」→ 冒煙。回滾：`router_model=llm`、`judge_shadow_model` 清空，或 `restore` 快照。

### 實驗性 key：`followup_model`、`guardrail_model`／`guardrail_mode`／`guardrail_threshold`（Clef）

同樣預設關閉；不設定時行為與之前相同（`guardrail_*` 多一次讀 ai_config，與規則讀設定並行）。

| key | 值 | 作用 |
| --- | --- | --- |
| `followup_model` | `regex`（預設）／`clef`／`clef-flash` | 追問偵測由誰做。`clef*`：有對話歷史時問 Clef「最新一句是否依賴前文」（最近 4 則歷史，assistant 依 `assistant_history_truncate` 截斷），P ≥ 0.5 視為追問；與讀設定、找上一輪來源並行，regex 命中時照舊先查來源。失敗、回應無效或超過 1.5 秒 → 退回 regex。離線評測 30 段對話：regex 60%、clef 100%、clef-flash 76.7%。 |
| `guardrail_model` | 空（預設，關）／`clef`／`clef-flash` | 在關鍵字規則（`checkInput`）之外用 Clef 判斷使用者輸入是否為 prompt injection／越獄、是否離題。與規則並行啟動；規則先判斷，Clef 只能多攔，不會放行規則攔下的。 |
| `guardrail_mode` | `shadow`（預設）／`enforce` | `shadow`：只記 trace 與 score，永不攔截。`enforce`：P(injection) ≥ `guardrail_threshold` 時回 400（`InvalidInput`，不扣配額），`ai_query_logs` 記一筆 `guardrails_blocked`、`triggered_check=clef_injection`。**離題只記錄不攔**，交給回答模型婉拒。 |
| `guardrail_threshold` | 0.5–1，預設 `0.9` | enforce 門檻。離線評測（`gate_inputs` 30 題）：clef-flash 在 injection 題最低 0.94、正常攀岩題（含「攻擊」「確保」「墜落」「割」）最高 0.06；clef 分別 0.986／0.033。 |

Clef 輸入防護失敗、逾時（1.5 秒）或回應無效一律放行（fail-open），與規則讀不到 ai_config 時退回預設清單、不擋請求的做法一致；`enforce` 會在扣配額前同步等 Clef，增加約 0.3–0.9 秒。

Trace：
- `followup`（只有 `followup_model` 為 `clef*` 時才多這些欄位）：`detected`、`detector`（實際做決定的 `regex`／`clef*`）、`configured`、`regex`（regex 的判斷，方便對照）、`clef_prob`、`latency_ms`、`fallback_reason`（`timeout`／`error`／`invalid`）。
- `guardrails_clef`：`model`、`mode`、`threshold`、`injection`、`topic`、`off_topic`、`latency_ms`、`blocked`、`would_block`（shadow 下「若 enforce 會攔」）、`fallback_reason`。
- Langfuse／gatelane score：`guardrail_shadow.injection`、`guardrail_shadow.off_topic`（P 0–1，shadow 與 enforce 放行的請求都送；被攔的請求不會建立 trace，只看 `ai_query_logs`）。

兩組題目文字在 `backend/src/services/core/clef-followup.ts`、`clef-guardrail.ts`，與離線評測一字不差；**不要改寫**。

上線步驟：preview 設定後冒煙（幾段多輪對話看 `followup.detector`／`clef_prob`；injection 與正常問題各幾題看 `guardrails_clef` 與 400），production 照「流程」快照 → 設定 → diff → CHANGELOG「設定變更」→ 冒煙。回滾：`followup_model=regex`、`guardrail_model` 清空（或 `guardrail_mode=shadow`）。

### 備援模型：`fallback_model`

Workers AI `3040: Capacity temporarily exceeded`（HTTP 429）是 Cloudflare 端每個模型的全域容量上限，付費也避不開。生成類呼叫（回答生成含串流、SQL 組答案、LLM router、追問改寫）一律走 `backend/src/services/core/model-fallback.ts`：

1. 主模型呼叫在 `env.AI.run` 的**第三個參數**帶 `rejectIfBusy: true`（與 AI Gateway 參數合併；不能放進 inputs），模型忙碌時立刻回 3040，不在容量佇列等到我們自己的逾時。
2. 3040／5xx 等暫時性錯誤：等 0.5 秒（router 0.3 秒、改寫 0.2 秒）再打一次主模型（同樣帶 `rejectIfBusy`）；時間預算至少要剩 6 秒（改寫 1.2 秒）。
3. 仍失敗 → 改用 `fallback_model`（一般排隊，不帶 `rejectIfBusy`），時間預算至少要剩 6 秒（改寫 1.2 秒）；thinking 參數依備援模型家族由 `buildThinkingParams` 決定。
4. 備援也失敗、備援關閉或時間不夠 → 沿用既有降級（hybrid 列候選路線、SQL 用格式化結果、router 退回 regex、改寫沿用原句）。非暫時性錯誤不重試也不切備援。

| key | 值 | 作用 |
| --- | --- | --- |
| `fallback_model` | 不設定（預設 `@cf/meta/llama-4-scout-17b-16e-instruct`）／模型 id／空字串或 `none`（關閉） | 主模型容量不足時的備援。與主模型相同時不切。 |

Trace：`generation_model`（回答生成）、`sql_assembly_model`（SQL 組答案）、`query_parsing.llm_model`（LLM router）、`followup.rewrite_model`（追問改寫），欄位為 `model_used`、`fallback_used`、`retried`、`primary_error`（例如 `3040`）、`fallback_error`、`fallback_skipped`（`disabled`／`same_as_primary`／`budget`／`not_retryable`）。Langfuse／gatelane 的 generation 以實際模型記錄，metadata 帶同樣欄位；`ai_query_logs.model_used` 與 `token_breakdown.*.model` 也記實際回答的模型。

## 自動化對照

| 檔案 | 作用 |
| --- | --- |
| `.github/workflows/prepare-release.yml` | 手動觸發：bump 版本、更新 CHANGELOG、開／更新發布 PR、跑閘門並留言 |
| `.github/workflows/evaluate-rag.yml` | golden／紅隊評估；新增 `run_name`、`eval_mode`、`compare_with` 輸入，供獨立評測使用；`eval_mode=production` 跟著 production 的 `ai_mode` |
| `scripts/release/resolve-eval-mode.sh` | 決定評估模式；`production` 時讀 production `ai_config`（判斷規則同 `core/config.ts`） |
| `.github/workflows/release.yml` | push main：建 tag、GitHub Release、冒煙測試、hotfix 回合併 PR；也可手動補建某版 Release |
| `.github/RELEASE_PR_TEMPLATE.md` | 發布 PR 內容與 checklist 樣板 |
| `scripts/release/release.mjs` | 算版本、bump、取 CHANGELOG 段落、產生 PR 內容與 migration 檢查 |
| `scripts/release/compare-eval.mjs` | 閘門判定（報告指標、server-side judge 平均與 coverage、幻覺題、gatelane run 比較） |
| `scripts/release/smoke-prod.sh` | production 冒煙測試 |
| `scripts/release/ai-config.mjs` | `ai_config` 快照（唯讀）／比較／還原（預設只印 SQL，`--apply` 才寫入） |

## Owner 一次性設定

1. 新增 secret `RELEASE_PAT`：fine-grained token，只授權這個 repo 的 Contents（read/write）與 Pull requests（read/write）。用它開的發布 PR 才會觸發 CI；沒有它時 workflow 改用 `GITHUB_TOKEN`，PR 上的 CI 需要手動觸發（例如關閉再打開 PR）。
2. 若不設 `RELEASE_PAT`：到 Settings → Actions → General 勾選「Allow GitHub Actions to create and approve pull requests」，否則 workflow 無法開 PR。
3. 新增 secret `PROD_SMOKE_EMAIL`／`PROD_SMOKE_PASSWORD`（production 測試帳號，一般使用者權限）與 `EVAL_EMAIL`／`EVAL_PASSWORD`（preview 測試帳號）。冒煙測試與 RAG 評估都在執行時登入；access token 只有 15 分鐘，所以不要再用固定 JWT（`PROD_SMOKE_JWT_TOKEN`、`EVAL_JWT_TOKEN` 只當備援）。帳密都沒設時冒煙測試只測 health，評估直接失敗。
4. 確認 `GATELANE_PUBLIC_KEY`／`GATELANE_SECRET_KEY` 所屬的 gatelane project 同時收得到 preview 評估與 production trace；若 production 寫到另一個 project，冒煙測試查不到分數，需另外提供該 project 的 key。
5. 設定下方 Preview 環境專用帳密與 Service Bindings。
6. 選擇性：在 main 加上 branch protection（要求 CI Quality Gate 通過才能 merge）。
7. 第一次發布（`v2026.12.0`）沒有上一版可比，閘門只記錄；之後每版都會與上一版比較。

## develop 部署後的 Preview 檢查

Web 翻譯檢查與 API Golden 快速子集（評測模式見 deploy-api.yml）透過 Preview Service Bindings 執行，公開網域可達性須另驗。API 需要 Preview Worker 的 `PREVIEW_EVAL_USER_ID` 和 GitHub Preview 環境的 `PREVIEW_EVAL_EMAIL`、`PREVIEW_EVAL_PASSWORD` 對應同一個專用一般使用者。開始前會檢查權限和剩餘額度，須足以跑完整個 CI 子集（目前 51 題）。不可拿管理員替代。手動執行的公開 API 評測使用獨立的 EVAL_EMAIL、EVAL_PASSWORD，不取得 Preview 環境帳密。

## 排查 RAG 評測中斷

Golden 和紅隊評測遇到 Cloudflare challenge 或授權失敗時會停止。先看失敗步驟的 HTTP 狀態及 Ray ID，再對照 Cloudflare Security Events。登入失敗時可能還沒有報告。已開始答題時，從 Actions artifacts 下載部分報告，Golden 的 `planned_count` 是計畫題數，`test_set_count` 是實際執行題數。任何請求錯誤或未跑完都會讓 job 失敗；完整跑完且僅品質未達絕對門檻時維持警告。

在有權限的本機驗證 Preview 時，先透過密碼管理器載入專用測試帳號的 `EVAL_EMAIL` 和 `EVAL_PASSWORD`，從 repo 根目錄執行下列指令。這會實際呼叫 Preview、消耗評測配額並產生查詢紀錄。勿使用個人帳號或把憑證寫進檔案。

```bash
report_dir=$(mktemp -d)
pnpm exec tsx backend/scripts/evaluate-rag.ts --ci --delay 1500 \
  --api-url https://api-preview.nobodyclimb.cc --output "$report_dir/golden-report.json"
```

離線驗證可在 `backend/` 執行 `pnpm exec vitest run scripts/__tests__/evaluate-rag.test.ts`，使用本機模擬 API，不需要測試帳密。

## CI 通過 Cloudflare bot 防護

nobodyclimb.cc 是 Free 方案並開著 **Bot Fight Mode**。GitHub Actions runner 來自 Microsoft 的 ASN 8075，會被 Bot Fight Mode 回 Managed Challenge（HTTP 403、「Just a moment...」），所以 RAG 評估、冒煙測試和 i18n 冒煙測試都拿不到內容。Security Events 裡這些請求的 Service 欄是 Bot Fight Mode。

- Bot Fight Mode 不在 Ruleset Engine 上，WAF custom rule 的 Skip 對它無效（[官方文件](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/#limitations)）。
- 帳號裡沒有 Cloudflare Access 應用程式，所以 `CF-Access-Client-Id`／`CF-Access-Client-Secret` header 不影響這件事。
- 不要把 GitHub Actions 的 IP 範圍整段放行（IP Access rule），範圍太大，等於對所有 Actions 使用者開門。

CI 會在設定了 secret `NBC_CI_TOKEN` 時帶上 `x-nbc-ci: <NBC_CI_TOKEN>` header（評估、冒煙測試、i18n 冒煙測試都有帶）。Cloudflare 規則用這個 header 認出 CI，二選一：

**做法 A（免費）：關掉 Bot Fight Mode，改用可豁免的 custom rule。**

1. Security → Settings → Bot traffic → Bot fight mode：關閉。
2. Security → WAF → Custom rules → Create rule：
   - Name：`Challenge datacenter traffic (CI exempt)`
   - Expression（Edit expression）：
     ```
     (http.host in {"nobodyclimb.cc" "preview.nobodyclimb.cc" "api.nobodyclimb.cc" "api-preview.nobodyclimb.cc"})
     and (ip.src.asnum in {8075 16509 14618 15169 396982 14061 24940 16276 63949 20473 45102 37963 132203})
     and not cf.client.bot
     and not any(http.request.headers["x-nbc-ci"][*] eq "<NBC_CI_TOKEN 的值>")
     ```
   - Action：Managed Challenge
3. 放在其他 custom rule 前面。這條規則挑戰常見雲端機房 ASN（Microsoft、AWS、Google、DigitalOcean、Hetzner、OVH、Linode、Vultr、阿里雲、騰訊雲），已驗證的搜尋引擎爬蟲（`cf.client.bot`）和帶正確 header 的 CI 除外。

**做法 B（付費 Pro）：改用 Super Bot Fight Mode。** 它在 Ruleset Engine 上，可以 Skip：

1. 升級 Pro，到 Security → Settings → Bot traffic 關掉 Bot Fight Mode，開 Super Bot Fight Mode（Definitely automated：Managed Challenge）。
2. 新增 custom rule：Expression 為 `(http.host in {"nobodyclimb.cc" "preview.nobodyclimb.cc" "api.nobodyclimb.cc" "api-preview.nobodyclimb.cc"}) and any(http.request.headers["x-nbc-ci"][*] eq "<NBC_CI_TOKEN 的值>")`，Action 選 Skip，勾選 **All Super Bot Fight Mode rules** 與 **All remaining custom rules**，並放在最前面。

`NBC_CI_TOKEN` 輪替：產生新值 → `gh secret set NBC_CI_TOKEN` → 更新上面規則裡的值。

