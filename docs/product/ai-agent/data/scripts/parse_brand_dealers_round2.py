#!/usr/bin/env python3
"""解析 round2 品牌台灣經銷據點原始頁面 → parsed/<brand>_dealers.csv

讀取 raw/gear-shops/ 下已存檔的原始 HTML（不連網），可重跑：
  python3 -I docs/product/ai-agent/data/scripts/parse_brand_dealers_round2.py

目前支援：
- beal_tw_dealers.html          (https://beal-ropes.tw/pages/戶外經銷通路)
- singingrock_tw_dealers.html   (https://www.oai.com.tw/dealer-singingrock)

規則：只留店名、地址、門市市話/客服電話、網站；手機號（09xx）一律留空；不收個人姓名。
"""
import csv
import html
import re
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent / "raw" / "gear-shops"
OUT = BASE / "parsed"
HEADER = ["brand", "shop_name", "address", "phone", "website", "dealer_type", "source_url", "notes"]

BLOCK_TAGS = r"</?(?:p|div|h[1-6]|li|ul|br|section|span|a|strong|tr|td)\b[^>]*>"


def html_to_lines(raw: str) -> list[str]:
    raw = re.sub(r"<script\b.*?</script>|<style\b.*?</style>|<noscript\b.*?</noscript>", "", raw, flags=re.S | re.I)
    raw = re.sub(BLOCK_TAGS, "\n", raw, flags=re.I)
    raw = re.sub(r"<[^>]+>", "", raw)
    txt = html.unescape(raw).replace("​", "").replace("\xa0", " ")
    lines = [re.sub(r"[ \t　]+", " ", ln).strip() for ln in txt.splitlines()]
    return [ln for ln in lines if ln]


def clean_phone(p: str) -> str:
    p = p.strip()
    digits = re.sub(r"\D", "", p)
    if digits.startswith("09") or digits.startswith("8869"):
        return ""  # 手機不收
    return p


def parse_beal(path: Path) -> list[dict]:
    src = "https://beal-ropes.tw/pages/%E6%88%B6%E5%A4%96%E7%B6%93%E9%8A%B7%E9%80%9A%E8%B7%AF"
    lines = html_to_lines(path.read_text(encoding="utf-8", errors="ignore"))
    try:
        start = lines.index("台灣總代理")
    except ValueError:
        sys.exit("beal: 找不到「台灣總代理」區塊，頁面結構可能已變")
    rows, region, cur = [], "", None
    region_names = {"台灣總代理", "北部經銷據點", "中部經銷據點", "南部經銷據點", "東部經銷據點", "離島經銷據點"}
    i = start
    while i < len(lines):
        ln = lines[i]
        if ln in region_names:
            region = ln
        elif ln.startswith("電話") and cur is not None:
            val = re.sub(r"^電話[:：]\s*", "", ln) or (lines[i + 1] if i + 1 < len(lines) else "")
            cur["phone"] = clean_phone(val)
        elif ln.startswith("Email") and cur is not None:
            pass  # email 不在輸出欄位
        elif ln.startswith("地址") and cur is not None:
            val = re.sub(r"^地址[:：]\s*", "", ln) or (lines[i + 1] if i + 1 < len(lines) else "")
            cur["address"] = val
        elif ln.startswith("購物網站") and cur is not None:
            cur["website"] = "https://mabuvalley.com/"
        elif ln.startswith("在 Google 地圖開啟") or ln.startswith("購物網站"):
            pass
        elif region and not re.match(r"^[\d\-()（） ]+$", ln) and "@" not in ln and not ln.startswith(("電話", "地址", "Email")):
            # 區塊內的店名（h3）
            if cur and cur.get("address"):
                rows.append(cur)
            if re.search(r"(©|Shopify|訂閱|聯絡我們|經銷通路|團體採購|關於我們|加入我們)", ln):
                break
            cur = {"shop_name": ln, "address": "", "phone": "", "website": "",
                   "dealer_type": "代理商" if region == "台灣總代理" else "實體",
                   "notes": region}
        i += 1
    if cur and cur.get("address") and cur not in rows:
        rows.append(cur)
    for r in rows:
        r.update(brand="Beal", source_url=src)
    return rows


SR_LINE = re.compile(r"^\|?\s*(?P<name>.+?)\s+(?P<phone>0\d{1,2}-\d{3,4}-?\d{3,4})\s+(?P<addr>\S.+)$")


def parse_singingrock(path: Path) -> list[dict]:
    src = "https://www.oai.com.tw/dealer-singingrock"
    lines = html_to_lines(path.read_text(encoding="utf-8", errors="ignore"))
    try:
        start = next(i for i, ln in enumerate(lines) if ln.lstrip("|").strip() == "▼直營")
    except StopIteration:
        sys.exit("singingrock: 找不到「▼直營」區塊")
    rows, region = [], ""
    for ln in lines[start:]:
        s = ln.lstrip("|").strip()
        if s.startswith("▼"):
            region = s.lstrip("▼").strip()
            continue
        if s.startswith("探索戶外國際股份有限公司") or s.startswith("Copyright"):
            break
        m = SR_LINE.match(s)
        if m:
            rows.append({"shop_name": m["name"].strip(), "address": m["addr"].strip(),
                         "phone": clean_phone(m["phone"]), "website": "",
                         "dealer_type": "直營" if region == "直營" else "實體", "notes": region})
        elif s.startswith("探索戶外官方商店"):
            rows.append({"shop_name": "探索戶外官方商店", "address": "", "phone": "",
                         "website": "https://shop.oai.com.tw", "dealer_type": "電商", "notes": region})
        elif s.startswith("https://shop.oai.com.tw"):
            continue
    for r in rows:
        r.update(brand="Singing Rock", source_url=src)
    return rows


def write(name: str, rows: list[dict]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    p = OUT / f"{name}_dealers.csv"
    with p.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=HEADER)
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, "") for k in HEADER})
    print(f"{p.name}: {len(rows)} rows")


def main() -> None:
    write("beal", parse_beal(BASE / "beal_tw_dealers.html"))
    write("singingrock", parse_singingrock(BASE / "singingrock_tw_dealers.html"))


if __name__ == "__main__":
    main()
