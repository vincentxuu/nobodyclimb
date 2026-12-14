"""P4 岩館缺口：比對專案 DB 的 gyms 與外部清單。

輸入（在 data/ 目錄）：
  raw/nobodyclimb/gyms.json        GET https://api.nobodyclimb.cc/api/v1/gyms?limit=100
  raw/sports_gov/venues_climbing.csv   運動部 全國運動場館資訊（data.gov.tw 22849）篩出攀岩場（已去除管理人姓名、電話）
  raw/climbmap/places_tw.html      Climb Map 台灣頁（第三方，只用於內部比對）
  raw/getvaro/gyms.html            VARO 全台抱石館頁（第三方，只用於內部比對）
用法：python3 -I scripts/build_gyms_gap.py
"""
import csv
import difflib
import html
import json
import os
import re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
RAW = os.path.join(ROOT, "raw")
OUT = os.path.join(ROOT, "processed")
R = "2026-12-10"


def lines_of(path):
    t = open(path, encoding="utf-8", errors="replace").read()
    t = re.sub(r"<script.*?</script>|<style.*?</style>", "", t, flags=re.S)
    t = re.sub(r"<[^>]+>", "\n", t)
    return [html.unescape(x).strip() for x in t.split("\n") if html.unescape(x).strip()]


def norm(s):
    s = (s or "").lower().replace("台", "臺")
    s = re.sub(r"[\s\-－・·|｜()（）「」]", "", s)
    for t in ("攀岩館", "攀岩場", "攀岩", "抱石館", "climbinggym", "館", "店"):
        s = s.replace(t, "")
    return s


def addr_key(a):
    a = (a or "").replace("台", "臺").replace(" ", "")
    a = re.sub(r"^\d{3,6}", "", a)
    m = re.match(r"(.{2}[縣市]).*?([^\d]+?[路街道大道段巷])", a)
    num = re.search(r"(\d+)(?:-\d+)?號", a)
    return (m.group(1) + m.group(2) if m else a[:8]) + (num.group(1) if num else "")


def city_of(a):
    m = re.match(r"^\d*(.{2}[縣市])", (a or "").replace("台", "臺").replace(" ", ""))
    return m.group(1) if m else ""


def main():
    ref = []
    # 運動部場館（政府開放資料）
    for r in csv.DictReader(open(os.path.join(RAW, "sports_gov", "venues_climbing.csv"), encoding="utf-8")):
        ref.append({"name": r["場館名稱"], "city": city_of(r["地址"]), "address": r["地址"],
                    "type": r["設施項目"], "open_status": r["開放情形"], "website": r["場館官方網站"],
                    "lat": r["緯度"], "lng": r["經度"], "source": "運動部 全國運動場館資訊(data.gov.tw 22849)",
                    "license_or_terms": "政府資料開放授權條款-第1版"})
    # Climb Map：名稱、地址、類型
    L = lines_of(os.path.join(RAW, "climbmap", "places_tw.html"))
    for i, x in enumerate(L[:-2]):
        if L[i + 2] in ("室內攀岩場", "天然岩場") and re.search(r"[縣市]", L[i + 1]):
            if L[i + 2] != "室內攀岩場":
                continue
            ref.append({"name": x, "city": city_of(L[i + 1]), "address": L[i + 1], "type": "室內攀岩場",
                        "source": "Climb Map climbmap.life/places/tw", "license_or_terms": "第三方網站；僅內部比對，不可匯入"})
    # VARO：名稱、（區）、類型…「地址」下一行
    L = lines_of(os.path.join(RAW, "getvaro", "gyms.html"))
    types = {"抱石館", "抱石＋上攀", "上攀為主", "兒童／小型抱石", "戶外／半戶外"}
    for i, x in enumerate(L[:-3]):
        if L[i + 2] in types and L[i + 1].endswith(("區", "市", "鄉", "鎮")):
            addr = ""
            for j in range(i + 3, min(i + 40, len(L) - 1)):
                if L[j] == "地址":
                    addr = L[j + 1]
                    break
                if L[j] in types:
                    break
            ref.append({"name": x, "city": city_of(addr), "address": addr, "type": L[i + 2],
                        "source": "VARO getvaro 全台抱石館頁", "license_or_terms": "第三方網站；僅內部比對，不可匯入"})
    for r in ref:
        r["retrieved_date"] = R
    fields = ["name", "city", "address", "type", "open_status", "website", "lat", "lng", "source",
              "license_or_terms", "retrieved_date"]
    with open(os.path.join(OUT, "gyms_reference_tw.csv"), "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(ref)

    db = json.load(open(os.path.join(RAW, "nobodyclimb", "gyms.json"), encoding="utf-8"))["data"]
    db_keys = [(norm(g["name"]), addr_key(g["address"]), g) for g in db]

    def match(r):
        n, a = norm(r["name"]), addr_key(r["address"])
        for dn, da, g in db_keys:
            if a and da and a == da:
                return g, "address"
            if dn and n and (dn == n or (len(min(dn, n, key=len)) >= 2 and (dn in n or n in dn))):
                return g, "name"
            if dn and n and difflib.SequenceMatcher(None, dn, n).ratio() >= 0.75:
                return g, "name_fuzzy"
        return None, ""

    missing, seen = [], set()
    matched_db = set()
    for r in ref:
        g, how = match(r)
        if g:
            matched_db.add(g["id"])
            continue
        k = addr_key(r["address"]) or norm(r["name"])
        if k in seen:
            # 同一間館被多個來源列出：合併來源
            for m in missing:
                if (addr_key(m["address"]) or norm(m["name"])) == k:
                    m["sources"] = " | ".join(sorted(set(m["sources"].split(" | ") + [r["source"]])))
            continue
        seen.add(k)
        missing.append({"name": r["name"], "city": r["city"], "address": r["address"], "type": r["type"],
                        "open_status": r.get("open_status", ""), "sources": r["source"],
                        "note": "政府場館：多為學校／運動中心，部分不對外開放" if "運動部" in r["source"] else "",
                        "retrieved_date": R})
    with open(os.path.join(OUT, "gyms_missing_from_db.csv"), "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=["name", "city", "address", "type", "open_status", "sources", "note",
                                           "retrieved_date"])
        w.writeheader()
        w.writerows(sorted(missing, key=lambda m: (m["city"], m["name"])))
    not_in_ref = [g for g in db if g["id"] not in matched_db]
    print("reference rows", len(ref), "| missing from DB", len(missing), "| DB gyms not in any reference", len(not_in_ref))
    for g in not_in_ref:
        print("  DB-only:", g["name"], g["address"])


if __name__ == "__main__":
    main()
