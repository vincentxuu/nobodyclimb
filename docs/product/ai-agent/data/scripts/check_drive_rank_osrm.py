"""Round 2 檢查：直線最近 8 家急救責任醫院的 OSRM 車程排序，看直線前 3 名是否就是車程前 3 名。

用法（在 data/）：python3 -I scripts/check_drive_rank_osrm.py
輸出 raw/osrm/drive_rank_check.csv（檢查用，非正式資料集）；快取共用 raw/osrm/routes_cache.json。
"""
import csv
import json
import math
import os
import time
import urllib.request

CACHE = "raw/osrm/routes_cache.json"
UA = {"User-Agent": "data-prep-script/1.0 (low volume, 1 req per 1.5s)"}


def km(a, b, c, d):
    r = 6371.0
    p1, p2 = math.radians(a), math.radians(c)
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(d - b) / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def main():
    cache = json.load(open(CACHE, encoding="utf-8")) if os.path.exists(CACHE) else {}
    crags = json.load(open("raw/nobodyclimb/crags.json", encoding="utf-8"))["data"]
    er = [r for r in csv.DictReader(open("processed/er_hospitals_tw.csv", encoding="utf-8")) if r["lat"]]
    out = []
    for c in crags:
        if c.get("latitude") is None:
            continue
        ds = sorted(er, key=lambda h: km(c["latitude"], c["longitude"], float(h["lat"]), float(h["lng"])))[:8]
        for i, h in enumerate(ds, 1):
            key = f"{c['longitude']},{c['latitude']};{h['lng']},{h['lat']}"
            if key not in cache or cache[key].get("code") != "Ok":
                url = f"https://router.project-osrm.org/route/v1/driving/{key}?overview=false"
                try:
                    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                        cache[key] = json.loads(r.read().decode("utf-8"))
                except Exception as e:
                    cache[key] = {"code": "error", "message": str(e)}
                time.sleep(1.5)
                json.dump(cache, open(CACHE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            rt = (cache[key].get("routes") or [{}])[0]
            out.append({"crag_name": c["name"], "straight_rank": i, "hospital": h["nhi_name"] or h["name_in_er_list"],
                        "er_level": h["er_level"],
                        "straight_km": f"{km(c['latitude'], c['longitude'], float(h['lat']), float(h['lng'])):.1f}",
                        "drive_km": f"{rt['distance'] / 1000:.1f}" if rt else "",
                        "drive_min": f"{rt['duration'] / 60:.0f}" if rt else ""})
    by = {}
    for r in out:
        by.setdefault(r["crag_name"], []).append(r)
    for rows in by.values():
        for j, r in enumerate(sorted(rows, key=lambda r: float(r["drive_min"] or 1e9)), 1):
            r["drive_rank_among_8"] = j
    with open("raw/osrm/drive_rank_check.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(out[0].keys()))
        w.writeheader()
        w.writerows(out)


if __name__ == "__main__":
    main()
