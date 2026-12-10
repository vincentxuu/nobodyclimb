#!/usr/bin/env python3
"""YouTube 搜尋結果頁：列出 影片標題 | 頻道名 | 頻道 URL。用法: python3 -I yt_search.py "關鍵字" ..."""
import json, re, sys, urllib.parse, urllib.request
UA = {"User-Agent": "Mozilla/5.0", "Accept-Language": "zh-TW,en;q=0.8"}
for q in sys.argv[1:]:
    url = "https://www.youtube.com/results?search_query=" + urllib.parse.quote(q)
    html = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30).read().decode("utf-8", "replace")
    m = re.search(r"var ytInitialData = (\{.*?\});</script>", html, re.S)
    data = json.loads(m.group(1)) if m else {}
    out = []
    def walk(o):
        if isinstance(o, dict):
            if "videoRenderer" in o:
                v = o["videoRenderer"]
                t = "".join(r.get("text", "") for r in v.get("title", {}).get("runs", []))
                ch = v.get("ownerText", {}).get("runs", [{}])[0]
                href = ch.get("navigationEndpoint", {}).get("browseEndpoint", {}).get("canonicalBaseUrl", "")
                out.append(f"{t[:70]} | {ch.get('text','')} | {href}")
            for x in o.values(): walk(x)
        elif isinstance(o, list):
            for x in o: walk(x)
    walk(data)
    print(f"### {q}")
    for line in out[:18]: print("  " + line)
