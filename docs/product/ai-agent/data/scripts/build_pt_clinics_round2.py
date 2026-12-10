"""Round 2：物理治療所補齊雙北以外縣市。

用法（在 data/）：python3 -I scripts/build_pt_clinics_round2.py
輸入：
  processed/pt_clinics.round1.csv                      round 1（健保名冊＋北市＋新北，182 家）
  raw/taichung/pt_ot_institutions.csv                  臺中市衛生局 物理治療所及職能治療所（data.gov.tw 84979，只取名稱含「物理」者）
  raw/hsinchu_county/medical_institutions.csv          新竹縣衛生局 醫事機構名冊（data.gov.tw 42434，Big5，只取機構類別＝物理治療機構）
  raw/ptunion/clinic.html                              中華民國物理治療師全國聯合會「台灣物理治療所地圖」https://www.pt.org.tw/clinic（更新日期 2026-11-26）
輸出：
  processed/pt_clinics.csv                             合併結果（新增 fee_type、clinic_form、license_ok 欄）
  processed/pt_clinics_coverage_by_county.csv          各縣市 round1 / round2 家數與來源
規則：
  - 同縣市、名稱正規化後相同視為同一家（去空白、臺／台統一）。
  - 只收機構名稱、地址、機構電話；09 開頭的手機號碼不收（多為負責人個人手機）。
  - 全聯會網站沒有標示開放授權：只來自該站的列 license_ok=0，上線前要取得同意或改用政府資料。
"""
import csv
import html
import re

R = "2026-12-10"
GOV = "政府資料開放授權條款-第1版"
PTU = "中華民國物理治療師全國聯合會網站公開資訊（未標示開放授權，內部參照）"
COUNTIES = ["臺北市", "新北市", "桃園市", "臺中市", "臺南市", "高雄市", "基隆市", "新竹市", "嘉義市", "新竹縣", "苗栗縣",
            "彰化縣", "南投縣", "雲林縣", "嘉義縣", "屏東縣", "宜蘭縣", "花蓮縣", "臺東縣", "澎湖縣", "金門縣", "連江縣"]


def tw(s):
    return (s or "").replace("台", "臺").strip()


def norm(name):
    return re.sub(r"\s+", "", tw(name))


def phone_ok(p):
    p = (p or "").strip()
    return "" if re.sub(r"\D", "", p).startswith("09") else p


def split(addr):
    a = tw(re.sub(r"^(None|\d{3,6}(\.0)?)", "", (addr or "").strip()))
    a = re.sub(r"^(..[縣市])\1", r"\1", a)  # 「臺北市臺北市」→「臺北市」
    m = re.match(r"(.{2}[縣市])(.{1,4}?[鄉鎮市區])?", a)
    return a, (m.group(1) if m else ""), ((m.group(2) or "") if m else "")


