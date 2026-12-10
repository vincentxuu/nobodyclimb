#!/usr/bin/env bash
# P1 醫療與復健：下載原始檔到 raw/，再跑清理。在 data/ 目錄執行：bash scripts/download_p1.sh
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p raw/nhia raw/mohw raw/taipei raw/ntpc raw/tasm processed

NHI="https://info.nhi.gov.tw/api/iode0000s01/Dataset?rId="
# 健保特約醫事機構（data.gov.tw 39280/39281/39282/39283、168341 名冊）
curl -sfL "${NHI}A21030000I-D21001-003" -o raw/nhia/hosp_medical_center.csv
curl -sfL "${NHI}A21030000I-D21002-005" -o raw/nhia/hosp_regional.csv
curl -sfL "${NHI}A21030000I-D21003-003" -o raw/nhia/hosp_district.csv
curl -sfL "${NHI}A21030000I-D21004-009" -o raw/nhia/clinics.csv
curl -sfL "${NHI}A21030000I-D2100G-001" -o raw/nhia/roster_all.csv

# 衛福部 醫療機構與人員基本資料（data.gov.tw 15393；最新檔連結見 https://dep.mohw.gov.tw/DOMA/cp-4926-54415-106.html）
curl -sfL "https://www.mohw.gov.tw/dl-102335-9cb6a2d5-c8f7-4ff4-8752-5d9b72fb2530.html" -o raw/mohw/medical_institutions_20251231.ods
python3 -I scripts/ods_to_csv.py raw/mohw/medical_institutions_20251231.ods raw/mohw/csv

# 衛福部 急救責任醫院分區名單（PDF，連結見 https://dep.mohw.gov.tw/doma/fp-2710-7581-106.html）
curl -sfL "https://www.mohw.gov.tw/dl-97025-23d029a4-14c2-4ae9-a057-7a32d3885839.html" -o raw/mohw/er_hospitals_1150624.pdf
python3 -I scripts/parse_er_hospitals.py raw/mohw/er_hospitals_1150624.pdf raw/mohw/er_hospitals_parsed.csv

# 臺北市／新北市（Big5 檔保留原樣，清理時以 cp950 讀）
curl -sfL "https://data.taipei/api/dataset/3a6fc259-9158-4c24-babb-aa271cfc7f36/resource/62851454-6827-45fd-a337-b5c571011fe4/download" -o raw/taipei/pt_clinics.csv
curl -sfL "https://data.taipei/api/dataset/b747394c-9e67-4b1d-8d1e-bc64f143d06a/resource/3a4930ba-474f-497b-8916-4e9d342f5035/download" -o raw/taipei/er_responsible_hospitals.csv
curl -sfL "https://data.taipei/api/dataset/fbaa96aa-7a64-4977-9906-4df94b58d225/resource/550ea889-fcbc-43a2-89d8-d2612a2c469b/download" -o raw/taipei/vi_massage_venues.csv
curl -sfL "https://data.ntpc.gov.tw/api/datasets/d2f1a1fc-0dde-4717-9a53-e0819e9e2d7c/csv/file" -o raw/ntpc/pt_rehab_institutions.csv

# 台灣運動醫學醫學會：只存機構彙總（不存原始 HTML，因含個人姓名）
python3 -I scripts/fetch_tasm_institutions.py raw/tasm/tasm_institutions_aggregated.csv

python3 -I scripts/build_medical.py

# 財政部稅籍登記（約 320 MB，不落地）→ 按摩相關行業縣市彙總
curl -sfL https://eip.fia.gov.tw/data/BGMOPEN1.csv | python3 -I scripts/aggregate_massage_tax_registry.py processed/massage_business_counts_by_county.csv
