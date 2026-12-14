#!/usr/bin/env python3
"""合併 processed/parts/*.csv → processed/recommendations.csv，並印出統計。

用法：python3 -I scripts/merge.py <community 目錄>
- 依檔名順序（01、02、03a、03b、04、05）合併
- 檢查欄位數、sentiment 值、sample_quote 長度、source_urls 數量
- 印出每類列數、每類 mention_count 前 5 名（Markdown），供 README 使用
"""
import csv
import glob
import os
import sys

FIELDS = ["category", "sub_category", "name", "city", "district", "recommended_for",
          "mention_count", "sentiment", "sample_quote", "source_urls",
          "latest_mention_date", "notes"]
SENT = {"recommend", "mixed", "warning"}


def main(root):
    parts = sorted(glob.glob(os.path.join(root, "processed", "parts", "*.csv")))
    rows, problems = [], []
    for p in parts:
        with open(p, newline="", encoding="utf-8") as f:
            rd = csv.DictReader(f)
            if rd.fieldnames != FIELDS:
                problems.append(f"{os.path.basename(p)}: header 不符 {rd.fieldnames}")
            for i, r in enumerate(rd, 2):
                r = {k: (r.get(k) or "").strip() for k in FIELDS}
                tag = f"{os.path.basename(p)}:{i} {r['name']}"
                if r["sentiment"] not in SENT:
                    problems.append(f"{tag}: sentiment={r['sentiment']}")
                if len(r["sample_quote"]) > 40:
                    problems.append(f"{tag}: quote {len(r['sample_quote'])} 字")
                if len([u for u in r["source_urls"].split("|") if u.strip()]) > 5:
                    problems.append(f"{tag}: source_urls > 5")
                try:
                    r["mention_count"] = str(int(r["mention_count"] or 0))
                except ValueError:
                    problems.append(f"{tag}: mention_count={r['mention_count']}")
                    r["mention_count"] = "0"
                rows.append(r)
    out = os.path.join(root, "processed", "recommendations.csv")
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)
    print(f"total_rows={len(rows)} parts={[os.path.basename(p) for p in parts]}")
    cats = {}
    for r in rows:
        cats.setdefault(r["category"], []).append(r)
    for c, rs in cats.items():
        rec = sum(r["sentiment"] == "recommend" for r in rs)
        warn = sum(r["sentiment"] == "warning" for r in rs)
        zero = sum(r["mention_count"] == "0" for r in rs)
        print(f"\n### {c}: {len(rs)} 列（recommend {rec}／warning {warn}／僅自家宣稱 {zero}）")
        for r in sorted(rs, key=lambda r: -int(r["mention_count"]))[:8]:
            loc = (r["city"] + r["district"]) or "-"
            print(f"- {r['name']}（{r['sub_category']}，{loc}）×{r['mention_count']} {r['sentiment']}：{r['recommended_for'][:30]}")
    if problems:
        print("\nPROBLEMS:")
        print("\n".join(problems))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".")
