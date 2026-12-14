# Brief: Learning-to-climb articles, videos and events

Goal: gather content for the climbing butler's "Learning path" module (PRD M9) and "Community and events" module (M10). Map each item to a learning-path stage so the agent can recommend it.
Write output only inside this folder: `docs/product/ai-agent/data/learning/`. Do not commit, and do not touch other folders (the parent folder and `community/` are being handled by other agents).

## Learning-path stages (used for every item's `stage` field)
`bouldering` (indoor bouldering) → `toprope` (top-rope belaying) → `lead` (lead climbing) → `outdoor_sport` (outdoor sport climbing) → `trad_multipitch` (trad and multi-pitch).
Cross-stage topics (`topic` field): technique, training, injury_prevention, safety, gear, mental, nutrition, outdoor_ethics, competition.

## 1. Existing videos: classify by stage first (highest priority — no web fetching needed)
- Data: `apps/web/public/data/videos.json` (9,648 videos), `video-metadata.json`, `featured-videos.json`, and the channel config `apps/web/scripts/channels.json`.
- For the categories 「教學影片」, 「訓練」 and 「裝備評測」, classify by keywords in title and description into stage and topic (e.g. 確保/belay → toprope, 先鋒/lead/掛快扣/clip → lead, 傳攀/trad/多繩距/multi-pitch → trad_multipitch, 指力/hangboard → training, 受傷/injury/滑輪/pulley → injury_prevention).
- Output `processed/videos-by-stage.csv`: `video_id, title, channel, language, duration (if available), stage, topic, confidence (keyword/manual), match_keywords`.
- Count videos per stage × topic, and mark stages with too few videos (especially Traditional Chinese content).

## 2. Video gaps
- Find YouTube channels and playlists worth adding (Traditional Chinese / Mandarin first, then English), especially for sparse stages (lead belaying, outdoor first-timers, trad).
- Record only channel/playlist name, URL, language, matching stage, and reason. Do not download videos. Use the same format as channels.json so they can be added with `add-channel.sh` later.

## 3. Articles
- Traditional Chinese tutorials, safety guides, training articles (gym websites, association websites, blogs, Vocus, Medium), plus a few authoritative English sources (e.g. associations or rescue organizations).
- Output `processed/articles.csv`: `title, url, publisher, author_type (gym / association / individual / media), language, published_date, stage, topic, summary (≤ 50 characters, written in your own words), quality_note`.
- Do not copy full text. Mark articles that are clearly outdated or contain incorrect safety information as `quality_note=warning`, with the reason.

## 4. Courses and certifications
- Courses offered by gyms, outdoor schools, the Chinese Taipei Mountaineering Association (CTMA), and climbing associations (intro to bouldering, top-rope belay certification, lead courses, outdoor sport climbing, trad, rescue).
- Output `processed/courses.csv`: `provider, course_name, stage, city, url, certification (if any), notes`. **Do not record prices** (they change too often), and do not record individual coaches' names.

## 5. Events and competitions
- Recurring events: competitions (association calendars, IFSC World Cup), climbing festivals, rebolting volunteer days (e.g. TOCC), crag cleanup days, gym-hosted events.
- Output `processed/events.csv`: `name, organizer, type (competition / festival / volunteer / workshop / broadcast), recurrence (annual / irregular), usual_month (only if the source says so), city, source_url, how_to_track (how to get updates)`.
- **Do not make up dates.** If the source does not give a month, leave it blank.

## Rules
- Web-fetching priority (same as the project's CLAUDE.md): Groundlane MCP (`web_search`/`web_fetch`), then Groundlane HTTP, then Keenable keyless, then You.com keyless, then Exa/Tavily/linkup/jina/firecrawl, then the built-in WebFetch.
- **Safety red line**: this platform does not let AI generate rope or rescue procedures, so this content is **only indexed and linked**, never rewritten into step-by-step instructions.
- Use Taiwan climbing terms (耳片, 快扣, 確保, 先鋒, 頂繩).
- Pages that require login (Facebook groups, paywalled courses) go in GAPS.md.
- Use `python3 -I` when reading downloaded or untrusted data.

## Output
```
learning/
  README.md     Each dataset's source, row count, and the stage × topic coverage table
  GAPS.md       Sparse stages, sources that require login, items that need a decision
  processed/    videos-by-stage.csv, channels-to-add.json, articles.csv, courses.csv, events.csv
  scripts/      Classification and scraping scripts
```
Update README and GAPS after finishing each section.
Report back: row count for each file, the stage × topic coverage table, the sparsest stages, and items that need the user's decision.
