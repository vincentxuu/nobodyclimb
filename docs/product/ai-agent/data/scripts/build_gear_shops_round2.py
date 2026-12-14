"""Round 2：gear_shops.csv ＝ round1 備份 ＋ 攀岩品項判定 ＋ 其他品牌台灣經銷頁合併。

輸入（在 data/ 目錄）：
  processed/gear_shops.round1.csv                 round 1 結果（不修改）
  raw/gear-shops/climbing_focus_round2.csv        人工／agent 查證的判定表（shop_id 或 name 對應）
  raw/gear-shops/mammut_tw_dealer_{9,10,11,14,16}.html  https://www.mammut.tw/do_seldealerd.php（POST id=區域）
  raw/gear-shops/mammut_tw_storelocator.html      https://www.mammut.tw/storelocator（直營通路）
  raw/gear-shops/tsiaplus_165.html                https://www.tsiaplus.com.tw/pages/165（Mad Rock 全台據點）
  raw/gear-shops/parsed/*_dealers.csv             其他品牌經銷頁解析結果
    （brand,shop_name,address,phone,website,dealer_type,source_url,notes）
輸出：processed/gear_shops.csv
用法：python3 -I scripts/build_gear_shops_round2.py
只收店名、地址、公開門市電話、網站；不收個人姓名與手機號碼。
"""
import csv
import glob
import html
import os
import re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
RAW = os.path.join(ROOT, "raw", "gear-shops")
OUT = os.path.join(ROOT, "processed")
R = "2026-12-10"
MAMMUT_URL = "https://www.mammut.tw/storelocator"
MADROCK_URL = "https://www.tsiaplus.com.tw/pages/165"
# 本輪（2026-12-10）實際抓取過的品牌經銷頁；仍被列名者視為營業中
DEALER_PAGES = {
    "https://www.petzltw.com/pages/%E7%B6%93%E9%8A%B7%E5%BA%97%E9%8B%AA",
    "https://www.blackdiamondequipment.com.tw/location.php",
    MAMMUT_URL, MADROCK_URL,
    "https://beal-ropes.tw/pages/%E6%88%B6%E5%A4%96%E7%B6%93%E9%8A%B7%E9%80%9A%E8%B7%AF",
    "https://www.oai.com.tw/dealer-singingrock",
}
VALID = {"yes", "partial", "no", "unknown"}
# 品牌本身是攀岩鞋／繩／吊帶品牌，列為經銷即代表至少有該品牌攀岩品項
CLIMB_BRANDS = {"Mad Rock", "La Sportiva", "Scarpa", "Edelrid", "Beal", "Ocun", "Wild Country", "DMM",
                "Tenaya", "Five Ten", "Evolv", "Unparallel", "C.A.M.P.", "Climbing Technology", "Metolius",
                "Edelweiss", "Sterling", "Kong", "Singing Rock", "Butora"}


def tw(s):
    return (s or "").replace("台", "臺")


def split_addr(a):
    a = tw(re.sub(r"^\d{3,6}", "", (a or "").strip())).replace("巿", "市")
    m = re.match(r"(.{2}[縣市])(.{1,3}區|.{1,3}?[鄉鎮市](?!區))?", a)
    if not m:
        return ("", "")
    d = m.group(2) or ""
    return (m.group(1), "" if re.search(r"[路街]", d) else d)


CN = {"一": "1", "二": "2", "三": "3", "四": "4", "五": "5", "六": "6", "七": "7", "八": "8", "九": "9", "十": "10"}


def addr_key(a):
    """城市＋路名＋段巷弄號（去郵遞區號、行政區、里鄰、樓層）。"""
    a = tw(re.sub(r"^\d{3,6}", "", (a or "").replace(" ", "").replace("巿", "市")))
    a = re.sub(r"(\d)\s*[-－]\s*(\d)", r"\1之\2", a)
    a = re.sub(r"[^一-鿿\d]", "", a)
    m = re.match(r"^(.{2}[縣市])?(.{1,3}區|.{1,3}?[鄉鎮市](?!區))?(.*)$", a)
    city, rest = (m.group(1) or ""), m.group(3)
    rest = re.sub(r"^[一-鿿]{1,3}里", "", rest)
    rest = re.sub(r"\d+鄰", "", rest)
    rest = re.sub(r"([一二三四五六七八九十])段", lambda x: CN[x.group(1)] + "段", rest)
    m = re.search(r"(.*?(?:大道|路|街))(.*?\d+(?:之\d+)?號)", rest)
    return city + (m.group(1) + m.group(2) if m else rest)


