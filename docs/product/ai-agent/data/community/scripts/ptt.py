#!/usr/bin/env python3
"""PTT 公開看板搜尋與文章擷取（只用於整理摘要，不存全文）。

用法：
  python3 -I ptt.py search <board> <keyword> [pages]   # 列出 標題 \t 日期 \t url
  python3 -I ptt.py article <url> [maxchars]           # 印出內文（截斷）＋含關鍵字的推文
帶 over18 cookie。只讀公開頁，不登入。
"""
import html
import re
import sys
import time
import urllib.parse
import urllib.request

UA = "Mozilla/5.0 (research script)"
BASE = "https://www.ptt.cc"


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Cookie": "over18=1"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.read().decode("utf-8", "replace")


def search(board, kw, pages=1):
    for p in range(1, pages + 1):
        url = f"{BASE}/bbs/{board}/search?page={p}&q={urllib.parse.quote(kw)}"
        try:
            h = get(url)
        except Exception as e:  # noqa
            print(f"# {url} -> {e}")
            break
        ents = re.findall(r'<div class="r-ent">(.*?)</div>\s*</div>\s*</div>', h, re.S)
        if not ents:
            ents = h.split('<div class="r-ent">')[1:]
        found = 0
        for e in ents:
            m = re.search(r'<a href="([^"]+)">([^<]+)</a>', e)
            d = re.search(r'<div class="date">\s*([^<]+)</div>', e)
            if m:
                found += 1
                print(f"{html.unescape(m.group(2)).strip()}\t{d.group(1).strip() if d else ''}\t{BASE}{m.group(1)}")
        if not found:
            break
        time.sleep(0.5)


def article(url, maxchars=2500):
    h = get(url)
    m = re.search(r'<div id="main-content" class="bbs-screen bbs-content">(.*?)<span class="f2">※ 發信站', h, re.S)
    body = m.group(1) if m else h
    t = re.search(r'<span class="article-meta-tag">時間</span><span class="article-meta-value">([^<]+)', h)
    body = re.sub(r'<div class="article-metaline.*?</div>', '', body, flags=re.S)
    body = html.unescape(re.sub(r'<[^>]+>', '', body))
    print("DATE:", t.group(1) if t else "?")
    print(body.strip()[:maxchars])
    print("--- PUSHES ---")
    for pm in re.finditer(r'<span class="[^"]*push-tag">([^<]*)</span><span class="[^"]*push-userid">[^<]*</span><span class="[^"]*push-content">([^<]*)</span><span class="push-ipdatetime">([^<]*)', h):
        print(pm.group(1).strip(), html.unescape(pm.group(2)).strip(), pm.group(3).strip())


if __name__ == "__main__":
    if sys.argv[1] == "search":
        search(sys.argv[2], sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else 1)
    else:
        article(sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 2500)
