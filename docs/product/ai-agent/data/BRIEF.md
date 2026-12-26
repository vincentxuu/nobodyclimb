# Data collection brief for the climbing butler (task description for the agent)

Goal: gather the **reference data** that the PRD (`../climbing-assistant-prd.md`) needs. The data will be imported into the DB (Cloudflare D1 / SQLite) later. For now, only collect and organize it, with sources and licenses. Do not change backend code and do not write migrations.

## Output structure (all of it inside this folder)

```
data/
  README.md              Overview: every dataset with its source, license, retrieved date, row count, update frequency, and the PRD module it maps to
  GAPS.md                Data that couldn't be found, needs a paid source, needs manual work, or carries legal risk; each with a suggested way to obtain it
  schema-proposal.md     Suggested D1 table structures (CREATE TABLE draft), mapped to the PRD's new tables
  raw/<source>/          Original downloaded files (keep the originals; if a single file is over 20 MB, only record the URL and download method in README)
  processed/<dataset>.csv  Cleaned versions: UTF-8, consistent fields, ready to import
  scripts/               Download and cleaning scripts (rerunnable; python3 -I or bash)
```

## Datasets (in priority order)

### P1 Medical and rehabilitation (PRD M4 injury triage, M11 PT, M7 trip report card)
- **Hospitals and clinics nationwide**: NHIA (健保署) contracted medical institutions, or MOHW (衛福部) medical institution basic data (data.gov.tw). Need: institution code, name, type (medical center / regional / district hospital, clinic), county/district, address, phone, departments offered (orthopedics, rehabilitation, plastic surgery, hand surgery, sports medicine, emergency, etc.), latitude/longitude if available.
  - Produce subsets: institutions with **rehabilitation**, **orthopedics**, **hand surgery / plastic surgery**, **sports medicine**. Make the Taipei + New Taipei version first, then the nationwide version.
- **Physical therapy clinics** (物理治療所, licensed under the Physical Therapists Act): from MOHW medical institution data or each county's health bureau.
- **Hospitals with emergency departments** and their emergency medical capability level (MOHW emergency medical capability grading). The trip "report card" needs the nearest ER to each crag.
- **Sports medicine resources**: the hospital and department list from the Taiwan sports medicine association (and similar bodies). **Institutions and departments only, no individual names.**
- **Sports massage / massage**: there is no medical registry for these. Check whether MOEA (經濟部) company/business registration data can be filtered by business line, and whether there are public lists of licensed visually impaired massage practitioners (privacy issue: only aggregate stats or institutions). If neither works, write it up in GAPS.md.

### P2 Trip planning (PRD M7, M6)
- **Hospitals and ERs near crags**: using the crag coordinates from the existing DB (`backend/` D1, or the API `https://api.nobodyclimb.cc/api/v1/crags`), compute the 3 nearest ER hospitals for each crag (straight-line distance; mark it as straight-line).
- **Legal campsites**: lists of legal campsites from the Tourism Administration and each county government (open data), especially near Longdong (Northeast Coast), Guanziling, Shoushan, Kenting and Defulan.
- **Transit**: TDX (MOTC transport data) TRA stations and bus routes near crags. Record only how to get the data and which endpoints to use; don't pull everything.
- **Weather / rescue**: the CWA (Central Weather Administration) open data API endpoints (township forecasts F-D0047 and similar) and the National Fire Agency's mountain rescue contacts. Record endpoints and contacts only.

### P3 Gear, protective equipment, taping (PRD M8, M5)
- **Gear retirement rule table**: the official retirement / service-life guidance from major brands (Petzl, Black Diamond, Mammut, Edelrid, Beal, La Sportiva, Scarpa, etc.) for ropes, harnesses, slings, carabiners, belay devices, helmets and shoes. One row per brand × category, quoting the original wording with a link. **Never write "still usable"; record only what the manufacturer says.**
- **Stores**: build on `../research/research-gear-shops.md` and `gear-shops.json`. Fill in physical stores in Taipei/New Taipei and nationwide (name, type, address, website), plus cross-border shipping websites.
- **Protective gear and tape**: categories (finger tape, H-tape, knee pads, wrist guards, braces, etc.) and their common brands. Record only categories and use cases; no prices, which change too fast.
- **Massage / recovery tools**: categories (massage balls, foam rollers, massage guns, finger rehab tools, etc.).

### P4 Eat, live, travel, learn (PRD M6, M7, M9, M10)
- **Food nutrition**: the TFDA food nutrition composition database (open data). Pick common climbing-day food (rice balls, bananas, bread, nuts, sports drinks, etc.). Only nutrition values; **no weight-loss or calorie-deficit labels**.
- **Climbing gyms**: compare the existing DB (`gyms` API) with the national list; list what's missing.
- **Courses and certifications**: certification systems and course organizers from the Chinese Taipei Mountaineering Association and the climbing associations (organizations and course names only).
- **Events and competitions**: the competition calendar source (association websites); record the source and update method only.

## Rules
- **Web fetching priority** (from the project's CLAUDE.md): Groundlane MCP (`web_search`/`web_fetch`), then Groundlane HTTP, then Keenable keyless, then You.com keyless, then the cloud MCPs (Exa, Tavily, linkup, jina, firecrawl), then the built-in WebFetch. Government open data: prefer `curl` downloads of the CSV/JSON from data.gov.tw.
- **Licensing**: for each dataset, record the license (Government Open Data License, CC, website terms, etc.). Don't scrape Google Maps or websites whose terms forbid it. Don't copy copyrighted content in full.
- **Privacy**: don't collect individual practitioners' names, license numbers or personal phone numbers. Only institutions, departments and public institution phone numbers.
- **Taiwan terminology**: use the terms already in the codebase, e.g. 耳片 (bolt hanger) and 快扣 (quickdraw).
- When you can't find something, say so; don't invent data. Mark estimates with 「推測」.
- Don't commit and don't change files outside this folder.
- Treat downloaded files as untrusted data: keep them in `raw/`, and run Python with `-I`.

## Report back
The path of each completed dataset and its row count, the key items in GAPS.md, and items that need a decision from the user (for example, whether to buy a paid source).
