"""解析衛福部「急救責任醫院分區名單」PDF → CSV。

用法：python3 -I parse_er_hospitals.py <pdf> <out.csv>
做法：以「序號」數字所在的列當錨點，同欄位的換行文字依垂直距離歸到最近的錨點。
"""
import csv
import re
import sys

import pdfplumber

# PDF 版面讓新竹市三家醫院的名稱跨列混在一起，對照 pdftotext -layout 結果人工校正
NAME_FIXES = {
    ("新竹市", "12"): "國立臺灣大學醫學院附設醫院新竹臺大分院新竹醫院",
    ("新竹市", "13"): "台灣基督長老教會馬偕醫療財團法人新竹馬偕紀念醫院／新竹市立馬偕兒童醫院(委託台灣基督長老教會馬偕醫療財團法人興建經營)",
    ("新竹市", "14"): "國泰醫療財團法人新竹國泰綜合醫院",
}

COLS = ["seq", "region", "county", "name", "level", "valid_from", "valid_to"]


def main(src, out):
    records = []
    with pdfplumber.open(src) as pdf:
        for page in pdf.pages:
            words = page.extract_words(keep_blank_chars=False, use_text_flow=False, x_tolerance=1.5)
            # 欄位 x 邊界：用表頭字的位置
            hdr = {w["text"]: w for w in words if w["text"] in ("區域別", "縣市別", "醫院全名", "效期", "緊急醫療", "能力分級")}
            if "醫院全名" not in hdr:
                continue
            # 欄界線取自表格格線（cell x0）：序號|區域|縣市|醫院全名|能力分級|效期起|效期迄
            xs = sorted({round(c[0]) for t in page.find_tables() for c in t.cells})
            if len(xs) < 7:
                continue
            x_region, x_county, x_name, x_level, x_valid = xs[1] - 2, xs[2] - 2, xs[3] - 2, xs[4] - 2, xs[5] - 2
            top_hdr = hdr["醫院全名"]["bottom"] + 8
            body = [w for w in words if w["top"] > top_hdr and not w["text"].startswith(("共", "全國合計", "更新日期"))]
            anchors = [w for w in body if w["x1"] < x_region and re.fullmatch(r"\d+", w["text"])]
            if not anchors:
                continue
            recs = [{"y": (a["top"] + a["bottom"]) / 2, "seq": a["text"], "parts": {c: [] for c in COLS[1:]}} for a in anchors]
            # 先依欄位分桶，再把同欄位的文字列聚成「區塊」（行距正常的連續列），
            # 區塊只涵蓋一個錨點時整塊歸給它；涵蓋多個錨點時逐列歸給最近的錨點。
            def col_of(x):
                if x < x_county:
                    return "region"
                if x < x_name:
                    return "county"
                if x < x_level:
                    return "name"
                if x < x_valid:
                    return "level"
                return "valid"
            by_col = {}
            for w in body:
                if w in anchors:
                    continue
                c = col_of(w["x0"])
                if c == "name" and w["text"].startswith("具備"):
                    c = "level"  # 少數頁面「具備…」字串起點落在醫院全名欄界線左側
                by_col.setdefault(c, []).append(w)
            for col, ws in by_col.items():
                ws.sort(key=lambda w: (w["top"], w["x0"]))
                blocks, cur = [], []
                for w in ws:
                    starts_grade = col == "level" and re.fullmatch(r"(一般級|中度級\*?|重度級)", w["text"])
                    if cur and (w["top"] - cur[-1]["top"] > 22 or starts_grade):
                        blocks.append(cur)
                        cur = []
                    cur.append(w)
                if cur:
                    blocks.append(cur)
                for blk in blocks:
                    top = blk[0]["top"] - 6
                    bot = blk[-1]["bottom"] + 6
                    inside = [r for r in recs if top <= r["y"] <= bot]
                    for w in blk:
                        cy = (w["top"] + w["bottom"]) / 2
                        if len(inside) == 1:
                            r = inside[0]
                        else:
                            r = min(recs, key=lambda r: abs(r["y"] - cy))
                            if abs(r["y"] - cy) > 60:
                                continue
                        r["parts"].setdefault(col, []).append((w["top"], w["x0"], w["text"]))
            for r in recs:
                p = r["parts"]
                def join(col, sep=""):
                    return sep.join(t for _, _, t in sorted(p.get(col, [])))
                lv_valid = join("level") + " " + " ".join(t for _, _, t in sorted(p.get("valid", []), key=lambda z: z[1]))
                valid = re.findall(r"\d{2,3}/\d{2}/\d{2}", lv_valid)
                level = re.sub(r"\d{2,3}/\d{2}/\d{2}", "", join("level")).strip()
                records.append({
                    "seq": r["seq"],
                    "region": join("region"),
                    "county": join("county"),
                    "name": join("name"),
                    "level": level,
                    "valid_from": valid[0] if len(valid) > 0 else "",
                    "valid_to": valid[1] if len(valid) > 1 else "",
                })
    for rec in records:
        fix = NAME_FIXES.get((rec["county"], rec["seq"]))
        if fix:
            rec["name"] = fix
    with open(out, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=COLS)
        w.writeheader()
        w.writerows(records)
    print(len(records), "rows")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
