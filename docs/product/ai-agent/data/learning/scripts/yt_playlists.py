#!/usr/bin/env python3
"""列出頻道的公開播放清單 (標題 | list id)。用法: python3 -I yt_playlists.py @handle ..."""
import re, sys, urllib.request
UA = {"User-Agent": "Mozilla/5.0", "Accept-Language": "zh-TW,en;q=0.8"}
SKIP = {"加入待播清單", "分享", "儲存至播放清單"}
for h in sys.argv[1:]:
    html = urllib.request.urlopen(urllib.request.Request(f"https://www.youtube.com/{h}/playlists", headers=UA), timeout=30).read().decode("utf-8", "replace")
    ids, titles = [], []
    for m in re.finditer(r'"contentId":"((?:PL|OL)[\w-]+)"|"title":\{"content":"([^"]+)"', html):
        if m.group(1):
            if m.group(1) not in ids: ids.append(m.group(1))
        elif m.group(2) not in SKIP:
            titles.append(m.group(2))
    print(f"### {h}")
    for i, pid in enumerate(ids):
        print(f"  {titles[i] if i < len(titles) else '?'} | {pid}")
