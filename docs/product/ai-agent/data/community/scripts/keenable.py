#!/usr/bin/env python3
"""Keenable keyless search: python3 -I keenable.py "<query>" [n] -> title\turl\tdate\tsnippet(200)"""
import json, sys, urllib.parse, urllib.request
q = sys.argv[1]; n = int(sys.argv[2]) if len(sys.argv) > 2 else 8
url = "https://api.keenable.ai/v1/search/public?" + urllib.parse.urlencode({"query": q})
req = urllib.request.Request(url, headers={"X-Keenable-Title": "quidproquo", "User-Agent": "research-script"})
with urllib.request.urlopen(req, timeout=30) as r:
    d = json.loads(r.read().decode("utf-8", "replace"))
items = d.get("results") or d.get("data") or d
if isinstance(items, dict):
    items = items.get("results", [])
for it in items[:n]:
    s = (it.get("snippet") or it.get("description") or it.get("content") or "").replace("\n", " ")[:220]
    print(f"{it.get('title','')}\t{it.get('url','')}\t{it.get('published_date') or it.get('date','')}\t{s}")
