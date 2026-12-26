"""從運動部「全國運動場館資訊」(data.gov.tw 22849) 篩出有攀岩設施的場館。
移除「場館實際管理人姓名／電話」兩欄（個資），只輸出攀岩相關列。
用法：python3 -I scripts/filter_sports_venues_climbing.py raw/sports_gov/venues_full.csv raw/sports_gov/venues_climbing.csv
"""
import csv, sys
src, dst = sys.argv[1], sys.argv[2]
DROP = {"場館實際管理人姓名", "場館實際管理人電話"}
with open(src, encoding="utf-8-sig", newline="") as f:
    r = csv.DictReader(f)
    fields = [c for c in r.fieldnames if c not in DROP]
    rows = [row for row in r if "攀岩" in (row.get("場館分類") or "") or "攀岩" in (row.get("設施項目") or "")]
with open(dst, "w", encoding="utf-8", newline="") as f:
    w = csv.DictWriter(f, fieldnames=fields)
    w.writeheader()
    for row in rows:
        w.writerow({k: row[k] for k in fields})
print(len(rows))
