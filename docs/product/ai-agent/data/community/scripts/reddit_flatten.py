#!/usr/bin/env python3
"""把 Alexandria scrapecreators reddit/post-comments 的 JSON 結果攤平成：串標題/日期 + 每則留言 author|date|body(截斷)。
用法：python3 -I reddit_flatten.py <json-file> [maxchars]
只用於人工計數，不存全文。"""
import json, sys

def walk(c, out, depth=0):
    out.append((depth, c.get("author"), (c.get("created_at_iso") or "")[:10], c.get("score"), (c.get("body") or "").replace("\n", " ")))
    for r in ((c.get("replies") or {}).get("items") or []):
        walk(r, out, depth + 1)

d = json.load(open(sys.argv[1]))
mx = int(sys.argv[2]) if len(sys.argv) > 2 else 260
for res in d["data"]["alexandria"]:
    data = res.get("data") or {}
    p = data.get("post") or {}
    print("=== ", p.get("subreddit"), "|", p.get("title"), "|", p.get("url"), "|", p.get("created_utc"))
    print("POST:", (p.get("selftext") or "")[:300].replace("\n", " "))
    out = []
    for c in data.get("comments") or []:
        walk(c, out)
    for depth, a, dt, sc, b in out:
        if a in ("AutoModerator",) or b in ("[deleted]", "[removed]"):
            continue
        print("  " * depth + f"- {a} {dt} [{sc}] {b[:mx]}")