STOP = set(("戶外 用品 登山 休閒 專賣 賣店 生活 旅遊 有限 公司 門市 品牌 專區 運動 體育 露營 精品 品社 "
             # 百貨商場與地名：同一商場內不同品牌櫃位不可因此視為同店
             "sogo lalaport city mega outlet park mitsui gw 百貨 購物 物中 中心 新光 光三 三越 越台 遠東 東巨 巨城 "
             "夢時 時代 台茂 大遠 遠百 新天 天地 信義 忠孝 南紡 "
             "台北 臺北 新北 台中 臺中 台南 臺南 高雄 桃園 新竹 嘉義 彰化 宜蘭 花蓮 屏東 苗栗 南投 雲林").split())


def name_sim(a, b):
    def toks(x):
        x = re.sub(r"[(（【].*?[)）】]", "", x)  # 括號內多為分店／商場名
        x = re.sub(r"\s+", "", x).lower()
        bi = {x[i:i + 2] for i in range(len(x) - 1) if re.match(r"[一-鿿]{2}", x[i:i + 2])} - STOP
        return bi | set(re.findall(r"[a-z]{3,}", x))
    return bool(toks(a) & toks(b))


def akey_nocity(a):
    return re.sub(r"^.{2}[縣市]", "", addr_key(a))


def nkey(n):
    return re.sub(r"\s+", "", re.sub(r"[(（【].*?[)）】]", "", n or "")).lower()


def digits(p):
    return re.sub(r"\D", "", p or "")


def clean_phone(p):
    p = (p or "").strip()
    return "" if re.match(r"^\(?09", p) or digits(p).startswith("09") or p in ("..", "") else p


def read_csv(path):
    with open(path, encoding="utf-8", newline="") as fh:
        return list(csv.DictReader(fh))


def parse_mammut():
    out = []
    files = [os.path.join(RAW, "mammut_tw_storelocator.html")] + sorted(glob.glob(os.path.join(RAW, "mammut_tw_dealer_*.html")))
    for f in files:
        if not os.path.exists(f):
            continue
        region = re.search(r"dealer_(\d+)", f)
        s = open(f, encoding="utf-8", errors="ignore").read()
        for li in re.findall(r"<li>(.*?)</li>", s, re.S):
            def g(c):
                m = re.search(r'class="' + c + r'">(.*?)</div>', li, re.S)
                return html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip() if m else ""
            name, addr, tel = re.sub(r"\s+", " ", g("storenamae")), g("add"), g("tel")
            w = re.search(r'class="web">\s*<a href="([^"]*)"', li)
            if not name or addr.startswith("http"):  # 官方旗艦館、MOMO 等線上通路
                continue
            t = "攀岩館" if region and region.group(1) == "16" else ("直營" if name.startswith("MAMMUT") else "實體")
            out.append({"brand": "Mammut", "shop_name": name, "address": addr, "phone": tel,
                        "website": w.group(1) if w else "", "dealer_type": t, "source_url": MAMMUT_URL,
                        "notes": "Mammut 官網列為攀岩館品牌專區（攀岩裝備授權通路）" if t == "攀岩館" else ""})
    return out


def parse_madrock():
    f = os.path.join(RAW, "tsiaplus_165.html")
    if not os.path.exists(f):
        return []
    s = open(f, encoding="utf-8", errors="ignore").read()
    t = re.sub(r"<script.*?</script>|<style.*?</style>", "", s, flags=re.S)
    t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    t = re.sub(r"\s+", " ", t)
    t = t[t.find("Mad Rock 全台據點", t.find("聯絡我們")):t.find("我們的故事")]
    t = re.sub(r"▍[^▎]*?(?=▎|$)", " ", t)
    parts = [p.strip() for p in t.split("▎")]
    out = []
    i = 0
    while i < len(parts) - 1:
        name, rest = parts[i], parts[i + 1]
        m = re.match(r"^([\d\-() ]{7,})?\s*(.*)$", rest)
        if name and m and (m.group(1) or re.search(r"[縣市]", m.group(2) or "")):
            out.append({"brand": "Mad Rock", "shop_name": name, "address": (m.group(2).split() or [""])[0],
                        "phone": (m.group(1) or "").strip(), "website": "", "dealer_type": "實體",
                        "source_url": MADROCK_URL, "notes": "岳達國際 Mad Rock 全台據點"})
            i += 2
        elif name and not rest and i + 2 < len(parts):  # 「Mega STONE Climbing Gym ▎ 新北市…」電話空白
            out.append({"brand": "Mad Rock", "shop_name": name, "address": parts[i + 2] if re.search(r"[縣市]", parts[i + 2]) else "",
                        "phone": "", "website": "", "dealer_type": "實體", "source_url": MADROCK_URL,
                        "notes": "岳達國際 Mad Rock 全台據點"})
            i += 3
        else:
            i += 1
    # 處理「▎ 名稱 ▎ (空) 地址」格式：名稱後緊接地址
    fixed = []
    for d in out:
        if not d["address"] and not d["phone"]:
            m = re.match(r"^(.*?)\s+((?:新北|台北|臺北|台中|臺中|台南|臺南|高雄|桃園)市.*)$", d["shop_name"])
            if m:
                d["shop_name"], d["address"] = m.group(1), m.group(2)
        fixed.append(d)
    return fixed


