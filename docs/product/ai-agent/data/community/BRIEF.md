# Brief: collect what climbers recommend online

Goal: collect places, people and products that **climbers publicly recommend** online (word-of-mouth), as the source for the climbing butler's "recommended by fellow climbers" data. This complements the official data next door (`../BRIEF.md`: NHIA, MOHW, etc.).
Output goes only into this folder, `docs/product/ai-agent/data/community/`. Don't commit, and don't touch other folders.

## What to collect (core first)
1. **Injury, rehab and medical care**: rehabilitation clinics, rehabilitation and orthopedics departments, hand surgery, sports medicine clinics, physical therapy clinics, and clinics that understand climbing injuries (pulleys, elbows, shoulders).
2. **Sports massage and recovery**: sports massage, fascia release, folk manipulation (民俗調理, which is not medical; mark it), dry needling (which must be done by a physician; mark it).
3. **Gear**: physical stores, resoling services (換底), online and cross-border shops, and recommended gear brands and models (shoes, harnesses, ropes, protective gear, tape, finger rehab tools).
4. **Around the crags (food, lodging, transport)**: places to eat, stay or camp near Longdong, Guanziling, Shoushan, Kenting and Defulan; carpool and transport tips.
5. **Learning**: recommended courses, coaches' teams (organizations only) and gyms.

## Sources (public pages only)
- PTT Climbing board (`https://www.ptt.cc/bbs/Climbing/`, plus search; add the over18 cookie if needed), PTT MountainClimb and similar boards
- Dcard (sports and fitness boards; if the site blocks you, record it in GAPS)
- Blogs (Medium, 痞客邦 Pixnet, Vocus, personal blogs) and climbing-gym articles
- Public Threads / Instagram posts (only if readable without logging in)
- Reddit (r/climbing, r/bouldering, r/climbharder) for international gear and brand recommendations
- Facebook groups and anything that needs a login: **don't log in and don't scrape**. List the group names in GAPS.md so the user can decide whether to handle them manually.
- Google Maps reviews: **don't scrape** (against the terms). Only record "recommended through Google reviews" when an article quotes a review.

Web fetching priority (same as the project's CLAUDE.md): Groundlane MCP (`web_search`/`web_fetch`), then Groundlane HTTP, then Keenable keyless, then You.com keyless, then Exa/Tavily/linkup/jina/firecrawl, then the built-in WebFetch.

## Fields for each recommendation (processed/recommendations.csv)
`category, sub_category, name (institution / shop / product), city, district, recommended_for (e.g. finger pulley rehab, resoling), mention_count, sentiment (recommend / mixed / warning), sample_quote (≤ 40 characters, paraphrase where possible), source_urls (separated by |), latest_mention_date, notes`
- **Merge mentions**: the same place mentioned in several posts becomes one row; mention_count adds up, and keep up to 5 source_urls.
- **Keep warnings**: record negative reviews too, with sentiment=warning.
- **Freshness**: mark latest_mention_date. Mentions from before 2020 can be kept, but note "older post".

## Privacy and legal limits (strict)
- **Individual practitioners** (doctors, PTs, massage therapists, coaches): `processed/` keeps only the **institution name** and "recommended specialty". If a post names a specific person, write the name only in `raw/practitioner-mentions.md` (with source) and don't put it in processed. Mark it in GAPS.md as needing the user's decision on whether individual names can be shown (privacy act, plus the practitioner's consent).
- **Medical advertising risk**: a platform that ranks or recommends medical institutions may run into the Medical Care Act's rules on medical advertising and soliciting patients. Don't produce rankings, and don't write "the best". Record only "recommended by N climbers". Note this risk in GAPS.md.
- **Folk manipulation and similar non-medical services**: mark them "non-medical", and don't describe them as treatment.
- Don't copy full articles. Keep quotes short and paraphrase where possible.
- When a source can't be confirmed, don't make it up.

## Output
```
community/
  README.md          Sources (sites, number of posts, date range), method, how to read the fields, counts by category
  GAPS.md            Places that need a login or block bots, places not covered, legal/privacy items needing a decision
  raw/               Per-post summaries (url, date, key points) — no full-text copies
  raw/practitioner-mentions.md   Individual practitioner mentions (not for processed or the DB)
  processed/recommendations.csv
  scripts/           Any scripts used (python3 -I)
```

Update README and GAPS after finishing each category, so an interruption still leaves usable results.
Report back: row counts and the top few items in each category (most mentioned), the key items in GAPS, and what needs the user's decision.
