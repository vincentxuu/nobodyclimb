"""台灣運動醫學醫學會「專科醫師分布」→ 只留「機構」層級的彙總。

隱私：頁面含醫師個人姓名與會員編號，本腳本在記憶體中解析後只輸出
（縣市、服務單位、科別、該機構會員數），**不寫出任何姓名或會員編號，也不保存原始 HTML**。

用法：python3 -I fetch_tasm_institutions.py <out.csv>
"""
import csv
import html
import re
import sys
import time
import urllib.parse
import urllib.request

BASE = "https://www.tasm.org.tw/ds/index.asp"
UA = {"User-Agent": "Mozilla/5.0 (data-collection; contact: none)"}


def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "replace")


def strip(s):
    return html.unescape(re.sub(r"<[^>]+>", "", s)).strip()


def main(out):
    top = get(BASE)
    counties = sorted(set(re.findall(r"index\.asp\?/kd/([^/]+)/1\.html", top)))
    agg = {}
    for c in counties:
        page = 1
        seen_pages = set()
        while True:
            url = BASE + "?/kd/" + urllib.parse.quote(c) + "/%d.html" % page
            t = get(url)
            # 每位會員是一組 li：機構縣市／服務單位／科別
            units = re.findall(r"服務單位：</span>(.*?)</li>", t)
            cities = re.findall(r"機構縣市：</span>(.*?)</li>", t)
            depts = re.findall(r"科別：</span>(.*?)</li>", t)
            if not units:
                break
            sig = tuple(units)
            if sig in seen_pages:
                break
            seen_pages.add(sig)
            for city, unit, dept in zip(cities, units, depts):
                key = (strip(city), strip(unit), strip(dept))
                agg[key] = agg.get(key, 0) + 1
            maxp = max([int(x) for x in re.findall(r"/kd/[^/]+/(\d+)\.html", t)] + [page])
            if page >= maxp:
                break
            page += 1
            time.sleep(1.0)
        time.sleep(1.0)
    with open(out, "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["county", "institution", "department_as_listed", "tasm_member_count"])
        for (city, unit, dept), n in sorted(agg.items()):
            w.writerow([city, unit, dept, n])
    print(len(agg), "institution×department rows;", sum(agg.values()), "members aggregated")


if __name__ == "__main__":
    main(sys.argv[1])
