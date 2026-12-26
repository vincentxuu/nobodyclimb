"""Round 2：裝備淘汰規則表補查 → processed/gear_retirement_rules.csv。

輸入（在 data/ 目錄）：
  processed/gear_retirement_rules.round1.csv   round1 備份（不修改）
  raw/gear-manuals/round2_updates.csv          round2 補查結果（brand, category 為鍵，其餘欄位整列覆寫）
輸出：
  processed/gear_retirement_rules.csv          加 round2_status 欄（found / no_category / not_found / unchanged）
用法：python3 -I scripts/update_gear_rules_round2.py（可重跑）
只記錄原廠說法；不寫「仍可使用」。
"""
import csv
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BASE = os.path.join(ROOT, "processed", "gear_retirement_rules.round1.csv")
UPD = os.path.join(ROOT, "raw", "gear-manuals", "round2_updates.csv")
OUT = os.path.join(ROOT, "processed", "gear_retirement_rules.csv")
STATUSES = {"found", "no_category", "not_found"}


def main():
    with open(BASE, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        fields = list(reader.fieldnames)
        base = list(reader)
    with open(UPD, newline="", encoding="utf-8") as f:
        upd = {(r["brand"], r["category"]): r for r in csv.DictReader(f)}

    keys = {(r["brand"], r["category"]) for r in base}
    unknown = set(upd) - keys
    assert not unknown, f"updates 有 round1 沒有的列：{unknown}"
    for k, r in upd.items():
        assert r["round2_status"] in STATUSES, (k, r["round2_status"])
        if r["round2_status"] == "found":
            assert r["quote_original"].strip() and r["source_url"].strip(), k
        else:
            assert not r["quote_original"].strip(), k

    empty = {(r["brand"], r["category"]) for r in base if not r["quote_original"].strip()}
    missing = empty - set(upd)
    assert not missing, f"round1 空白列未補查：{missing}"

    out_fields = fields + ["round2_status"]
    out = []
    for r in base:
        k = (r["brand"], r["category"])
        row = dict(r)
        if k in upd:
            u = upd[k]
            for c in fields:
                if c in ("brand", "category"):
                    continue
                row[c] = u.get(c, "")
            row["round2_status"] = u["round2_status"]
        else:
            row["round2_status"] = "unchanged"
        out.append(row)

    with open(OUT, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=out_fields)
        w.writeheader()
        w.writerows(out)

    from collections import Counter
    print(len(out), "rows ->", OUT)
    print(dict(Counter(r["round2_status"] for r in out)))


if __name__ == "__main__":
    main()
