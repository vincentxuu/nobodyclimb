"""P3 裝備通路：research/gear-shops.json ＋ 品牌官方經銷頁（Petzl 台灣、Black Diamond 台灣）→ gear_shops.csv。

輸入（在 data/ 目錄）：
  ../research/gear-shops.json
  raw/gear-shops/petzltw_dealers.txt     https://www.petzltw.com/pages/經銷店鋪（頁面文字）
  raw/gear-shops/bd_city/s*.txt          https://www.blackdiamondequipment.com.tw/location.php 各縣市頁（頁面文字）
用法：python3 -I scripts/build_gear_shops.py
不收價格；店家電話是公開門市電話。
"""
import csv
import glob
import json
import os
import re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
RAW = os.path.join(ROOT, "raw", "gear-shops")
OUT = os.path.join(ROOT, "processed")
R = "2026-12-10"
PETZL_URL = "https://www.petzltw.com/pages/%E7%B6%93%E9%8A%B7%E5%BA%97%E9%8B%AA"
BD_URL = "https://www.blackdiamondequipment.com.tw/location.php"


def tw(s):
    return (s or "").replace("台", "臺")


def split_addr(a):
    a = tw(re.sub(r"^\d{3,6}", "", (a or "").strip()))
    m = re.match(r"(.{2}[縣市])(.{1,4}?[鄉鎮市區])", a)
    return (m.group(1), m.group(2)) if m else ("", "")


def addr_key(a):
    a = tw(re.sub(r"^\d{3,6}", "", (a or "").replace(" ", "")))
    a = re.sub(r"[^一-鿿\d]", "", a)
    a = re.sub(r"[一-鿿]{1,3}里", "", a)  # BD 地址常多寫「里」
    m = re.search(r"(.{2}[縣市]).*?([^\d]{2,8}?[路街])(.*?\d+號)", a)
    return (m.group(1) + m.group(2) + re.sub(r"\D*(\d+號)$", r"\1", m.group(3))) if m else a


def main():
    shops = []
    d = json.load(open(os.path.join(ROOT, "..", "research", "gear-shops.json"), encoding="utf-8"))
    for s in d["shops"]:
        shops.append({
            "name": s["name"], "type": s["type"], "region": s["region"], "city": tw(s["city"]),
            "district": s["district"], "address": s["address"], "phone": "", "website": s["url"],
            "main_brands": "|".join(s["main_brands"]), "climbing_focus": "",
            "can_try_on_shoes": s["can_try_on_shoes"], "resole_service": s["resole_service"],
            "is_gym_proshop": s["is_gym_proshop"], "official_distributor_for": "|".join(s["official_distributor_for"]),
            "brand_dealer_lists": "", "source_urls": "|".join(s["source_urls"]),
            "last_verified": s["last_verified"], "notes": s["notes"], "origin": "research/gear-shops.json",
        })

    # Petzl 台灣經銷：店名／電話／地址／商品線 四行一組
    lines = [x.strip() for x in open(os.path.join(RAW, "petzltw_dealers.txt"), encoding="utf-8") if x.strip()]
    petzl = []
    i = 0
    while i < len(lines) - 3:
        name, phone, addr, line = lines[i:i + 4]
        if re.match(r"^[\d\-() ]{6,}$", phone) and re.search(r"[縣市]", addr) and ("系列" in line or "＆" in line or "&" in line):
            petzl.append((name, phone, addr, line))
            i += 4
        else:
            i += 1

    # BD 台灣門市：「門市名稱>> / 電話 / 位置 / 營業時間」
    bd = []
    for f in sorted(glob.glob(os.path.join(RAW, "bd_city", "s*.txt"))):
        L = [x.strip() for x in open(f, encoding="utf-8") if x.strip()]
        for j, x in enumerate(L):
            if x.startswith("門市名稱>>"):
                name = x.replace("門市名稱>>", "").strip()
                phone = L[j + 1].replace("電話", "").strip() if j + 1 < len(L) else ""
                addr = L[j + 2].replace("位置", "").strip() if j + 2 < len(L) else ""
                bd.append((name, phone, addr))
    bd = list(dict.fromkeys(bd))

    index = {}
    for s in shops:
        if s["address"]:
            index[addr_key(s["address"])] = s

    def add(name, phone, addr, brand, url, focus, note):
        k = addr_key(addr)
        if k in index:
            s = index[k]
            s["brand_dealer_lists"] = "|".join(sorted(set(filter(None, s["brand_dealer_lists"].split("|") + [brand]))))
            if brand not in s["main_brands"].split("|"):
                s["main_brands"] = "|".join(filter(None, s["main_brands"].split("|") + [brand]))
            if url not in s["source_urls"]:
                s["source_urls"] += "|" + url
            s["phone"] = s["phone"] or phone
            if focus and not s["climbing_focus"]:
                s["climbing_focus"] = focus
            return
        city, dist = split_addr(addr)
        s = {"name": name, "type": "實體", "region": "TW", "city": city, "district": dist, "address": addr,
             "phone": phone, "website": "", "main_brands": brand, "climbing_focus": focus,
             "can_try_on_shoes": "unknown", "resole_service": "unknown",
             "is_gym_proshop": "Y" if "攀岩館" in name or "岩究所" in name else "N",
             "official_distributor_for": "", "brand_dealer_lists": brand, "source_urls": url,
             "last_verified": "2026-12", "notes": note, "origin": brand + " 官方經銷頁"}
        shops.append(s)
        index[k] = s

    for name, phone, addr, line in petzl:
        focus = "Y" if ("攀岩" in line or line == "全系列產品") else "N"
        add(name, phone, addr, "Petzl", PETZL_URL, focus, f"Petzl 經銷商品線：{line}")
    for name, phone, addr in bd:
        add(name, phone, addr, "Black Diamond", BD_URL, "",
            "Black Diamond 門市通路（含登山、跑步店，攀岩品項不一定齊全）")

    for n, s in enumerate(shops, 1):
        s["shop_id"] = f"shop-{n:03d}"
        s["retrieved_date"] = R
        if s["is_gym_proshop"] == "Y" and not s["climbing_focus"]:
            s["climbing_focus"] = "Y"
    fields = ["shop_id", "name", "type", "region", "city", "district", "address", "phone", "website", "main_brands",
              "climbing_focus", "can_try_on_shoes", "resole_service", "is_gym_proshop", "official_distributor_for",
              "brand_dealer_lists", "source_urls", "last_verified", "notes", "origin", "retrieved_date"]
    with open(os.path.join(OUT, "gear_shops.csv"), "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(shops)

    sales = d["sales"]
    keys = sorted({k for s in sales for k in s})
    with open(os.path.join(OUT, "gear_sales_calendar.csv"), "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=keys + ["retrieved_date"])
        w.writeheader()
        for s in sales:
            w.writerow({**{k: ("|".join(map(str, v)) if isinstance(v, list) else v) for k, v in s.items()}, "retrieved_date": R})
    print("petzl", len(petzl), "bd", len(bd), "-> gear_shops", len(shops), "| sales", len(sales))


if __name__ == "__main__":
    main()
