"""急救責任醫院地理編碼（OpenStreetMap Nominatim，ODbL）。

用法：python3 -I scripts/geocode_er_nominatim.py processed/er_hospitals_tw.csv raw/osm/er_geocode_cache.json
- 每秒最多 1 次請求（Nominatim 使用政策），結果快取在 JSON，重跑只查缺的。
- 依序嘗試：去掉法人前綴的院名＋縣市 → 院名 → 地址；只接受落在同縣市的結果。
- 查到的座標寫回 CSV 的 lat / lng，另加 geocode_method 欄。
"""
import csv
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

# 第一輪查不到、但離岩場近或屬重度級的醫院：改用常用簡稱再查一次
ALT_QUERIES = {
    "醫療財團法人臺灣區煤礦業基金會臺灣礦工醫院": ["臺灣礦工醫院", "礦工醫院 暖暖"],
    "三軍總醫院基隆分院附設民眾診療服務處": ["三軍總醫院基隆分院"],
    "醫療財團法人羅許基金會羅東博愛醫院": ["羅東博愛醫院", "博愛醫院 羅東"],
    "宜蘭仁愛醫療財團法人宜蘭仁愛醫院": ["宜蘭仁愛醫院", "仁愛醫院 宜蘭"],
    "醫療財團法人徐元智先生醫藥基金會亞東紀念醫院": ["亞東紀念醫院", "亞東醫院"],
    "衛生福利部樂生療養院": ["樂生療養院", "樂生醫院"],
    "天主教耕莘醫療財團法人耕莘醫院安康院區": ["耕莘醫院安康院區", "安康院區 耕莘"],
    "光田醫療社團法人光田綜合醫院大甲院區": ["光田綜合醫院大甲院區", "光田醫院 大甲"],
    "光田醫療社團法人光田綜合醫院向上院區": ["光田綜合醫院向上院區", "光田醫院 向上"],
    "童綜合醫療社團法人童綜合醫院": ["童綜合醫院"],
    "中國醫藥大學附設醫院中國醫藥大學兒童醫院": ["中國醫藥大學附設醫院"],
    "國軍臺中總醫院中清分院附設民眾診療服務處": ["國軍臺中總醫院中清分院", "中清分院"],
    "天主教中華聖母修女會醫療財團法人天主教聖馬爾定醫院": ["聖馬爾定醫院"],
    "臺中榮民總醫院嘉義分院": ["嘉義榮民醫院", "臺中榮總嘉義分院"],
    "衛生福利部嘉義醫院": ["嘉義醫院 北港路", "部立嘉義醫院"],
    "衛生福利部朴子醫院": ["朴子醫院"],
    "臺南市立安南醫院-委託中國醫藥大學興建經營": ["安南醫院"],
    "財團法人私立高雄醫學大學附設中和紀念醫院": ["高雄醫學大學附設中和紀念醫院", "高醫附設醫院", "中和紀念醫院"],
    "國軍左營總醫院附設民眾診療服務處": ["國軍左營總醫院", "左營總醫院"],
    "天主教聖功醫療財團法人聖功醫院": ["聖功醫院"],
    "財團法人私立高雄醫學大學附設高醫岡山醫院": ["高醫岡山醫院", "岡山醫院"],
    "國軍左營總醫院岡山分院附設民眾診療服務處": ["國軍岡山醫院", "左營總醫院岡山分院"],
    "衛生福利部恆春旅遊醫院": ["恆春旅遊醫院", "恆春醫院"],
}

UA = {"User-Agent": "data-prep-script/1.0 (open-data geocoding, low volume)"}
PREFIXES = ["醫療財團法人", "醫療社團法人", "財團法人", "社團法人", "附設民眾診療服務處"]


def short_name(n):
    n = re.sub(r"[(（〈].*?[)）〉]", "", n)
    n = n.split("/")[0].split("／")[0]
    # 去掉「XX醫療財團法人」這類法人前綴
    for p in PREFIXES:
        if p in n:
            n = n.split(p)[-1] if not n.endswith(p) else n.replace(p, "")
    return n.strip()


def search(q):
    url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
        {"q": q, "format": "jsonv2", "countrycodes": "tw", "limit": 5, "accept-language": "zh-TW"})
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        out = json.loads(r.read().decode("utf-8"))
    time.sleep(1.1)
    return out


def county_ok(res, county):
    dn = res.get("display_name", "").replace("台", "臺")
    return county.replace("台", "臺") in dn


def main(path, cache_path):
    os.makedirs(os.path.dirname(cache_path), exist_ok=True)
    cache = json.load(open(cache_path, encoding="utf-8")) if os.path.exists(cache_path) else {}
    rows = list(csv.DictReader(open(path, encoding="utf-8")))
    for r in rows:
        key = r["county"] + "|" + r["name_in_er_list"]
        if cache.get(key) is None and r["name_in_er_list"] in ALT_QUERIES and not cache.get(key + "|alt_done"):
            for q in ALT_QUERIES[r["name_in_er_list"]]:
                try:
                    res = [x for x in search(q) if county_ok(x, r["county"])]
                except Exception as e:
                    res = []
                    print("error", q, e)
                if res:
                    x = res[0]
                    cache[key] = {"lat": x["lat"], "lng": x["lon"], "method": "nominatim:alt_name",
                                  "osm": f"{x.get('osm_type')}/{x.get('osm_id')}", "display_name": x["display_name"]}
                    break
            cache[key + "|alt_done"] = True
            json.dump(cache, open(cache_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        if key not in cache:
            sn = short_name(r["name_in_er_list"])
            tries = [("name+county", f"{sn} {r['county']}"), ("name", sn)]
            if r["address"]:
                tries.append(("address", re.sub(r"[;；、].*$", "", r["address"])))
            hit = None
            for method, q in tries:
                try:
                    res = search(q)
                except Exception as e:  # 網路錯誤：記下並跳過
                    res = []
                    print("error", q, e)
                res = [x for x in res if county_ok(x, r["county"])]
                hosp = [x for x in res if x.get("type") in ("hospital", "clinic") or x.get("category") == "amenity"]
                pick = (hosp or (res if method == "address" else []))[:1]
                if pick:
                    hit = {"lat": pick[0]["lat"], "lng": pick[0]["lon"], "method": "nominatim:" + method,
                           "osm": f"{pick[0].get('osm_type')}/{pick[0].get('osm_id')}", "display_name": pick[0]["display_name"]}
                    break
            cache[key] = hit
            json.dump(cache, open(cache_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        hit = cache[key]
        r["lat"] = hit["lat"] if hit else ""
        r["lng"] = hit["lng"] if hit else ""
        r["geocode_method"] = hit["method"] if hit else "not_found"
    fields = list(rows[0].keys())
    with open(path, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    print(sum(1 for r in rows if r["lat"]), "/", len(rows), "geocoded")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
