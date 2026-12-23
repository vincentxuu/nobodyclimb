#!/usr/bin/env bash
# 從可信工作站核對已部署的 Preview。只有明確指定 --golden 才會消耗評測配額。
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ $# -gt 1 || ( $# -eq 1 && "$1" != --golden ) ]]; then
  echo "用法：bash scripts/release/verify-preview.sh [--golden]" >&2
  exit 2
fi
# 公開入口檢查不使用 CI 豁免或個人登入資訊。
unset NBC_CI_TOKEN CF_ACCESS_CLIENT_ID CF_ACCESS_CLIENT_SECRET SMOKE_EMAIL SMOKE_PASSWORD SMOKE_JWT_TOKEN
node scripts/i18n/smoke-locales.mjs https://preview.nobodyclimb.cc --strict
api=https://api-preview.nobodyclimb.cc
bash scripts/release/smoke-prod.sh "$api" || exit 2
if [[ $# -eq 0 ]]; then
  echo '僅核對翻譯與 API health，未執行 Golden。'
  exit 0
fi
if [[ -z "${EVAL_EMAIL:-}" || -z "${EVAL_PASSWORD:-}" ]]; then
  echo 'Golden 未執行，需設定 Preview 評測專用的 EVAL_EMAIL 與 EVAL_PASSWORD。' >&2
  exit 2
fi
umask 077
report_dir=$(mktemp -d "${TMPDIR:-/tmp}/nc-preview.XXXXXXXX")
echo "Golden 報告目錄 $report_dir"
unset LANGFUSE_PUBLIC_KEY LANGFUSE_SECRET_KEY EVAL_MODE EVAL_JWT_TOKEN
PREVIEW_BINDINGS=1 pnpm exec tsx backend/scripts/evaluate-rag.ts --api-url "$api" --ci --delay 1500 --output "$report_dir/golden-report.json"
