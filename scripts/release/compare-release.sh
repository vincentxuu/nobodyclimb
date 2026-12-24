#!/usr/bin/env bash
set -euo pipefail
prev="$COMPARE_WITH"
if [ "$prev" == "auto" ]; then
  prev=$(gh release view --repo "$GITHUB_REPOSITORY" --json tagName -q .tagName 2>/dev/null || true)
fi
args=(--current golden-report.json --summary compare-summary.md --wait-scores 300)
if [ -n "$prev" ] && gh release download "$prev" --repo "$GITHUB_REPOSITORY" \
    --pattern golden-report.json --output previous-report.json 2>/dev/null; then
  args+=(--previous previous-report.json)
else
  echo "::notice::找不到上一版（${prev:-無}）的 golden-report.json，只記錄這次結果"
fi
if [ -n "$prev" ] && [ -n "$RUN_NAME" ]; then
  args+=(--previous-run "$prev" --current-run "$RUN_NAME")
fi
set +e
node scripts/release/compare-eval.mjs "${args[@]}"
code=$?
set -e
cat compare-summary.md >> "$GITHUB_STEP_SUMMARY"
exit $code
