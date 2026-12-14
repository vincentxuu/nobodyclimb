#!/usr/bin/env bash
# P2 出攀規劃。先跑 P1（需要 processed/er_hospitals_tw.csv）。在 data/ 目錄執行：bash scripts/download_p2.sh
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p raw/nobodyclimb raw/tourism raw/osm

curl -sfL "https://api.nobodyclimb.cc/api/v1/crags?limit=200" -o raw/nobodyclimb/crags.json
# 觀光署 全台露營場資料（data.gov.tw 132066）
curl -sfL "https://media.taiwan.net.tw/od/04_TD/%E5%85%A8%E5%8F%B0%E9%9C%B2%E7%87%9F%E5%A0%B4%E8%B3%87%E6%96%99.csv" -o raw/tourism/campsites.csv

# 急救責任醫院地理編碼（Nominatim，每秒 1 次，有快取；首次約 40–60 分鐘）
python3 -I scripts/geocode_er_nominatim.py processed/er_hospitals_tw.csv raw/osm/er_geocode_cache.json

python3 -I scripts/build_p2.py
