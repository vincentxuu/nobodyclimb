"""財政部「全國營業(稅籍)登記資料集」→ 按摩相關行業的縣市彙總數（不輸出個別商號）。

原檔約 320 MB，不存 raw；以串流方式讀取：
  curl -s https://eip.fia.gov.tw/data/BGMOPEN1.csv | python3 -I scripts/aggregate_massage_tax_registry.py processed/massage_business_counts_by_county.csv

隱私：獨資商號名稱常含個人姓名，因此只輸出（縣市 × 行業代號/名稱）家數。
"""
import csv
import io
import re
import sys

KEYWORDS = ("按摩", "推拿", "指壓", "整復", "經絡")


def main(out):
    reader = csv.reader(io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8-sig", errors="replace"))
    header = next(reader)
    idx = {h: i for i, h in enumerate(header)}
    pairs = [("行業代號", "名稱"), ("行業代號1", "名稱1"), ("行業代號2", "名稱2"), ("行業代號3", "名稱3")]
    agg = {}
    total = 0
    for row in reader:
        if len(row) < len(header):
            continue
        total += 1
        addr = row[idx["營業地址"]].replace("台", "臺")
        m = re.match(r"^([^\d]{2}[縣市])", addr)
        county = m.group(1) if m else ""
        seen = set()
        for c, n in pairs:
            name = row[idx[n]]
            code = row[idx[c]]
            if name and any(k in name for k in KEYWORDS) and code not in seen:
                seen.add(code)
                key = (county, code, name, "primary" if c == "行業代號" else "secondary")
                agg[key] = agg.get(key, 0) + 1
    with open(out, "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["county", "industry_code", "industry_name", "as_primary_or_secondary", "business_count",
                    "source", "license", "retrieved_date"])
        for (county, code, name, kind), n in sorted(agg.items()):
            w.writerow([county, code, name, kind, n, "財政部 全國營業(稅籍)登記資料集 data.gov.tw/dataset/9400",
                        "政府資料開放授權條款-第1版", "2026-12-10"])
    print(total, "registrations scanned;", len(agg), "aggregate rows")


if __name__ == "__main__":
    main(sys.argv[1])
