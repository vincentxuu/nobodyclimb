#!/usr/bin/env python3
"""查核 YouTube 頻道 / 播放清單是否存在，印出名稱、channelId、簡介與最近影片標題。
用法: python3 -I yt_probe.py @handle [@handle2 ...]  或  PL... (playlist id) 或 完整 URL
只讀公開頁面，不下載影片。"""
import json, re, sys, urllib.request

UA = {"User-Agent": "Mozilla/5.0", "Accept-Language": "zh-TW,en;q=0.8"}


def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def initial_data(html):
    m = re.search(r"var ytInitialData = (\{.*?\});</script>", html, re.S)
    return json.loads(m.group(1)) if m else {}


def walk(o, key, out):
    if isinstance(o, dict):
        for k, v in o.items():
            if k == key:
                out.append(v)
            walk(v, key, out)
    elif isinstance(o, list):
        for v in o:
            walk(v, key, out)
    return out


def text(v):
    if isinstance(v, dict):
        if "simpleText" in v:
            return v["simpleText"]
        if "runs" in v:
            return "".join(r.get("text", "") for r in v["runs"])
        if "content" in v:
            return v["content"]
    return str(v)


def probe(arg):
    if arg.startswith("http"):
        url = arg
    elif arg.startswith("PL") or arg.startswith("UU"):
        url = f"https://www.youtube.com/playlist?list={arg}"
    elif arg.startswith("UC"):
        url = f"https://www.youtube.com/channel/{arg}/videos"
    else:
        url = f"https://www.youtube.com/{arg}/videos"
    try:
        html = get(url)
    except Exception as e:
        print(f"== {arg}: ERROR {e}")
        return
    title = re.search(r'<meta property="og:title" content="([^"]*)"', html)
    cid = re.search(r'"externalId":"([^"]*)"', html) or re.search(r'"channelId":"(UC[^"]*)"', html)
    desc = re.search(r'<meta property="og:description" content="([^"]*)"', html)
    data = initial_data(html)
    vids = [x for x in (text(t) for t in walk(data, "title", []) if isinstance(t, dict)) if x not in ("加入待播清單","儲存至播放清單","分享","Add to queue","Save to playlist","Share")][:15]
    subs = walk(data, "subscriberCountText", [])
    meta = walk(data, "metadataParts", [])
    print(f"== {arg}\n url: {url}\n title: {title.group(1) if title else None}\n id: {cid.group(1) if cid else None}")
    if subs:
        print(f" subs: {text(subs[0])}")
    if meta:
        flat = [text(p.get('text', {})) for parts in meta[:3] for p in parts if isinstance(p, dict)]
        print(f" meta: {flat[:6]}")
    if desc:
        print(f" desc: {desc.group(1)[:220]}")
    print(" titles: " + " | ".join(vids))


for a in sys.argv[1:]:
    probe(a)
