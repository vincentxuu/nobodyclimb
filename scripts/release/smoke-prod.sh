#!/usr/bin/env bash
# 部署後冒煙測試（production 預設；也可對 preview 跑）
#
# 用法：
#   scripts/release/smoke-prod.sh [api_base_url]
#     api_base_url 預設 https://api.nobodyclimb.cc
#
# 環境變數（皆選填，沒給就略過該項）：
#   SMOKE_EMAIL / SMOKE_PASSWORD
#                          測試帳號；有給就先登入取得 access token（建議，token 只有 15 分鐘）
#   SMOKE_JWT_TOKEN        沒給帳密時改用這個固定 JWT（兩者都沒給就只測 health）
#   SMOKE_QUERY            /ai/ask 的問題，預設「龍洞有哪些 5.10 的路線？」
#   GATELANE_HOST / GATELANE_PUBLIC_KEY / GATELANE_SECRET_KEY
#                          有給就等 judge 分數寫進 gatelane（最多 SMOKE_SCORE_WAIT 秒，預設 180）
#   CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET  API 前面有 Cloudflare Access 時使用
#   NBC_CI_TOKEN           送成 x-nbc-ci header，讓 Cloudflare WAF 規則豁免 CI
#
# 只發唯讀或一般使用者等級的請求；/ai/ask 會產生一筆正常的對話紀錄與 trace。
# 結束碼：health 或 /ai/ask 失敗 → 1；gatelane 沒看到分數只印警告（judge 是背景執行）。
set -euo pipefail

API="${1:-https://api.nobodyclimb.cc}"
API="${API%/}"
QUERY="${SMOKE_QUERY:-龍洞有哪些 5.10 的路線？}"
WAIT="${SMOKE_SCORE_WAIT:-180}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

access_headers=()
if [ -n "${CF_ACCESS_CLIENT_ID:-}" ]; then
  access_headers=(-H "CF-Access-Client-Id: ${CF_ACCESS_CLIENT_ID}" -H "CF-Access-Client-Secret: ${CF_ACCESS_CLIENT_SECRET:-}")
fi
if [ -n "${NBC_CI_TOKEN:-}" ]; then
  access_headers+=(-H "x-nbc-ci: ${NBC_CI_TOKEN}")
fi

# 失敗時附上 Cloudflare 的 cf-mitigated（challenge 代表被 Bot Fight Mode／WAF 擋在邊緣，不是 API 壞掉）
edge_hint() {
  local m
  m=$(grep -i '^cf-mitigated:' "$1" 2>/dev/null | head -1 | cut -d' ' -f2 | tr -d '\r' || true)
  if [ -n "$m" ]; then echo "（Cloudflare cf-mitigated: $m，請看 docs/release-process.md 的 CI 豁免設定）"; fi
}

echo "== 1/3 health：${API}/health"
status=$(curl -sS -o "$TMP/health.json" -D "$TMP/health.headers" -w '%{http_code}' --max-time 15 ${access_headers[@]+"${access_headers[@]}"} "${API}/health")
if [ "$status" != "200" ] || ! grep -q '"ok"' "$TMP/health.json"; then
  echo "::error::health 檢查失敗（HTTP $status）$(edge_hint "$TMP/health.headers")：$(head -c 300 "$TMP/health.json")"
  exit 1
fi
echo "✅ health OK"

if [ -n "${SMOKE_EMAIL:-}" ] && [ -n "${SMOKE_PASSWORD:-}" ]; then
  echo "== 登入測試帳號"
  login_body=$(node -e 'console.log(JSON.stringify({ email: process.env.SMOKE_EMAIL, password: process.env.SMOKE_PASSWORD }))')
  status=$(curl -sS -o "$TMP/login.json" -D "$TMP/login.headers" -w '%{http_code}' --max-time 20 \
    -H 'Content-Type: application/json' ${access_headers[@]+"${access_headers[@]}"} \
    -d "$login_body" "${API}/api/v1/auth/login")
  SMOKE_JWT_TOKEN=$(node -e '
    try { const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(r.data?.access_token ?? "") } catch { console.log("") }
  ' "$TMP/login.json")
  if [ "$status" != "200" ] || [ -z "$SMOKE_JWT_TOKEN" ]; then
    echo "::error::登入失敗（HTTP $status）$(edge_hint "$TMP/login.headers")"
    exit 1
  fi
  echo "::add-mask::${SMOKE_JWT_TOKEN}"
  echo "✅ 登入成功"
fi

if [ -z "${SMOKE_JWT_TOKEN:-}" ]; then
  echo "::warning::沒有 SMOKE_EMAIL／SMOKE_PASSWORD 也沒有 SMOKE_JWT_TOKEN，略過 /ai/ask 與 gatelane 分數檢查"
  exit 0
fi

echo "== 2/3 /api/v1/ai/ask 範例問題：${QUERY}"
body=$(node -e 'console.log(JSON.stringify({ query: process.argv[1], no_cache: true }))' "$QUERY")
status=$(curl -sS -o "$TMP/ask.json" -D "$TMP/ask.headers" -w '%{http_code}' --max-time 90 \
  -H "Authorization: Bearer ${SMOKE_JWT_TOKEN}" -H 'Content-Type: application/json' \
  ${access_headers[@]+"${access_headers[@]}"} -d "$body" "${API}/api/v1/ai/ask")
answer=$(node -e '
  const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))
  const d = r.data ?? r
  console.log(typeof d.answer === "string" ? d.answer.trim() : "")
' "$TMP/ask.json" 2>/dev/null || true)
if [ "$status" != "200" ] || [ -z "$answer" ]; then
  echo "::error::/ai/ask 失敗（HTTP $status）$(edge_hint "$TMP/ask.headers")：$(head -c 300 "$TMP/ask.json")"
  exit 1
fi
echo "✅ /ai/ask 有回答（${#answer} 字）：${answer:0:80}…"

trace_id=$(grep -i '^x-trace-id:' "$TMP/ask.headers" | head -1 | cut -d' ' -f2 | tr -d '\r' || true)
if [ -z "$trace_id" ]; then
  echo "::warning::回應沒有 X-Trace-Id（tracing 未啟用或命中快取），略過 gatelane 分數檢查"
  exit 0
fi
echo "   trace id：$trace_id"

if [ -z "${GATELANE_HOST:-}" ] || [ -z "${GATELANE_PUBLIC_KEY:-}" ] || [ -z "${GATELANE_SECRET_KEY:-}" ]; then
  echo "::warning::沒有 gatelane 憑證，略過分數檢查；請到 gatelane 查 trace $trace_id"
  exit 0
fi

echo "== 3/3 等 gatelane judge 分數（最多 ${WAIT}s）"
host="${GATELANE_HOST%/}"
host="${host%/api/public}"
deadline=$(( $(date +%s) + WAIT ))
while :; do
  count=$(curl -sS --max-time 15 -u "${GATELANE_PUBLIC_KEY}:${GATELANE_SECRET_KEY}" \
    "${host}/v1/scores?traceId=${trace_id}" \
    | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{const r=JSON.parse(s);console.log((r.scores??[]).map(x=>x.name+"="+(x.value??x.stringValue??x.string_value)).join(", ")||"")}catch{console.log("")}})' || true)
  if [ -n "$count" ]; then
    echo "✅ gatelane 已有分數：$count"
    exit 0
  fi
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "::warning::${WAIT}s 內 gatelane 沒有 trace $trace_id 的分數。可能是 judge 尚未跑完、production 的 tracing key 指向別的 project，或 judge 壞了；請人工確認。"
    exit 0
  fi
  sleep 15
done
