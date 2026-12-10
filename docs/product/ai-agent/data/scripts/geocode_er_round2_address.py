"""Round 2：沒有座標的急救責任醫院，只用「地址」再查一次 Nominatim（ODbL）。

用法（在 data/）：python3 -I scripts/geocode_er_round2_address.py
- 讀 processed/er_hospitals_tw.csv，只處理 lat 為空的列。
- 地址先清理（取第一段、去掉「里」「鄰」、去掉樓層），產生數個查詢字串；每秒最多 1 次。
- 只接受：同縣市，且結果是門牌層級（addresstype house/building，或類型為 hospital/clinic 等 POI）。
  道路層級的結果不寫入，只留在快取 raw/osm/er_geocode_round2_address.json 供人工判斷。
- 寫回 lat/lng，geocode_method = nominatim:address_r2(<query 種類>)。
"""
import csv
import json
import os
import re
import time
import urllib.parse
import urllib.request

PATH = "processed/er_hospitals_tw.csv"
CACHE = "raw/osm/er_geocode_round2_address.json"
UA = {"User-Agent": "data-prep-script/1.0 (open-data geocoding, low volume)"}
HOUSE_TYPES = {"house", "building", "hospital", "clinic", "doctors", "amenity"}


def search(params):
    p = {"format": "jsonv2", "countrycodes": "tw", "limit": 5, "accept-language": "zh-TW", "addressdetails": 1}
    p.update(params)
    url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(p)
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        out = json.loads(r.read().decode("utf-8"))
    time.sleep(1.2)
    return out


def variants(addr):
    a = re.split(r"[;；、,，]|及", addr)[0].strip()
    a = a.replace("台", "臺")
    out = [("raw", a)]
    b = re.sub(r"[^市縣區鄉鎮路街段巷弄號]{1,4}里(?=\d|[^\d]*?(路|街|大道))", "", a)  # 去掉「XX里」
    b = re.sub(r"\d+鄰", "", b)
    if b != a:
        out.append(("no_li", b))
    m = re.match(r"(.*?\d+(之\d+)?號)", b)
    if m and m.group(1) != b:
        out.append(("to_number", m.group(1)))
    # 第一個號碼（例：中山南路7、8號 → 中山南路7號）
    c = re.sub(r"(\d+)[、,]\d+號", r"\1號", b)
    if c != b:
        out.append(("first_number", c))
    # 結構化查詢：street=路名+門牌，city=縣市
    m = re.match(r"^(..[市縣])(.+?[區鄉鎮市])?(.*?(路|街|大道)(.{1,3}段)?)(\d+(之\d+)?)號", c)
    if m:
        out.append(("structured", {"street": f"{m.group(6)} {m.group(3)}", "city": m.group(1), "country": "Taiwan"}))
    return out


def township(addr):
    m = re.match(r"^..[市縣](.{1,3}?[區鄉鎮市])", addr.replace("台", "臺"))
    return m.group(1) if m else ""


def ok(res, county, addr=""):
    dn = res.get("display_name", "").replace("台", "臺")
    if county.replace("台", "臺") not in dn:
        return False
    t = township(addr)
    if t and t not in dn:  # 鄉鎮市區也要一致（避免同路名跨鄉鎮誤配）
        return False
    return res.get("addresstype") in HOUSE_TYPES or res.get("type") in HOUSE_TYPES or res.get("category") == "amenity"


def main():
    cache = json.load(open(CACHE, encoding="utf-8")) if os.path.exists(CACHE) else {}
    rows = list(csv.DictReader(open(PATH, encoding="utf-8")))
    for r in rows:
        if r["lat"]:
            continue
        key = r["county"] + "|" + r["name_in_er_list"]
        if not r["address"]:
            cache[key] = {"hit": None, "note": "no_address_in_source"}
            r["geocode_method"] = "not_found(no_address)"
            continue
        if key not in cache:
            tried = []
            hit = None
            for kind, q in variants(r["address"]):
                try:
                    res = search(q if isinstance(q, dict) else {"q": q})
                except Exception as e:
                    res = []
                    print("error", q, e)
                tried.append({"kind": kind, "q": q, "results": [
                    {k: x.get(k) for k in ("lat", "lon", "display_name", "addresstype", "type", "category")} for x in res[:3]]})
                good = [x for x in res if ok(x, r["county"], r["address"])]
                if good:
                    hit = {"lat": good[0]["lat"], "lng": good[0]["lon"], "kind": kind,
                           "display_name": good[0]["display_name"], "addresstype": good[0].get("addresstype")}
                    break
            cache[key] = {"hit": hit, "tried": tried}
            json.dump(cache, open(CACHE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            print(key, "->", hit and hit["display_name"])
        hit = cache[key].get("hit")
        if hit and not ok({"display_name": hit["display_name"], "addresstype": "house"}, r["county"], r["address"]):
            hit = None
            for t in cache[key].get("tried", []):
                for x in t["results"]:
                    if ok(x, r["county"], r["address"]):
                        hit = {"lat": x["lat"], "lng": x["lon"], "kind": t["kind"], "display_name": x["display_name"]}
                        break
                if hit:
                    break
            cache[key]["hit"] = hit
        if hit:
            r["lat"], r["lng"] = hit["lat"], hit["lng"]
            r["geocode_method"] = f"nominatim:address_r2({hit['kind']})"
        else:
            r["geocode_method"] = "not_found" if r["address"] else "not_found(no_address)"
    json.dump(cache, open(CACHE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    with open(PATH, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    print("with coords:", sum(1 for r in rows if r["lat"]), "/", len(rows))


if __name__ == "__main__":
    main()
