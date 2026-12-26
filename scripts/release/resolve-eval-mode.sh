#!/usr/bin/env bash
# 決定評估要強制的 orchestrator，寫到 $GITHUB_OUTPUT 的 mode=。
# REQUESTED=production 時讀 production D1 的 ai_config，判斷方式與 backend/src/services/core/config.ts 相同：
# ai_mode=agent → agent；沒有 ai_mode 但 rag_strategy=react → agent；其他 → pipeline。
# 讀不到 production 設定時讓 job 失敗，不改用被測站的設定，避免閘門量到正式站沒在跑的模式。
set -euo pipefail
requested="${REQUESTED:-default}"
out="${GITHUB_OUTPUT:-/dev/stdout}"

if [[ "$requested" != production ]]; then
  echo "mode=$requested" >> "$out"
  exit 0
fi

: "${CLOUDFLARE_API_TOKEN:?eval_mode=production 需要 CLOUDFLARE_API_TOKEN 讀取 production 設定}"
json=$(npx -y wrangler@4 d1 execute nobodyclimb-db --remote --config backend/wrangler.toml --env production --json \
  --command "SELECT key, value FROM ai_config WHERE key IN ('ai_mode', 'rag_strategy')")
mode=$(node -e '
  const rows = JSON.parse(process.argv[1])[0]?.results
  if (!Array.isArray(rows)) { console.error("無法解析 wrangler 輸出"); process.exit(1) }
  const cfg = Object.fromEntries(rows.map((r) => [r.key, r.value]))
  if (!cfg.ai_mode && cfg.rag_strategy === "react") console.log("agent")
  else console.log(cfg.ai_mode === "agent" ? "agent" : "pipeline")
' "$json")
echo "production ai_mode → 評估使用 $mode"
echo "mode=$mode" >> "$out"
