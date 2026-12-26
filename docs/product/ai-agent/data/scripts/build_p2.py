"""P2 出攀規劃：露營場、岩場最近急診、岩場附近合法營地。

前置：
  curl -sL https://api.nobodyclimb.cc/api/v1/crags?limit=200 -o raw/nobodyclimb/crags.json
  curl -sL 'https://media.taiwan.net.tw/od/04_TD/全台露營場資料.csv' -o raw/tourism/campsites.csv
  python3 -I scripts/geocode_er_nominatim.py processed/er_hospitals_tw.csv raw/osm/er_geocode_cache.json
用法（在 data/ 目錄）：python3 -I scripts/build_p2.py
距離一律是「直線距離」（haversine），不是車程。
"""
import csv
import json
import math
import os

RETRIEVED = "2026-12-10"
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
RAW = os.path.join(ROOT, "raw")
OUT = os.path.join(ROOT, "processed")


def km(lat1, lng1, lat2, lng2):
    p = math.pi / 180
    a = (math.sin((lat2 - lat1) * p / 2) ** 2
         + math.cos(lat1 * p) * math.cos(lat2 * p) * math.sin((lng2 - lng1) * p / 2) ** 2)
    return 2 * 6371.0 * math.asin(math.sqrt(a))


def write(name, rows, fields):
    with open(os.path.join(OUT, name), "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)
    print(f"{name}: {len(rows)}")


def main():
    crags = json.load(open(os.path.join(RAW, "nobodyclimb", "crags.json"), encoding="utf-8"))["data"]

    # ---------- 露營場（去掉「手機」欄：多為業者個人手機） ----------
    camps = []
    for r in csv.DictReader(open(os.path.join(RAW, "tourism", "campsites.csv"), encoding="utf-8-sig")):
        legal = r["符合相關法規露營場／違反相關法規露營場"].startswith("符合")
        camps.append({
            "name": r["露營場名稱"].strip(),
            "county": r["縣市別"].replace("台", "臺"),
            "district": r["鄉/鎮/市/區"],
            "address": r["地址"].strip(),
            "phone": r["電話"].strip(),
            "website": r["網站"].strip(),
            "is_legal": "1" if legal else "0",
            "violation": r["違反相關法規"].strip(),
            "in_indigenous_area": "1" if r["是否有在原民區"] == "是" else "0",
            "operating_status": r["營業狀態"],
            "registration_note": r["露營場設置時間"].strip(),
            "lat": r["緯度"].strip(),
            "lng": r["經度"].strip(),
            "source": "交通部觀光署 全台露營場資料(data.gov.tw 132066)",
            "license": "政府資料開放授權條款-第1版",
            "retrieved_date": RETRIEVED,
        })
    fields = list(camps[0].keys())
    write("campsites_tw.csv", camps, fields)
    write("campsites_legal_tw.csv", [c for c in camps if c["is_legal"] == "1"], fields)

    # ---------- 岩場附近合法營地（直線 40 km 內，取最近 8 個） ----------
    near = []
    for c in crags:
        if c.get("latitude") is None:
            continue
        cand = []
        for s in camps:
            if s["is_legal"] != "1" or not s["lat"]:
                continue
            d = km(c["latitude"], c["longitude"], float(s["lat"]), float(s["lng"]))
            if d <= 40:
                cand.append((d, s))
        cand.sort(key=lambda x: x[0])
        for rank, (d, s) in enumerate(cand[:8], 1):
            near.append({"crag_id": c["id"], "crag_name": c["name"], "rank": rank, "campsite_name": s["name"],
                         "county": s["county"], "district": s["district"], "address": s["address"],
                         "straight_line_km": f"{d:.1f}", "distance_type": "straight_line",
                         "lat": s["lat"], "lng": s["lng"], "phone": s["phone"], "website": s["website"],
                         "source": s["source"], "retrieved_date": RETRIEVED})
        if not cand:
            near.append({"crag_id": c["id"], "crag_name": c["name"], "rank": 0,
                         "campsite_name": "（40 km 內沒有合法露營場）", "distance_type": "straight_line",
                         "source": "交通部觀光署 全台露營場資料(data.gov.tw 132066)", "retrieved_date": RETRIEVED})
    write("crag_nearby_legal_campsites.csv", near,
          ["crag_id", "crag_name", "rank", "campsite_name", "county", "district", "address", "straight_line_km",
           "distance_type", "lat", "lng", "phone", "website", "source", "retrieved_date"])

    # ---------- 岩場最近 3 家急救責任醫院 ----------
    er = [r for r in csv.DictReader(open(os.path.join(OUT, "er_hospitals_tw.csv"), encoding="utf-8")) if r.get("lat")]
    out = []
    for c in crags:
        if c.get("latitude") is None:
            continue
        ds = sorted(((km(c["latitude"], c["longitude"], float(h["lat"]), float(h["lng"])), h) for h in er),
                    key=lambda x: x[0])
        picks = [(str(i), d, h) for i, (d, h) in enumerate(ds[:3], 1)]
        if not any(h["er_level"] == "重度級" for _, _, h in picks):
            # 前三家都不是重度級時，另附最近的重度級（重大外傷可能要直送）
            heavy = next(((d, h) for d, h in ds if h["er_level"] == "重度級"), None)
            if heavy:
                picks.append(("nearest_heavy", heavy[0], heavy[1]))
        for rank, d, h in picks:
            out.append({"crag_id": c["id"], "crag_name": c["name"], "crag_lat": c["latitude"], "crag_lng": c["longitude"],
                        "rank": rank, "hospital_name": h["nhi_name"] or h["name_in_er_list"],
                        "name_in_er_list": h["name_in_er_list"], "inst_code": h["inst_code"],
                        "er_level": h["er_level"], "er_level_detail": h["er_level_detail"],
                        "address": h["address"], "phone": h["phone"], "straight_line_km": f"{d:.1f}",
                        "distance_type": "straight_line", "hospital_lat": h["lat"], "hospital_lng": h["lng"],
                        "geocode_method": h.get("geocode_method", ""),
                        "source": "衛福部急救責任醫院名單＋NHIA＋OSM Nominatim 地理編碼；岩場座標取自 api.nobodyclimb.cc",
                        "retrieved_date": RETRIEVED})
    write("crag_nearest_er.csv", out, list(out[0].keys()) if out else ["crag_id"])


if __name__ == "__main__":
    main()
