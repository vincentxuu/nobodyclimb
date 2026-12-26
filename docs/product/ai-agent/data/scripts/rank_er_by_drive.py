"""Round 2：岩場最近急救責任醫院，改用 OSRM 車程「排序」，UI 仍顯示直線距離＋Google Maps 導航連結。

決策（2026-12-10）：UI 顯示直線距離＋免費的 Google Maps 導航連結；OSRM 只在內部用來排序，不顯示車程。
用法（在 data/）：python3 -I scripts/rank_er_by_drive.py
- 候選：直線最近 8 家（有座標者），各查 OSRM demo 車程（快取 raw/osrm/routes_cache.json，請求間隔 1.5 秒）。
- 依 drive_min 排序取前 3；前 3 都不是重度級時，另附車程最近的重度級（8 家內沒有就再往外找直線最近的重度級）。
- 覆寫 processed/crag_nearest_er.csv（round 1 版本在 crag_nearest_er.round1.csv）。
- drive_km / drive_min 只供內部排序與檢查，不可在 UI 寫成車程。
"""
import csv
import json
import math
import os
import time
import urllib.request

CACHE = "raw/osrm/routes_cache.json"
UA = {"User-Agent": "data-prep-script/1.0 (low volume, 1 req per 1.5s)"}
R = "2026-12-10"
N_CAND = 8
SRC = ("衛福部急救責任醫院名單＋NHIA＋OSM Nominatim 地理編碼；岩場座標取自 api.nobodyclimb.cc；"
       "排序依 OSRM demo 車程估計（router.project-osrm.org，OSM 路網，無路況）")


def km(a, b, c, d):
    p1, p2 = math.radians(a), math.radians(c)
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(d - b) / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(h))


def main():
    cache = json.load(open(CACHE, encoding="utf-8")) if os.path.exists(CACHE) else {}

    def drive(c, h):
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
        res = cache[key]
        if res.get("code") == "Ok" and res.get("routes"):
            rt = res["routes"][0]
            return rt["distance"] / 1000, rt["duration"] / 60, res["waypoints"][0].get("distance", 0)
        return None, None, None

    crags = json.load(open("raw/nobodyclimb/crags.json", encoding="utf-8"))["data"]
    er = [r for r in csv.DictReader(open("processed/er_hospitals_tw.csv", encoding="utf-8")) if r["lat"] and not r.get("deleted_at")]  # 軟刪除的機構不列入
    out = []
    for c in crags:
        if c.get("latitude") is None:
            continue
        by_line = sorted(er, key=lambda h: km(c["latitude"], c["longitude"], float(h["lat"]), float(h["lng"])))
        cands = []
        for i, h in enumerate(by_line[:N_CAND], 1):
            dk, dm, snap = drive(c, h)
            cands.append({"h": h, "straight_rank": i, "dk": dk, "dm": dm, "snap": snap})
        cands.sort(key=lambda x: x["dm"] if x["dm"] is not None else 1e9)
        picks = [(str(i), x) for i, x in enumerate(cands[:3], 1)]
        if not any(x["h"]["er_level"] == "重度級" for _, x in picks):
            heavy = next((x for x in cands if x["h"]["er_level"] == "重度級"), None)
            if not heavy:
                i, h = next((i, h) for i, h in enumerate(by_line, 1) if h["er_level"] == "重度級")
                dk, dm, snap = drive(c, h)
                heavy = {"h": h, "straight_rank": i, "dk": dk, "dm": dm, "snap": snap}
            picks.append(("nearest_heavy", heavy))
        for rank, x in picks:
            h = x["h"]
            out.append({
                "crag_id": c["id"], "crag_name": c["name"], "crag_lat": c["latitude"], "crag_lng": c["longitude"],
                "rank": rank, "rank_basis": "osrm_drive_min", "straight_line_rank": x["straight_rank"],
                "hospital_name": h["nhi_name"] or h["name_in_er_list"], "name_in_er_list": h["name_in_er_list"],
                "inst_code": h["inst_code"], "er_level": h["er_level"], "er_level_detail": h["er_level_detail"],
                "address": h["address"], "phone": h["phone"],
                "straight_line_km": f"{km(c['latitude'], c['longitude'], float(h['lat']), float(h['lng'])):.1f}",
                "distance_type": "straight_line", "hospital_lat": h["lat"], "hospital_lng": h["lng"],
                "geocode_method": h.get("geocode_method", ""),
                "google_maps_dir_url": ("https://www.google.com/maps/dir/?api=1"
                                        f"&origin={c['latitude']},{c['longitude']}&destination={h['lat']},{h['lng']}"),
                "drive_km_internal": f"{x['dk']:.1f}" if x["dk"] is not None else "",
                "drive_min_internal": f"{x['dm']:.0f}" if x["dm"] is not None else "",
                "snap_crag_m": f"{x['snap']:.0f}" if x["snap"] is not None else "",
                "drive_source": "OSRM demo，估計值，只供內部排序",
                "source": SRC, "retrieved_date": R})
    with open("processed/crag_nearest_er.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(out[0].keys()))
        w.writeheader()
        w.writerows(out)
    print("crag_nearest_er.csv:", len(out))


if __name__ == "__main__":
    main()
