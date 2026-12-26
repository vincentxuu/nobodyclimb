# Round 2: climber recommendations

Round 1 (`processed/recommendations.csv`, 251 rows) came out thin. The causes are in README.md and GAPS.md. This round **gathers more**; do not redo what round 1 already covers.

## Where to dig
1. **Sites that blocked round 1** (Dcard, Mobile01, PTT, Pixnet): try other fetchers in this order:
   - Groundlane `web_fetch` with `render: always`
   - `mcp__stealth-fetch__stealth_fetch`
   - `mcp__claude_ai_cloudflare__get_url_markdown`
   - jina `read_url`
   If a site still blocks after these, list it in GAPS. Do not log in.
2. **PTT boards**: in X-game, outdoorgear, MountainClimb, Hiking, Physical_Ed and similar boards, search for 攀岩, 抱石, 岩館, 指力, 滑輪, 網球肘, 復健, 物理治療 and 換底. You can use the PTT search URL `/bbs/<board>/search?q=`.
3. **Google results that quote Google reviews**: search `"攀岩" 復健 推薦`, `"抱石" 受傷 診所`, `"攀岩鞋" 換底 推薦` and similar. Count only what the article itself says.
4. **YouTube**: video descriptions and pinned comments from Taiwanese climbing channels (gear reviews, injury videos). Take the public descriptions only.
5. **Podcasts and show notes**: Taiwanese climbing podcast show notes (SoundOn, Firstory, Apple Podcasts pages).
6. **Southern and eastern Taiwan**: round 1 is nearly empty here. Add Kaohsiung (Shoushan), Tainan (Guanziling), Kenting, Hualien and Taitung, plus 熊空.
7. **Facts to verify** (round 1 marked them unconfirmed):
   - Are Taipei–Longdong buses 1811 and 1812 still running?
   - Is the Longdong 四季灣 campsite closed?
   - Which gyms have closed or moved?
   Check against official sources.

## Rules
- Same as `BRIEF.md`: privacy (individual practitioners' names go only in `raw/practitioner-mentions.md`), no rankings, keep negative reviews, short quotes only.
- **Do not use any paid service.** Do not call Firecrawl agent, Alexandria or similar paid tools. Firecrawl search and scrape only as a last resort, once you've used up the free tools.
- Merge new results into `processed/recommendations.csv`: for an existing place, add to mention_count and append source_urls (5 at most); new places get a new row. Back up the original first as `processed/recommendations.round1.csv`.
- Update README.md (add a "Round 2" section: sources, new rows, row counts per category before and after) and GAPS.md (cross off what's resolved, add new gaps).
- Do not commit, and do not touch files outside `community/`.

## Report back
Per-category row counts before and after, the items whose mention count rose most, which sites remain blocked, and what still needs the user's decision.
