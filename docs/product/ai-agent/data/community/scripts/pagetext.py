#!/usr/bin/env python3
"""直接 HTTP 抓公開頁面並印出純文字（Pixnet 對 Groundlane/Jina/Cloudflare 回 403，但一般 UA 的直接請求可讀）。
用法：python3 -I pagetext.py <url> [maxchars] [keyword...]
有 keyword 時只印含關鍵字的段落（前後 120 字）。不存全文。"""
import html, re, sys, urllib.request
url = sys.argv[1]; maxc = int(sys.argv[2]) if len(sys.argv) > 2 else 3000; kws = sys.argv[3:]
req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36", "Accept-Language": "zh-TW"})
h = urllib.request.urlopen(req, timeout=25).read().decode("utf-8", "replace")
t = re.search(r"<title>(.*?)</title>", h, re.S)
d = re.search(r'(?:article:published_time|datePublished)"?\s*(?:content=|:)\s*"([^"]+)"', h)
print("TITLE:", html.unescape(t.group(1).strip()) if t else "?", "| DATE:", d.group(1) if d else "?")
h = re.sub(r"(?is)<(script|style|noscript|nav|footer|header)[^>]*>.*?</\1>", " ", h)
txt = html.unescape(re.sub(r"<[^>]+>", " ", h))
txt = re.sub(r"\s+", " ", txt)
if kws:
    seen = set()
    for k in kws:
        for m in re.finditer(re.escape(k), txt):
            s = max(0, m.start() - 120)
            if any(abs(s - x) < 150 for x in seen): continue
            seen.add(s); print("…" + txt[s:m.end() + 120] + "…")
else:
    print(txt[:maxc])
