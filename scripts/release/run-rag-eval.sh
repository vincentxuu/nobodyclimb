#!/usr/bin/env bash
# 評測未完成須讓 job 失敗。完整報告的絕對門檻仍只警告，由版本比較判斷退步。
set -euo pipefail
args=(--api-url "${API_URL:?}" --delay 1500)
if [[ -n "${EVAL_EMAIL:-}" && -n "${EVAL_PASSWORD:-}" ]]; then
  echo "使用評測帳號動態登入"
elif [[ "${PREVIEW_BINDINGS:-}" == 1 ]]; then
  echo "::error::Preview 評測缺少專用帳密，未送出任何問題"
  exit 2
else
  echo "::warning::固定 JWT 有效期短，建議設定 EVAL_EMAIL 和 EVAL_PASSWORD"
  args+=(--token "${EVAL_JWT_TOKEN:?缺少評測帳密或 JWT}")
fi
if [[ -n "${CF_ACCESS_CLIENT_ID:-}" ]]; then
  args+=(--cf-access-client-id "$CF_ACCESS_CLIENT_ID" --cf-access-client-secret "${CF_ACCESS_CLIENT_SECRET:?}")
fi
case "${1:?}" in
  golden)
    report="golden-report.json"
    args+=(--output "$report")
    if [[ "${MODE:-}" == ci ]]; then args+=(--ci); fi
    if [[ -n "${RUN_NAME:-}" ]]; then args+=(--run-name "$RUN_NAME"); fi
    ;;
  red-team)
    # CLI 會附加 -redteam 後綴
    report="report-redteam.json"
    args+=(--red-team --output report.json)
    ;;
  *) exit 2 ;;
esac

code=0
pnpm exec tsx backend/scripts/evaluate-rag.ts "${args[@]}" || code=$?
if [[ ! -s "$report" || "$code" -gt 1 ]]; then
  echo "::error::$1 評測未完成（exit ${code}），請檢查登入、Cloudflare 事件及評測報告"
  exit 2
fi
if [[ "$code" == 1 ]]; then
  echo "::warning::$1 評測已完成，品質未達絕對門檻"
fi
