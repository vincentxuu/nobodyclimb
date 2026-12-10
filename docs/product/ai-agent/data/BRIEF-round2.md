# Round 2: official data (only the parts that need no key or payment)

Round 1 is finished; see `README.md` and `GAPS.md`. This round fills in **only what can be done for free with no API key**. Anything that needs TGOS, TDX or CWA keys, or Google, waits for the user to decide. Do not do it.

## To fill in
1. **Physical therapy clinics outside Taipei and New Taipei**: from MOHW (衛福部) institution data or each county health bureau's open data. Bring every county as close to complete as possible; if a county is missing, list it in GAPS.
2. **Driving distance for the 19 crag→ER pairs**: use the OSRM public demo server (`router.project-osrm.org`) at one request per second or slower. Add `drive_km` and `drive_min` to `crag_nearest_er.csv`, and mark the source as "OSRM demo, estimate". If the server can't be reached, record that in GAPS.
3. **Coordinates for the 24 ER hospitals that have none**: try Nominatim with the address only (slowly, one request per second). For any that still won't match, write them down rather than guessing.
4. **Do the gear shops actually sell climbing gear?** For `gear_shops.csv`, use the shop's official site or product pages to judge whether it sells climbing gear (ropes, harnesses, climbing shoes). Fill in `climbing_focus` (yes / partial / no / unknown). Then collect dealer pages from other brand distributors (Petzl and Black Diamond are already done; add La Sportiva, Scarpa, Mammut, Edelrid, Beal, Ocun and others).
5. **Check the gym list**: take the 11 commercial gyms and sports-center climbing walls in `gyms_missing_from_db.csv` and check each one's official site or public social pages to confirm it is still open. Confirm whether 破舊工廠 is still in business, and whether iClimb 成功館 is really missing or was a matching mistake.
6. **Gear retirement rules**: for the 26 rows marked "no official guidance", try once more to find the manufacturer's manual or a PDF.

## Rules
- Follow `BRIEF.md`: licensing, privacy, the web-fetch priority order, `python3 -I`, and no commits.
- **No paid services** (Firecrawl agent, Alexandria, Google APIs).
- Change only the files in this folder (not `community/` or `learning/`). Before changing a processed file, back it up as `*.round1.csv`.
- Update README.md (add a "Round 2" section) and GAPS.md (cross off what's resolved).

## Report back
The before and after counts for each item, the driving-distance table for the five main crags, and what still needs the user's decision.