def main():
    rows = list(csv.DictReader(open("processed/pt_clinics.round1.csv", encoding="utf-8")))
    for r in rows:
        r.update({"fee_type": "健保" if r["nhi_contracted"] == "1" else "", "clinic_form": "", "license_ok": "1"})
    idx = {(r["county"], norm(r["name"])): r for r in rows}
    before = {}
    for r in rows:
        before[r["county"]] = before.get(r["county"], 0) + 1

    def add(name, county, district, addr, phone, src, lic, code="", fee="", form=""):
        k = (county, norm(name))
        if k in idx:
            r = idx[k]
            if src not in r["sources"]:
                r["sources"] += "|" + src
            if lic == GOV:
                r["license_ok"] = "1"
            r["fee_type"] = r["fee_type"] or fee
            r["clinic_form"] = r["clinic_form"] or form
            r["address"] = r["address"] or addr
            r["phone"] = r["phone"] or phone
            r["inst_code"] = r["inst_code"] or code
            return
        r = {"inst_code": code, "name": name.strip(), "county": county, "district": district, "address": addr,
             "phone": phone, "nhi_contracted": "1" if fee == "健保" else "", "sources": src, "license": lic,
             "retrieved_date": R, "fee_type": fee, "clinic_form": form, "license_ok": "1" if lic == GOV else "0"}
        rows.append(r)
        idx[k] = r

    # 臺中市（地址欄省略「臺中」兩字，例如「市東區…」）
    for x in csv.DictReader(open("raw/taichung/pt_ot_institutions.csv", encoding="utf-8-sig")):
        n = x["機構名稱"]
        if "物理" not in n:
            continue
        a = tw(x["地址"])
        if a.startswith("市"):
            a = "臺中" + a
        a, c, d = split(a)
        add(n, "臺中市", d, a, "", "臺中市衛生局(data.gov.tw 84979)", GOV, code=x["機構代碼"])

    # 新竹縣
    for x in csv.DictReader(open("raw/hsinchu_county/medical_institutions.csv", encoding="big5", errors="replace")):
        if x["機構類別"].strip() not in ("物理治療所", "物理治療機構"):
            continue
        a, c, d = split(x["地址"])
        add(x["機構名稱"], "新竹縣", x["鄉鎮市區"].strip() or d, a, phone_ok(x["電話"]),
            "新竹縣衛生局(data.gov.tw 42434)", GOV)

    # 全聯會地圖
    s = open("raw/ptunion/clinic.html", encoding="utf-8").read()
    ptu_counts = {}
    for blk in re.findall(r'<li class="map_block">(.*?)(?=<li class="map_block">|</div>\s*</div>\s*$)', s, re.S):
        t = re.search(r'content_title04">\s*(\S+)\s+(\d+)家', blk)
        if not t:
            continue
        county = tw(t.group(1))
        if county not in COUNTIES:  # 網站把「臺東市」當成縣市標題
            county = {"臺東市": "臺東縣"}.get(county, county)
        ptu_counts[county] = ptu_counts.get(county, 0) + int(t.group(2))
        for ul in re.findall(r'<ul class="block_list_table">(.*?)</ul>', blk, re.S):
            f = {k: html.unescape(v).strip() for k, v in re.findall(r'data-title="([^"]+):">(.*?)</li>', ul, re.S)}
            if not f.get("機構名稱"):
                continue
            a, c, d = split(f.get("地址", ""))
            add(f["機構名稱"], county, d, a, phone_ok(f.get("電話")), "物理治療師全聯會 pt.org.tw/clinic(2026-11-26)",
                PTU, fee=f.get("收費標準", ""), form=f.get("機構類別", ""))

    fields = ["inst_code", "name", "county", "district", "address", "phone", "nhi_contracted", "fee_type", "clinic_form",
              "sources", "license", "license_ok", "retrieved_date"]
    rows.sort(key=lambda r: (COUNTIES.index(r["county"]) if r["county"] in COUNTIES else 99, r["district"], r["name"]))
    with open("processed/pt_clinics.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)

    cov = []
    for c in COUNTIES + sorted(set(r["county"] for r in rows) - set(COUNTIES)):
        rs = [r for r in rows if r["county"] == c]
        cov.append({"county": c, "round1": before.get(c, 0), "round2": len(rs),
                    "round2_license_ok": sum(r["license_ok"] == "1" for r in rs),
                    "ptunion_listed": ptu_counts.get(c, ""),
                    "gov_list_source": {"臺北市": "臺北市衛生局 133376", "新北市": "新北市衛生局 124486",
                                        "臺中市": "臺中市衛生局 84979", "新竹縣": "新竹縣衛生局 42434"}.get(c, "（僅健保特約名冊）")})
    with open("processed/pt_clinics_coverage_by_county.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(cov[0].keys()))
        w.writeheader()
        w.writerows(cov)
    print("pt_clinics:", len(rows), "license_ok:", sum(r["license_ok"] == "1" for r in rows))
    for x in cov:
        print(x)


if __name__ == "__main__":
    main()
