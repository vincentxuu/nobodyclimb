"""Round 2：把人工查證結果併入 gyms_missing_from_db.csv（可重跑）。

讀：processed/gyms_missing_from_db.round1.csv（round 1 備份，不修改）
    raw/gyms_round2/verification.csv（逐館查證判斷表）
寫：processed/gyms_missing_from_db.csv（多 verify_status / verify_evidence / verify_source_url / verified_date）

DB 有、外部名錄沒有的館（破舊工廠、iClimb 成功館）結果另存在 raw/gyms_round2/db_only_gyms.csv，本腳本只印出摘要。
執行：python3 -I scripts/verify_gyms_round2.py
"""
import csv
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.dirname(HERE)
SRC = os.path.join(DATA, "processed", "gyms_missing_from_db.round1.csv")
VER = os.path.join(DATA, "raw", "gyms_round2", "verification.csv")
DBONLY = os.path.join(DATA, "raw", "gyms_round2", "db_only_gyms.csv")
OUT = os.path.join(DATA, "processed", "gyms_missing_from_db.csv")
VERIFIED_DATE = "2026-12-10"
STATUSES = {"open", "likely_open", "closed", "unknown"}


def addr_norm(a):
    a = (a or "").replace("台", "臺").replace(" ", "").replace("6路", "六路")
    return re.sub(r"\d+樓$", "", a)


def main():
    rows = list(csv.DictReader(open(SRC, encoding="utf-8")))
    ver = {r["name"]: r for r in csv.DictReader(open(VER, encoding="utf-8"))}
    names = {r["name"] for r in rows}
    unknown_names = set(ver) - names
    if unknown_names:
        raise SystemExit(f"verification.csv 有 round1 沒有的館名：{sorted(unknown_names)}")

    new_cols = ["verify_status", "verify_evidence", "verify_source_url", "verified_date"]
    fields = list(rows[0].keys()) + new_cols
    counts = {}
    for r in rows:
        v = ver.get(r["name"])
        if not v:
            for c in new_cols:
                r[c] = ""
            continue
        if v["verify_status"] not in STATUSES:
            raise SystemExit(f"{r['name']} 狀態不合法：{v['verify_status']}")
        ev = v["verify_evidence"]
        ca = v.get("confirmed_address", "")
        if ca:
            same = addr_norm(ca) in addr_norm(r["address"]) or addr_norm(r["address"]).endswith(addr_norm(ca))
            ev += f"；官方地址：{ca}" + ("（與名錄相符）" if same else "（與名錄寫法不同，請核對）")
        r["verify_status"] = v["verify_status"]
        r["verify_evidence"] = ev
        r["verify_source_url"] = v["verify_source_url"]
        r["verified_date"] = VERIFIED_DATE
        counts[v["verify_status"]] = counts.get(v["verify_status"], 0) + 1

    with open(OUT, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)

    print(f"rows {len(rows)} | verified {sum(counts.values())} | " +
          " ".join(f"{k}={counts[k]}" for k in sorted(counts)))
    for r in csv.DictReader(open(DBONLY, encoding="utf-8")):
        print(f"  DB-only: {r['name']} -> {r['status']}")


if __name__ == "__main__":
    main()
