#!/usr/bin/env python3
"""統計 raw/NN-*.md 的來源數與網域、CSV 的日期範圍。用法：python3 -I scripts/stats.py <community 目錄>"""
import collections, csv, glob, os, re, sys
root = sys.argv[1] if len(sys.argv) > 1 else "."
for p in sorted(glob.glob(os.path.join(root, "raw", "0*.md"))):
    urls = set(re.findall(r"https?://[^\s)>\]|，、]+", open(p, encoding="utf-8").read()))
    doms = collections.Counter(re.sub(r"^www\.", "", u.split("/")[2]) for u in urls)
    print(f"{os.path.basename(p)}: {len(urls)} 個 URL；網域前幾名 " + "、".join(f"{d}({n})" for d, n in doms.most_common(6)))
rows = list(csv.DictReader(open(os.path.join(root, "processed", "recommendations.csv"), encoding="utf-8")))
by = collections.defaultdict(list)
for r in rows:
    d = r["latest_mention_date"][:7]
    if re.match(r"\d{4}", d): by[r["category"]].append(d)
for c, ds in by.items():
    old = sum(d[:4] < "2020" for d in ds)
    print(f"{c}: 日期 {min(ds)} ~ {max(ds)}；2020 前 {old}/{len(ds)}")
