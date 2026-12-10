"""P1 醫療資料清理：健保特約醫院／診所、物理治療所、急救責任醫院、運動醫學機構。

用法（在 data/ 目錄下）：python3 -I scripts/build_medical.py
輸入：raw/nhia、raw/mohw、raw/taipei、raw/ntpc、raw/tasm（先跑 scripts/download_p1.sh）
輸出：processed/*.csv（UTF-8）
"""
import csv
import difflib
import os
import re

RETRIEVED = "2026-12-10"
TODAY = "20261210"
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
RAW = os.path.join(ROOT, "raw")
OUT = os.path.join(ROOT, "processed")
os.makedirs(OUT, exist_ok=True)

TPE_NTPC = ("臺北市", "新北市")
NHI_LEVEL = {"1": "醫學中心", "2": "區域醫院", "3": "地區醫院", "4": "診所", "A": "物理治療所"}


def load(path, enc="utf-8-sig"):
    with open(path, encoding=enc, newline="") as fh:
        return list(csv.DictReader(fh))


def write(name, rows, fields):
    with open(os.path.join(OUT, name), "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)
    print(f"{name}: {len(rows)}")


def norm_tw(s):
    s = (s or "").strip().replace("台", "臺").replace("　", "").replace(" ", "")
    # 全形數字、字母轉半形
    return s.translate({i: i - 0xFEE0 for i in range(0xFF01, 0xFF5F)})


ADDR_RE = re.compile(r"^(\d{3,6})?(?P<county>[^\d]{2}[縣市])(?P<district>[^\d]{1,4}?[鄉鎮市區])")


def split_addr(addr):
    a = norm_tw(addr)
    m = ADDR_RE.match(a)
    if not m:
        m2 = re.match(r"^(\d{3,6})?([^\d]{2}[縣市])", a)  # 例：新竹市關帝里…（沒寫區）
        return (m2.group(2) if m2 else ""), "", a
    return m.group("county"), m.group("district"), a


def has(depts, *names):
    return "1" if any(n in depts for n in names) else "0"


# ---------- 健保特約醫院＋診所 ----------
def build_institutions(mohw_by_code, er_by_code, tasm_by_code):
    rows = []
    files = ["hosp_medical_center.csv", "hosp_regional.csv", "hosp_district.csv", "clinics.csv"]
    for f in files:
        for r in load(os.path.join(RAW, "nhia", f)):
            end = r["終止合約或歇業日期"].strip()
            if end and end < TODAY:
                continue
            kind = r["醫事機構種類"]
            if f == "clinics.csv" and ("牙" in kind or "中醫" in kind or "病理" in kind):
                continue  # 只留西醫診所
            depts = [d for d in r["診療科別"].split(",") if d]
            services = [s for s in r["服務項目"].split(",") if s]
            county, district, addr = split_addr(r["地址"])
            code = r["醫事機構代碼"].strip()
            m = mohw_by_code.get(code, {})
            pt_staff = ""
            if m:
                try:
                    pt_staff = str(int(m.get("Q物理治療師") or 0) + int(m.get("U物理治療生") or 0))
                except ValueError:
                    pt_staff = ""
            er = er_by_code.get(code, {})
            rows.append({
                "inst_code": code,
                "name": norm_tw(r["醫事機構名稱"]),
                "nhi_level": NHI_LEVEL.get(r["特約類別"], r["特約類別"]),
                "inst_kind": kind,
                "county": county,
                "district": district,
                "address": addr,
                "phone": r["電話"].strip(),
                "departments": "|".join(depts),
                "nhi_services": "|".join(services),
                "has_rehab": has(depts, "復健科"),
                "has_orthopedics": has(depts, "骨科"),
                "has_plastic_surgery": has(depts, "整形外科"),
                "has_emergency_medicine": has(depts, "急診醫學科"),
                "has_er_service": "1" if "急診業務" in services else "0",
                "has_pt_service": "1" if any("物理治療" in s for s in services) else "0",
                "pt_staff_count": pt_staff,
                "er_responsibility_level": er.get("er_level", ""),
                "er_valid_to": er.get("valid_to", ""),
                "tasm_sports_med_members": str(tasm_by_code.get(code, "")),
                "lat": "",
                "lng": "",
                "source": "NHIA 健保特約醫事機構(data.gov.tw 39280-39283)" + ("+MOHW 醫療機構與人員基本資料(15393)" if m else ""),
                "license": "政府資料開放授權條款-第1版",
                "retrieved_date": RETRIEVED,
            })
    return rows


INST_FIELDS = ["inst_code", "name", "nhi_level", "inst_kind", "county", "district", "address", "phone",
               "departments", "nhi_services", "has_rehab", "has_orthopedics", "has_plastic_surgery",
               "has_emergency_medicine", "has_er_service", "has_pt_service", "pt_staff_count",
               "er_responsibility_level", "er_valid_to", "tasm_sports_med_members", "lat", "lng",
               "source", "license", "retrieved_date"]


# ---------- 名稱比對（急救責任醫院、運動醫學會機構 → 健保代碼） ----------
def clean_name(s):
    s = norm_tw(s)
    s = re.sub(r"[()（）「」\-－]", "", s)
    for t in ("醫療財團法人", "醫療社團法人", "財團法人", "社團法人", "附設民眾診療服務處"):
        s = s.replace(t, "")
    return s


def match_to_nhi(name, county, hospitals, allow_clinics=None):
    cn = clean_name(name)
    pool = [h for h in hospitals if not county or h["county"] == norm_tw(county)] or hospitals
    if allow_clinics:
        pool = pool + [c for c in allow_clinics if not county or c["county"] == norm_tw(county)]
    for h in pool:
        if clean_name(h["name"]) == cn:
            return h, "exact"
    cands = [h for h in pool if clean_name(h["name"]) in cn or cn in clean_name(h["name"])]
    if cands:
        # 名單上「A 醫院＋A 兒童醫院」合併成一列時，取最先出現的那家；同位置取名稱最長
        def pos(h):
            i = cn.find(clean_name(h["name"]))
            return (i if i >= 0 else 0, -len(h["name"]))
        best = min(cands, key=pos)
        if "院區" in cn and "院區" not in clean_name(best["name"]):
            return best, "parent_code(院區)"
        return best, "substring"
    scored = sorted(pool, key=lambda h: difflib.SequenceMatcher(None, cn, clean_name(h["name"])).ratio(), reverse=True)
    if scored:
        r = difflib.SequenceMatcher(None, cn, clean_name(scored[0]["name"])).ratio()
        if r >= 0.72:
            return scored[0], f"fuzzy:{r:.2f}"
    return None, "unmatched"


def main():
    # MOHW 醫療機構與人員基本資料（取物理治療人力數，只用彙總數字）
    mohw = load(os.path.join(RAW, "mohw", "csv", "醫療機構與人員基本資料_20251231.csv"), enc="utf-8")
    mohw_by_code = {r["機構代碼"].strip(): r for r in mohw}

    # 第一輪：先建機構表（不含急救分級），供名稱比對
    base = build_institutions(mohw_by_code, {}, {})
    hospitals = [r for r in base if r["nhi_level"] in ("醫學中心", "區域醫院", "地區醫院")]
    clinics = [r for r in base if r["nhi_level"] == "診所"]

    # ---------- 急救責任醫院 ----------
    er_rows = []
    er_by_code = {}
    # 臺北市衛生局名冊有各院區地址，用來補「院區」的地址
    tpe_er = {}
    for r in load(os.path.join(RAW, "taipei", "er_responsible_hospitals.csv"), enc="cp950"):
        tpe_er[clean_name(r["醫事機構名稱"])] = (split_addr(r["地址"])[1], split_addr(r["地址"])[2], r["電話"].strip())
    for r in load(os.path.join(RAW, "mohw", "er_hospitals_parsed.csv"), enc="utf-8"):
        names = [r["name"]]
        h, how = match_to_nhi(r["name"], r["county"], hospitals)
        lvl = re.match(r"(一般級|中度級|重度級)", r["level"])
        rec = {
            "er_list_region": r["region"],
            "county": norm_tw(r["county"]),
            "name_in_er_list": norm_tw(r["name"]),
            "er_level": lvl.group(1) if lvl else "",
            "er_level_detail": r["level"],
            "valid_from": r["valid_from"],
            "valid_to": r["valid_to"],
            "inst_code": h["inst_code"] if h else "",
            "nhi_name": h["name"] if h else "",
            "nhi_level": h["nhi_level"] if h else "",
            "district": h["district"] if h else "",
            "address": h["address"] if h else "",
            "phone": h["phone"] if h else "",
            "match_method": how,
            "lat": "",
            "lng": "",
            "source": "衛福部 急救責任醫院分區名單（更新日期 115/4/29，dep.mohw.gov.tw 緊急醫療網）",
            "license": "政府網站資料開放宣告（政府資料開放授權條款-第1版）",
            "retrieved_date": RETRIEVED,
        }
        if how.startswith("parent_code"):
            # 院區：健保代碼共用總院，地址不能沿用總院
            rec.update({"district": "", "address": "", "phone": ""})
            t = tpe_er.get(clean_name(r["name"]))
            if t:
                rec.update({"district": t[0], "address": t[1], "phone": t[2], "match_method": how + "+臺北市衛生局地址"})
        er_rows.append(rec)
        if h and not how.startswith("parent_code"):
            er_by_code[h["inst_code"]] = {"er_level": rec["er_level"], "valid_to": rec["valid_to"]}
    write("er_hospitals_tw.csv", er_rows, list(er_rows[0].keys()))

    # ---------- 運動醫學會機構 ----------
    tasm_rows = []
    tasm_by_code = {}
    tasm_path = os.path.join(RAW, "tasm", "tasm_institutions_aggregated.csv")
    for r in load(tasm_path, enc="utf-8"):
        h, how = match_to_nhi(r["institution"], r["county"], hospitals, allow_clinics=clinics)
        tasm_rows.append({
            "county": norm_tw(r["county"]),
            "institution_as_listed": r["institution"],
            "department_as_listed": r["department_as_listed"],
            "tasm_member_count": r["tasm_member_count"],
            "inst_code": h["inst_code"] if h else "",
            "nhi_name": h["name"] if h else "",
            "address": h["address"] if h else "",
            "phone": h["phone"] if h else "",
            "match_method": how,
            "source": "台灣運動醫學醫學會「專科醫師分布」https://www.tasm.org.tw/ds/index.asp（只取機構與科別彙總，不含個人姓名）",
            "license": "學會網站公開資訊；未見開放授權，僅供內部參照（見 GAPS.md）",
            "retrieved_date": RETRIEVED,
        })
        if h:
            tasm_by_code[h["inst_code"]] = tasm_by_code.get(h["inst_code"], 0) + int(r["tasm_member_count"])

    # 第二輪：帶入急救分級與運動醫學會資訊
    inst = build_institutions(mohw_by_code, er_by_code, tasm_by_code)
    write("medical_institutions_tw.csv", inst, INST_FIELDS)

    subsets = {
        "rehab": lambda r: r["has_rehab"] == "1" or r["has_pt_service"] == "1",
        "orthopedics": lambda r: r["has_orthopedics"] == "1",
        "plastic_hand": lambda r: r["has_plastic_surgery"] == "1",
        "sports_medicine": lambda r: bool(r["tasm_sports_med_members"]) or "運動醫學" in r["name"],
    }
    for key, fn in subsets.items():
        sub = [r for r in inst if fn(r)]
        write(f"medical_{key}_tw.csv", sub, INST_FIELDS)
        write(f"medical_{key}_tpe_ntpc.csv", [r for r in sub if r["county"] in TPE_NTPC], INST_FIELDS)
    write("sports_medicine_tasm_institutions.csv", tasm_rows, list(tasm_rows[0].keys()))

    # ---------- 物理治療所 ----------
    pt = {}

    def add_pt(code, name, county, district, addr, phone, nhi, src):
        name = norm_tw(name)
        key = code or name
        if key in pt:
            pt[key]["sources"] = "|".join(sorted(set(pt[key]["sources"].split("|") + [src])))
            if nhi == "1":
                pt[key]["nhi_contracted"] = "1"
            for k, v in (("phone", phone), ("address", addr), ("inst_code", code)):
                if v and not pt[key][k]:
                    pt[key][k] = v
            return
        pt[key] = {"inst_code": code, "name": name, "county": county, "district": district, "address": addr,
                   "phone": phone, "nhi_contracted": nhi, "sources": src}

    for r in load(os.path.join(RAW, "nhia", "roster_all.csv")):
        if r["特約類別"] != "A":
            continue
        if r["終止合約或歇業日期"].strip() and r["終止合約或歇業日期"].strip() < TODAY:
            continue
        c, d, a = split_addr(r["機構地址"])
        ph = f"({r['電話區域號碼']}){r['電話號碼']}" if r["電話號碼"] else ""
        add_pt(r["醫事機構代碼"].strip(), r["醫事機構名稱"], c, d, a, ph, "1", "NHIA名冊(168341)")
    for r in load(os.path.join(RAW, "ntpc", "pt_rehab_institutions.csv")):
        c, d, a = split_addr(r["hosp_addr"])
        add_pt(r["hosp_id"].strip(), r["hosp_name"], c or "新北市", d or r["area"], a, r["tel"].strip(), "", "新北市衛生局(124486)")
    for r in load(os.path.join(RAW, "taipei", "pt_clinics.csv"), enc="cp950"):
        name = (r.get("機構名稱") or "").strip()
        c, d, a = split_addr((r.get("地址") or "").replace("\n", ""))
        # 臺北市清單沒有機構代碼，先用名稱比對既有紀錄
        hit = next((k for k, v in pt.items() if v["name"] == norm_tw(name)), None)
        add_pt(pt[hit]["inst_code"] if hit else "", name, c or "臺北市", d, a, (r.get("電話") or "").strip(), "", "臺北市衛生局(133376)")
    pt_rows = sorted(pt.values(), key=lambda r: (r["county"], r["district"], r["name"]))
    for r in pt_rows:
        r.update({"license": "政府資料開放授權條款-第1版", "retrieved_date": RETRIEVED})
    write("pt_clinics.csv", pt_rows, ["inst_code", "name", "county", "district", "address", "phone",
                                      "nhi_contracted", "sources", "license", "retrieved_date"])

    # ---------- 臺北市視障按摩院所（店家層級，無個人資料欄位） ----------
    vm = []
    for r in load(os.path.join(RAW, "taipei", "vi_massage_venues.csv"), enc="cp950"):
        c, d, a = split_addr(r["地址"])
        vm.append({"name": norm_tw(r["按摩據點名稱"]), "year_roc": r["年度"], "county": c, "district": d, "address": a,
                   "opening_hours": r["營業時間"].strip(), "category": "視障按摩院所／按摩小站",
                   "source": "臺北市勞動力重建運用處 臺北市視障按摩院所名冊(data.gov.tw 121171)",
                   "license": "政府資料開放授權條款-第1版", "retrieved_date": RETRIEVED})
    write("massage_vi_venues_taipei.csv", vm, list(vm[0].keys()))


if __name__ == "__main__":
    main()