def parse_others():
    out = []
    for f in sorted(glob.glob(os.path.join(RAW, "parsed", "*_dealers.csv"))):
        for d in read_csv(f):
            if d.get("shop_name") and d.get("brand"):
                out.append(d)
    return out


def main():
    rows = read_csv(os.path.join(OUT, "gear_shops.round1.csv"))
    fields = list(rows[0].keys())
    i = fields.index("climbing_focus") + 1
    fields[i:i] = ["climbing_focus_evidence", "climbing_focus_source", "climbing_focus_checked"]
    fields += ["status", "closed_at", "status_source", "status_checked_at", "deleted_at"]
    for r in rows:
        r["climbing_focus_round1"] = r["climbing_focus"]
        r["climbing_focus"] = ""

    by_addr, by_phone, by_name, by_web = {}, {}, {}, {}

    def host(u):
        m = re.match(r"https?://(?:www\.)?([^/]+)", (u or "").strip())
        return m.group(1).lower() if m else ""

    def index(r):
        if r["address"]:
            by_addr.setdefault(akey_nocity(r["address"]), []).append(r)
        if digits(r["phone"]) and r["city"]:
            by_phone.setdefault((digits(r["phone"]), tw(r["city"])), r)
        by_name.setdefault(nkey(r["name"]), r)
        cjk = re.sub(r"[^一-鿿]", "", nkey(r["name"]))
        if len(cjk) >= 3 and cjk != nkey(r["name"]):
            by_name.setdefault(cjk, r)  # 「登山友 Ting San Iou」→「登山友」
        if host(r["website"]) and not addr_key(r["address"]).endswith("號"):
            by_web.setdefault(host(r["website"]), r)  # 只給沒有實體地址的電商列

    for r in rows:
        index(r)

    dealers = parse_mammut() + parse_madrock() + parse_others()
    seen = set()
    n_next = len(rows)
    stats = {}
    for d in dealers:
        brand, url = d["brand"].strip(), d["source_url"].strip()
        addr, phone = d["address"].strip(), clean_phone(d.get("phone"))
        key = (brand, akey_nocity(addr) if addr else d["shop_name"])
        if key in seen:
            continue
        seen.add(key)
        city, dist = split_addr(addr)
        # 同址但店名無共同字詞者視為不同店（百貨／商場同址不同櫃位）
        r = next((x for x in by_addr.get(akey_nocity(addr), []) if name_sim(x["name"], d["shop_name"])), None) if addr else None
        r = r or (by_phone.get((digits(phone), tw(city))) if phone and city else None) \
            or by_name.get(nkey(d["shop_name"])) \
            or (by_web.get(host(d.get("website"))) if not addr else None)
        st = stats.setdefault(brand, {"merged": 0, "new": 0})
        if r:
            st["merged"] += 1
            r["brand_dealer_lists"] = "|".join(dict.fromkeys(filter(None, r["brand_dealer_lists"].split("|") + [brand])))
            if brand not in r["main_brands"].split("|"):
                r["main_brands"] = "|".join(filter(None, r["main_brands"].split("|") + [brand]))
            if url not in r["source_urls"].split("|"):
                r["source_urls"] = "|".join(filter(None, [r["source_urls"], url]))
            r["phone"] = r["phone"] or phone
            if addr and "號" not in r["address"]:  # round1 地址待查者補上經銷頁地址
                r["address"] = addr
                r["city"], r["district"] = split_addr(addr)
                index(r)
            r["_dealer_notes"] = r.get("_dealer_notes", []) + ([d["notes"]] if d.get("notes") else [])
            continue
        st["new"] += 1
        n_next += 1
        dt = d.get("dealer_type", "") or "實體"
        r = {f: "" for f in fields}
        r.update({
            "shop_id": f"shop-{n_next:03d}", "name": d["shop_name"].strip(),
            "type": "電商" if dt == "電商" else "實體", "region": "TW", "city": city, "district": dist,
            "address": addr, "phone": phone, "website": d.get("website", "").strip(),
            "main_brands": brand, "can_try_on_shoes": "unknown", "resole_service": "unknown",
            "is_gym_proshop": "Y" if (dt == "攀岩館" or "攀岩" in d["shop_name"] or "Climbing Gym" in d["shop_name"]) else "N",
            "brand_dealer_lists": brand, "source_urls": url, "last_verified": "2026-12",
            "notes": "；".join(filter(None, [f"{brand} 經銷頁通路類型：{dt}", d.get("notes", "")])),
            "origin": f"{brand} dealer page", "retrieved_date": R, "climbing_focus_round1": "",
        })
        rows.append(r)
        index(r)

    # 判定表
    jpath = os.path.join(RAW, "climbing_focus_round2.csv")
    judg = read_csv(jpath) if os.path.exists(jpath) else []
    j_id = {j["shop_id"]: j for j in judg if j.get("shop_id")}
    j_name = {re.sub(r"\s+", "", j["name"]): j for j in judg if j.get("name") and not j.get("shop_id")}
    for r in rows:
        j = j_id.get(r["shop_id"]) or j_name.get(re.sub(r"\s+", "", r["name"]))
        v = (j or {}).get("climbing_focus", "").strip()
        if v in VALID:
            r["climbing_focus"] = v
            r["climbing_focus_evidence"] = j.get("climbing_focus_evidence", "")
            r["climbing_focus_source"] = j.get("climbing_focus_source", "")
            if j.get("website_found") and not r["website"]:
                r["website"] = j["website_found"]
        if r["climbing_focus"] in ("", "unknown"):
            # 後備：官方經銷頁明示攀岩品項
            dl = set(r["brand_dealer_lists"].split("|"))
            petzl_line = re.search(r"Petzl 經銷商品線：([^；|]*)", r["notes"])
            climb = sorted(dl & CLIMB_BRANDS)
            if petzl_line and ("攀岩" in petzl_line.group(1) or "全系列" in petzl_line.group(1)):
                r["climbing_focus"] = "partial"
                r["climbing_focus_evidence"] = f"Petzl 台灣經銷頁列商品線「{petzl_line.group(1)}」；未能從店家官網確認其他攀岩品項"
                r["climbing_focus_source"] = "https://www.petzltw.com/pages/%E7%B6%93%E9%8A%B7%E5%BA%97%E9%8B%AA"
            elif "攀岩裝備授權通路" in "".join(r.get("_dealer_notes", [])) or "攀岩館品牌專區" in "".join(r.get("_dealer_notes", [])):
                r["climbing_focus"] = "partial"
                r["climbing_focus_evidence"] = "Mammut 台灣官網列為攀岩館品牌專區；未能從店家官網確認"
                r["climbing_focus_source"] = MAMMUT_URL
            elif climb:
                src = {"Mad Rock": MADROCK_URL}.get(climb[0], "")
                if not src:
                    src = next((u for u in r["source_urls"].split("|") if u), "")
                r["climbing_focus"] = "partial"
                r["climbing_focus_evidence"] = f"列於 {'/'.join(climb)} 台灣經銷名單（攀岩品牌）；未能從店家官網確認品項深度"
                r["climbing_focus_source"] = src
            else:
                r["climbing_focus"] = "unknown"
                if not r["climbing_focus_evidence"]:
                    r["climbing_focus_evidence"] = "未查證（無官網或未納入本輪查核）"
        r["climbing_focus_checked"] = R

        # 營業狀態（軟刪除：歇業列保留，只填 deleted_at）
        st = (j or {}).get("status", "").strip()
        if st in ("active", "closed", "suspended", "unverified"):
            r["status"], r["closed_at"] = st, (j.get("closed_at") or "").strip()
            r["status_source"] = (j.get("status_source") or r["climbing_focus_source"]).strip()
        else:
            dealer_src = [u for u in r["source_urls"].split("|") if u in DEALER_PAGES]
            if dealer_src:
                r["status"], r["status_source"] = "active", dealer_src[0]  # 本輪抓取的現行品牌經銷頁仍列名
            elif r["climbing_focus"] in ("yes", "partial", "no") and r["climbing_focus_source"]:
                r["status"], r["status_source"] = "active", r["climbing_focus_source"]  # 官網／線上商店仍在營運
            else:
                r["status"], r["status_source"] = "unverified", ""
        r["status_checked_at"] = R
        r["deleted_at"] = (r["closed_at"] or R) if r["status"] == "closed" else ""

    with open(os.path.join(OUT, "gear_shops.csv"), "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)
    print("rows", len(rows))
    for b, s in sorted(stats.items()):
        print(f"  {b}: merged {s['merged']}, new {s['new']}")
    from collections import Counter
    print("climbing_focus", dict(Counter(r["climbing_focus"] for r in rows)))
    print("status", dict(Counter(r["status"] for r in rows)))


if __name__ == "__main__":
    main()
