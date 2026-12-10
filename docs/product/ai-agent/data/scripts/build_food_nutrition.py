"""P4 食物營養：從食藥署「食品營養成分資料集」挑攀岩日常見補給，轉寬表。

前置：curl -sL https://data.fda.gov.tw/data/opendata/export/20/csv -o raw/tfda/food_nutrition_20.zip
     （實際是 zip，內含 20_2.csv 約 66 MB，不保留解壓檔）
用法（在 data/ 目錄）：python3 -I scripts/build_food_nutrition.py
只輸出營養數值，不加任何減重、熱量赤字之類的標籤。
"""
import csv
import io
import os
import zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC = os.path.join(ROOT, "raw", "tfda", "food_nutrition_20.zip")
OUT = os.path.join(ROOT, "processed", "climbing_day_foods_nutrition.csv")

# 整合編號 → 攀岩日用途分組（只描述「常見補給類型」，非建議）
PICKS = {
    # 主食／澱粉
    "A0550601": "主食", "R0400101": "主食", "Q1000101": "主食", "Q1000201": "主食", "Q1000301": "麵包點心",
    "A0810201": "主食",
    # 文獻／超商常見
    # 飯糰
}
NAME_KEYWORDS = {
    "三角飯糰(肉鬆)": "主食", "糯米飯糰": "主食", "白饅頭": "主食", "肉鬆麵包": "麵包點心", "菠蘿麵包": "麵包點心", "奶酥麵包": "麵包點心",
    "火腿蛋三明治": "主食", "冷凍豬肉包子": "主食",
    "北蕉(2月取樣)": "水果", "北蕉(5月取樣)": "水果", "北蕉(9月取樣)": "水果", "北蕉(11月取樣)": "水果",
    "富士蘋果(帶皮)": "水果", "砂糖橘": "水果", "葡萄乾": "水果乾",
    "黃肉甘藷": "主食", "紅肉甘藷": "主食",
    "原味腰果": "堅果", "甘扁桃仁(熟)": "堅果", "生核桃": "堅果", "鹽酥花生仁": "堅果", "鹽酥夏威夷豆": "堅果",
    "運動飲料": "飲料", "豆漿(無糖)": "飲料", "豆漿": "飲料",
    "牛奶巧克力": "甜點能量", "黑巧克力(85%)": "甜點能量", "羊羹": "甜點能量", "鳳梨酥": "甜點能量", "果凍": "甜點能量",
    "蜂蜜(冬蜜)": "甜點能量",
    "茶葉蛋(市售)": "蛋白質", "雞水煮蛋": "蛋白質", "片狀肉乾(牛肉)": "蛋白質", "片狀肉乾(豬肉)": "蛋白質",
    "中脂濃稠發酵乳": "蛋白質",
    "蘇打餅乾(蔬菜)": "麵包點心",
}

NUTRIENTS = [
    ("熱量", "energy_kcal"), ("水分", "water_g"), ("粗蛋白", "protein_g"), ("粗脂肪", "fat_g"),
    ("飽和脂肪", "sat_fat_g"), ("總碳水化合物", "carb_g"), ("膳食纖維", "fiber_g"), ("糖質總量", "sugar_g"),
    ("鈉", "sodium_mg"), ("鉀", "potassium_mg"), ("鎂", "magnesium_mg"), ("鈣", "calcium_mg"), ("鐵", "iron_mg"),
]


def num(s):
    s = (s or "").strip()
    return s


def main():
    with zipfile.ZipFile(SRC) as z:
        name = [n for n in z.namelist() if n.endswith(".csv")][0]
        fh = io.TextIOWrapper(z.open(name), encoding="utf-8-sig")
        rows = {}
        for r in csv.DictReader(fh):
            code = r["整合編號"]
            group = PICKS.get(code) or NAME_KEYWORDS.get(r["樣品名稱"])
            if not group:
                continue
            rec = rows.setdefault(code, {
                "tfda_code": code, "sample_name": r["樣品名稱"], "common_names": r["俗名"],
                "english_name": r["樣品英文名稱"], "food_category": r["食品分類"], "climbing_day_group": group,
                "description": r["內容物描述"], "waste_rate_pct": num(r["廢棄率"]),
                "unit_weight": r["每單位重"] if r["每單位重"] not in ("", "0.0克") else "",
            })
            for zh, en in NUTRIENTS:
                if r["分析項"] == zh:
                    rec[en + "_per100g"] = num(r["每100克含量"])
    out = sorted(rows.values(), key=lambda x: (x["climbing_day_group"], x["sample_name"]))
    for r in out:
        r.update({"source": "衛福部食藥署 食品營養成分資料集(data.gov.tw 8543)",
                  "license": "政府資料開放授權條款-第1版", "retrieved_date": "2026-12-10"})
    fields = ["tfda_code", "sample_name", "common_names", "english_name", "food_category", "climbing_day_group",
              "description", "waste_rate_pct", "unit_weight"] + [en + "_per100g" for _, en in NUTRIENTS] + \
             ["source", "license", "retrieved_date"]
    with open(OUT, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(out)
    print(len(out), "foods")


if __name__ == "__main__":
    main()
