"""Round 2：地點資料加上軟刪除欄位（決策 2026-12-10：歇業的地點只標記，不從資料移除）。

用法（在 data/，要在各 build 腳本之後跑；可重跑，會覆寫這幾欄）：
  python3 -I scripts/apply_place_status.py

新增欄位：
  status             active / closed / suspended / unverified
  closed_at          YYYY-MM-DD；來源沒寫就留空
  status_source      判定依據的網址
  status_checked_at  查證或資料取得日期
  deleted_at         只有 status=closed 才填：closed_at，未知時用 status_checked_at
原有的 open_status / verify_status 欄保留，只是映射進 status。

處理的檔案：
  processed/gyms_missing_from_db.csv   verify_status：open→active；likely_open/unknown→unverified；closed→closed。
                                       沒有查證的運動部列：open_status 有值（含「不對外開放使用」，代表場館存在但不對外）→active，
                                       來源＝運動部場館資料；其他→unverified。
  processed/gyms_reference_tw.csv      同上規則；查證表以名稱對到的列沿用查證結果。
  processed/gyms_db_status_round2.csv  新檔：DB 有、外部名錄沒有的岩館查證結果（破舊工廠 closed、iClimb 成功館 active）。
  processed/pt_clinics.csv             都在現行名冊中→active；來源＝該列第一個來源的資料集頁。
  processed/er_hospitals_tw.csv        都在現行急救責任醫院名單中→active；來源＝衛福部緊急醫療網頁。
gear_shops.csv 由 scripts/build_gear_shops_round2.py 自己產生這些欄位。
"""
import csv

CHECKED = "2026-12-10"
FIELDS = ["status", "closed_at", "status_source", "status_checked_at", "deleted_at"]
SPORTS_GOV = "https://data.gov.tw/dataset/22849"
MAP_VERIFY = {"open": "active", "likely_open": "unverified", "unknown": "unverified", "closed": "closed",
              "suspended": "suspended"}
SRC_URL = {
    "NHIA": "https://data.gov.tw/dataset/168341",
    "臺北市衛生局": "https://data.gov.tw/dataset/133376",
    "新北市衛生局": "https://data.gov.tw/dataset/124486",
    "臺中市衛生局": "https://data.gov.tw/dataset/84979",
    "新竹縣衛生局": "https://data.gov.tw/dataset/42434",
    "物理治療師全聯會": "https://www.pt.org.tw/clinic",
}
ER_URL = "https://dep.mohw.gov.tw/doma/fp-2710-7581-106.html"


def finish(r, status, source, checked, closed_at=""):
    r["status"] = status
    r["closed_at"] = closed_at
    r["status_source"] = source
    r["status_checked_at"] = checked
    r["deleted_at"] = (closed_at or checked) if status == "closed" else ""


def rw(path, fn):
    rows = list(csv.DictReader(open(path, encoding="utf-8")))
    for r in rows:
        fn(r)
    fields = [f for f in rows[0].keys() if f not in FIELDS] + FIELDS
    with open(path, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    c = {}
    for r in rows:
        c[r["status"]] = c.get(r["status"], 0) + 1
    print(path, len(rows), c)


def main():
    ver = {r["name"]: r for r in csv.DictReader(open("raw/gyms_round2/verification.csv", encoding="utf-8"))}

    def gym(r):
        v = ver.get(r["name"])
        if v:
            finish(r, MAP_VERIFY[v["verify_status"]], v["verify_source_url"], CHECKED)
        elif r.get("verify_status"):
            finish(r, MAP_VERIFY[r["verify_status"]], r.get("verify_source_url", ""), r.get("verified_date") or CHECKED)
        elif r.get("open_status") and "運動部" in (r.get("sources") or r.get("source") or ""):
            finish(r, "active", SPORTS_GOV, r["retrieved_date"])
        else:
            finish(r, "unverified", "", r["retrieved_date"])

    rw("processed/gyms_missing_from_db.csv", gym)
    rw("processed/gyms_reference_tw.csv", gym)

    # DB 有、外部名錄沒有的岩館
    out = []
    for r in csv.DictReader(open("raw/gyms_round2/db_only_gyms.csv", encoding="utf-8")):
        o = {"name": r["name"], "verify_status": r["status"], "evidence": r["evidence"], "db_action": ""}
        # 破舊工廠：新聞只說 2026-10 結束營運，沒有確切日期 → closed_at 留空
        finish(o, MAP_VERIFY.get(r["status"], "unverified"), r["url"], CHECKED)
        o["db_action"] = ("在 DB 標記 status=closed、deleted_at（需 migration，見 schema-proposal.md）"
                          if o["status"] == "closed" else "不需處理（round 1 比對誤判）")
        out.append(o)
    with open("processed/gyms_db_status_round2.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(out[0].keys()))
        w.writeheader()
        w.writerows(out)
    print("processed/gyms_db_status_round2.csv", len(out))

    def pt(r):
        first = r["sources"].split("|")[0]
        url = next((u for k, u in SRC_URL.items() if first.startswith(k)), "")
        finish(r, "active", url, r["retrieved_date"])

    rw("processed/pt_clinics.csv", pt)
    rw("processed/er_hospitals_tw.csv", lambda r: finish(r, "active", ER_URL, r["retrieved_date"]))


if __name__ == "__main__":
    main()
