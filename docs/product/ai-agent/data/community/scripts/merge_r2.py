#!/usr/bin/env python3
"""Round 2 合併：recommendations.round1.csv + processed/parts-r2/r2-*.csv → recommendations.csv

用法：python3 -I scripts/merge_r2.py <community 目錄>
- r2-*.csv（12 欄）：category+name 與 round1 相同 → mention_count 相加、source_urls 附加（去重，上限 5）、
  latest_mention_date 取較新、notes 附加「R2: …」；不同 → 新列（同批次內同名也會先合併）
- r2-*-fixes.csv（category,name,field,new_value,reason,source_url）：notes 附加；其他欄位覆寫
- 印出各類列數前後對照、提及數增加最多的列、檢查問題
"""
import csv
import glob
import os
import sys

FIELDS = ["category", "sub_category", "name", "city", "district", "recommended_for",
          "mention_count", "sentiment", "sample_quote", "source_urls",
          "latest_mention_date", "notes"]
SENT = {"recommend", "mixed", "warning"}


def read(p):
    with open(p, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def main(root):
    base = read(os.path.join(root, "processed", "recommendations.round1.csv"))
    before = {}
    for r in base:
        before[r["category"]] = before.get(r["category"], 0) + 1
    idx = {(r["category"], r["name"].strip()): r for r in base}
    orig_count = {k: int(r["mention_count"] or 0) for k, r in idx.items()}
    problems, new_rows, inc = [], 0, 0
    files = sorted(p for p in glob.glob(os.path.join(root, "processed", "parts-r2", "r2-*.csv"))
                   if not p.endswith("-fixes.csv"))
    for p in files:
        src = os.path.basename(p)
        for i, r in enumerate(read(p), 2):
            r = {k: (r.get(k) or "").strip() for k in FIELDS}
            tag = f"{src}:{i} {r['name']}"
            if r["sentiment"] not in SENT:
                problems.append(f"{tag}: sentiment={r['sentiment']}")
            if len(r["sample_quote"]) > 40:
                problems.append(f"{tag}: quote {len(r['sample_quote'])} 字")
            try:
                n = int(r["mention_count"] or 0)
            except ValueError:
                problems.append(f"{tag}: mention_count={r['mention_count']}")
                n = 0
            key = (r["category"], r["name"])
            urls = [u.strip() for u in r["source_urls"].split("|") if u.strip()]
            if key in idx:
                t = idx[key]
                t["mention_count"] = str(int(t["mention_count"] or 0) + n)
                have = [u for u in t["source_urls"].split("|") if u.strip()]
                for u in urls:
                    if u not in have and len(have) < 5:
                        have.append(u)
                t["source_urls"] = "|".join(have)
                if r["latest_mention_date"] > t["latest_mention_date"]:
                    t["latest_mention_date"] = r["latest_mention_date"]
                if r["notes"]:
                    t["notes"] = (t["notes"] + "；" if t["notes"] else "") + "R2: " + r["notes"]
                if key in orig_count:
                    inc += 1
            else:
                r["mention_count"] = str(n)
                r["source_urls"] = "|".join(urls[:5])
                if len(urls) > 5:
                    r["notes"] += "；R2 另有 %d 個來源未列" % (len(urls) - 5)
                base.append(r)
                idx[key] = r
                new_rows += 1
    for p in sorted(glob.glob(os.path.join(root, "processed", "parts-r2", "*-fixes.csv"))):
        for fx in read(p):
            key = (fx["category"].strip(), fx["name"].strip())
            if key not in idx:
                problems.append(f"fix 找不到列: {key}")
                continue
            t, fld, val = idx[key], fx["field"].strip(), fx["new_value"].strip()
            if fld not in FIELDS:
                problems.append(f"fix 欄位錯: {fld}")
            elif fld == "notes":
                t["notes"] = (t["notes"] + "；" if t["notes"] else "") + val
            else:
                t[fld] = val
    out = os.path.join(root, "processed", "recommendations.csv")
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore")
        w.writeheader()
        w.writerows(base)
    after = {}
    for r in base:
        after[r["category"]] = after.get(r["category"], 0) + 1
    print(f"files={[os.path.basename(p) for p in files]}")
    print(f"total {len(base) - new_rows} -> {len(base)}；新列 {new_rows}；既有列加計 {inc} 次")
    print("\n| category | round1 | round2 | 新增 |\n|---|---|---|---|")
    for c in after:
        print(f"| {c} | {before.get(c, 0)} | {after[c]} | {after[c] - before.get(c, 0)} |")
    gains = sorted(((int(idx[k]["mention_count"]) - orig_count.get(k, 0), k) for k in idx), reverse=True)
    print("\n提及數增加最多：")
    for d, k in gains[:15]:
        if d > 0:
            print(f"- {k[1]}（{k[0]}）{orig_count.get(k, 0)} → {idx[k]['mention_count']}（+{d}）{'新' if k not in orig_count else ''}")
    if problems:
        print("\nPROBLEMS:\n" + "\n".join(problems))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".")
