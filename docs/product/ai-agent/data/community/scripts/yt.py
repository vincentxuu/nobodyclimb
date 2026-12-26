#!/usr/bin/env python3
"""YouTube 公開頁面：搜尋與讀影片說明（不登入、不用 API key）。
  python3 -I yt.py search "<query>" [n]   -> videoId \t channel \t published \t title
  python3 -I yt.py desc <videoId> [maxchars] -> 頻道、日期、標題、說明欄
"""
import json, re, sys, urllib.parse, urllib.request
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "zh-TW,zh;q=0.9", "Cookie": "CONSENT=YES+1"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")
def walk(o, key):
    if isinstance(o, dict):
        for k, v in o.items():
            if k == key: yield v
            else: yield from walk(v, key)
    elif isinstance(o, list):
        for v in o: yield from walk(v, key)
def txt(x):
    if not x: return ""
    if "simpleText" in x: return x["simpleText"]
    return "".join(r.get("text", "") for r in x.get("runs", []))
def search(q, n=15):
    h = get("https://www.youtube.com/results?hl=zh-TW&gl=TW&search_query=" + urllib.parse.quote(q))
    m = re.search(r"var ytInitialData = (\{.*?\});</script>", h, re.S)
    d = json.loads(m.group(1))
    for i, v in enumerate(walk(d, "videoRenderer")):
        if i >= n: break
        print(f"{v.get('videoId')}\t{txt(v.get('ownerText'))}\t{txt(v.get('publishedTimeText'))}\t{txt(v.get('title'))}")
def desc(vid, maxc=3000):
    h = get(f"https://www.youtube.com/watch?v={vid}&hl=zh-TW")
    m = re.search(r"var ytInitialPlayerResponse = (\{.*?\});(?:var|</script>)", h, re.S)
    d = json.loads(m.group(1))
    vd = d.get("videoDetails", {}); mf = d.get("microformat", {}).get("playerMicroformatRenderer", {})
    print("CHANNEL:", vd.get("author"), "| DATE:", mf.get("publishDate"), "| TITLE:", vd.get("title"))
    print(vd.get("shortDescription", "")[:maxc])
if __name__ == "__main__":
    if sys.argv[1] == "search": search(sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 15)
    else: desc(sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 3000)
