# NobodyClimb — existing user-facing flows (for "climbing assistant agent" planning)

Repo: <repo root> (read-only investigation, 2026-12-09, branch develop @ 4eef00dd)
Legend: W = web (apps/web), M = mobile (apps/mobile), B = backend (backend/src)

---------------------------------------------------------------------------
## 1. Logging an ascent

### Entry points
- W `/profile/ascents` — apps/web/src/app/[locale]/profile/ascents/page.tsx (479 lines)
  - "新增" button opens `CreateAscentDialog` (apps/web/src/components/ascent/CreateAscentDialog.tsx, 828 lines)
  - Edit uses `AscentForm` (apps/web/src/components/ascent/AscentForm.tsx)
  - Page also shows `/ascents/stats` summary + list with filters (ascent type, crag), pagination
- W route detail page → `RouteAscentsSection` (apps/web/src/components/crag/RouteAscentsSection.tsx) → opens `AscentForm` with route pre-filled (login CTA if logged out). This is the shortest path (route already known).
- M `/profile/ascents` (apps/mobile/app/profile/ascents/index.tsx) → FAB / empty-state button → pushes `/profile/ascents/create` (apps/mobile/app/profile/ascents/create.tsx) → `CreateAscentFlow` (apps/mobile/src/components/ascent/CreateAscentFlow.tsx)
- M route detail (apps/mobile/app/crag/[id]/route/[routeId].tsx) → `RouteAscentsSection` → `apps/mobile/src/components/crag/AscentForm.tsx` (BottomSheet)
- Edit on mobile: apps/mobile/src/components/ascent/AscentForm.tsx

### Steps
- W dialog: step machine `crag → area → sector (skipped if area has no sectors; also "skip") → route → form`.
  - Each list step has a text filter. There is also a **global route search box** on the crag step (searches all routes via `useAllCragsRoutes`, top 20) that jumps straight to `form`.
  - Back button per step; closing resets everything.
- M flow: `crag (debounced search) → route (debounced search inside crag) → form`, step dots indicator. No area/sector levels, no global route search.

### Fields (identical semantics on both platforms)
| field | req? | notes |
|---|---|---|
| route_id | required | picked in previous steps |
| ascent_type | required, default `redpoint` | enum: redpoint, flash, onsight, attempt, toprope, lead, seconding, repeat (chip select) |
| ascent_date | required, default today | W: `<input type=date>`; M: **plain TextInput "YYYY-MM-DD"** |
| attempts_count | optional, default 1 | number |
| rating | optional | 1–5 stars |
| perceived_grade | optional | free text ("比標示難度稍難") |
| notes | optional | **blank textarea** "記錄這次攀爬的心得..." |
| photos | optional | upload (W PhotoUpload → galleryService.uploadImage; M image picker) |
| youtube_url / instagram_url | optional | URL validated |
| is_public | not exposed in create UI | hard-coded `true` on W dialog and M flow |

Note: W dialog re-implements the form inline (`AscentFormContent`, ~line 628+ of CreateAscentDialog.tsx) duplicating AscentForm.tsx's zod schema.

### After submit
- B `POST /api/v1/ascents` (backend/src/routes/ascents.ts ~L330-470):
  1. INSERT user_route_ascents; if public `routes.ascent_count += 1`; if rating, recompute route community rating avg.
  2. `ctx.waitUntil(RecommendationService.generate(userId,'ascent'))` if user has < 3 ascent-triggered recs today (backend/src/services/domain/recommendation.ts) — calls RAG `QueryService.ask` with a query built from last 5 ascents' grade range, excludes climbed route_ids, stores free-text answer + sources in `user_recommendations`.
  3. `ctx.waitUntil(GoalService.checkAndUpdateAfterAscent)` (backend/src/services/domain/goals.ts L200+): grade goal → compares gradeToNumeric; route goal → substring match on route name; volume goal → count since goal start. Auto-marks achieved **silently** (no notification/toast found).
- W: toast "新增成功" + (first 3 per sessionStorage day) action "去看 AI 推薦" → hard nav `/profile/recommendations`. Invalidates my-ascents & stats.
- M: `Alert.alert` "要看看 AI 推薦的下一條路線嗎？" (≤3/day via AsyncStorage) → `router.replace('/profile/recommendations')`.
- Logging from the route page (W/M) also triggers backend AI rec + goal update, but no "go see recommendation" CTA there.

### Batch / session logging
**None.** No batch endpoint (POST takes one route), no "session"/"day at crag" concept, no "recent routes"/"log again"/duplicate shortcut, no multi-select. Logging 6 routes in a day = 6 full passes through the wizard.

### Pain points
- Web: up to 5 taps of drilling (crag→area→sector→route) before the form; global search helps only if you remember the name.
- Mobile: date typed as text; is_public not controllable; no area/sector context → ambiguous same-name routes.
- Post-session logging is repetitive (re-pick crag every time; no "same crag, next route").
- Notes is a blank textbox — no prompts (how it felt / crux / beta), so data for AI is thin.
- Rec/goal side-effects are invisible: goal achievement is silent; rec happens async with only a toast/alert hint.
- Two duplicated form implementations on web; three on mobile (ascent/AscentForm, crag/AscentForm, CreateAscentFlow inline).

---------------------------------------------------------------------------
## 2. Route detail page

### Entry
- W `/crag/[id]/route/[routeId]` — apps/web/src/app/[locale]/crag/[id]/route/[routeId]/page.tsx (SSR metadata) → RouteDetailClient.tsx (same dir). Layout: breadcrumb, `RouteHeader` (prev/next route arrows), `RouteBasicInfo`, `RouteContentSections` (apps/web/src/components/crag/RouteContentSections.tsx):
  1. RouteStoriesSection  2. RoutePhotosSection  3. RouteYouTubeSection  4. RouteInstagramSection  5. RouteAscentsSection
- M apps/mobile/app/crag/[id]/route/[routeId].tsx: Photos → Stories → YouTube → Instagram → Ascents (same components under apps/mobile/src/components/crag/).

### Route stories (beta/experience/…)
- B `/api/v1/route-stories` (backend/src/routes/route-stories.ts): story_type enum `beta | experience | history | safety | other`, default `other`; supports like, helpful, comments, filter by story_type/featured.
- W form: apps/web/src/components/route-story/RouteStoryForm.tsx — dialog with **title (optional) + content (required) only**. **No story_type selector** → every user story is saved as `other`. Same on M (apps/mobile/src/components/crag/RouteStoryForm.tsx, placeholder "分享你的攀登體驗、beta、心得...").
- Section lists stories with like / "helpful" toggle (optimistic) / comments; logged-out sees "登入分享".
- Posting beta = tap "分享" → blank textarea → publish. No structured beta (crux, holds, clips, rests), no link to the user's ascent.

### Ascents section
- `GET /ascents/route/:routeId` + `/route/:routeId/summary` (total ascents, type breakdown, avg rating); list of public AscentCards; "記錄攀登" opens AscentForm with route prefilled (login CTA otherwise).

### Media
- RouteMediaForm / Photos / YouTube / Instagram sections: users can attach media (separate forms).

### Pain points
- Story type exists in DB but UI never sets it → can't filter "beta" vs "experience".
- Logging an ascent and writing beta are two separate forms with overlapping content (ascent.notes vs story.content); no "turn my notes into a public beta" bridge.
- Nothing on the route page is personalized (no "you tried this 3x", no "fits your goal", no weather/conditions).

---------------------------------------------------------------------------
## 3. Training

### Quiz → personality
- W quiz pages under /quiz (components/quiz/*); result page `ResultPageClient` includes `ResultTraining` (apps/web/src/components/quiz/ResultTraining.tsx) → link to `/quiz/training/[type]`.
- M /quiz, /quiz/test, /quiz/result/[type] (apps/mobile/app/quiz/*) — result page has share/copy link, retake; **no training link**.

### 4-week plan (template, per personality)
- W `/quiz/training/[type]` — apps/web/src/app/[locale]/quiz/training/[type]/page.tsx → apps/web/src/components/quiz/training/TrainingPageClient.tsx (+ WeekTabs, DayCard, StartGuide, GraduationBadge, ProgressRing, TrainingHeader).
  - `GET /training/plan/:type` (static template; 4 weeks × 3 days = 12 days); `GET /training/progress/me`.
  - Current week = first week with < 3 completed days; StartGuide shown when 0 done; GraduationBadge at end.
  - DayCard: exercises list; **check toggle** → `POST /training/progress` (upsert week/day/completed/notes); expandable notes box (blank) + save.
- **AI-tuned plan is orphaned**: B `POST /training/ai/generate` (tunes plan from ascent data; returns template if < 5 ascents; force ≤ 3/day), `GET /training/ai/plan`, `POST /training/ai/feedback` (too_easy/just_right/too_hard → affects next difficulty). grep finds **no caller in apps/web, apps/mobile or packages**. Users never see AI training or give difficulty feedback.
- M: **no training plan screen at all**.

### /profile/training (web only) = coaching dashboard
- apps/web/src/app/[locale]/profile/training/page.tsx → `GET /coaching/analysis` (backend/src/routes/coaching.ts: "純資料組裝，不呼叫 LLM").
- Shows: OverviewCard (level, PersonalityBadge), WeaknessSection (analyzeWeaknessesStructured → weaknesses + recommended exercises), LevelRecommendationSection (exercises, progression, safety), ProgressSection (training_progress completion ring, last completed week/day), GoalsSection (link to goals), PersonalityCTA (if no quiz).
- Read-only; no action buttons other than links.

### Pain points
- Two disconnected "training" surfaces: /quiz/training/[type] (doable plan) vs /profile/training (analysis). Analysis doesn't let you start/adjust a plan.
- AI personalization built but not wired; no difficulty feedback loop in UI.
- Plan check-off isn't connected to ascents or goals; notes are blank boxes.
- Mobile users have none of this.

---------------------------------------------------------------------------
## 4. Goals, coaching, evolution, stats, recommendations, AI memory

Web sidebar order (apps/web/src/components/ProfileSidebar.tsx): biography, recommendations, aiMemory, goals, training, bucketList, ascents, stats, articles, photos, bookmarks, settings. (evolution not in sidebar — reached via EvolutionNotificationBanner on /profile.)
Mobile profile tab (apps/mobile/app/(tabs)/profile.tsx) links: ai-memory, articles, ascents, biography, bookmarks, bucket-list, edit, editor, evolution, photos, recommendations, settings, stats, quiz. **No goals, no training/coaching.**

### Goals — W `/profile/goals` (apps/web/src/app/[locale]/profile/goals/page.tsx)
- "新增目標" toggles inline form: type (grade | route | volume | custom, required), title (required, placeholder per type), target (required, free text e.g. "5.12a", route name, "10"), target_date (optional date).
- `POST /goals`; list active + collapsible achieved; manual "達成" (confirm dialog) and delete.
- Auto progress: after each ascent (see §1). Route goals matched by **substring of route name** (fragile). Achievement silent.
- Agent tool `manage_goals` (backend/src/services/agent/tools/goals.ts) already supports list/create/progress/achieve.
- M: none.

### Coaching analysis — only rendered at W /profile/training (see §3). Also agent tool `suggest_training` (tools/coaching.ts) and sub-agent coaching-agent.ts.

### Evolution — W /profile/evolution (page.tsx, 107 lines) & M /profile/evolution
- StyleSpectrumCard + EvolutionTimeline; manual "重新計算" → `POST /quiz/evolution/calculate` → toast "進化為 X" or reason/unchanged. Entry via EvolutionNotificationBanner on profile. Personality type drift derived from ascents.

### Stats — W /profile/stats & M /profile/stats
- Actually **biography stats**, not climbing stats: views, likes, bucket list completed, StatsOverview, BadgeShowcase. Ascent stats (counts by type etc.) live on /profile/ascents header via `GET /ascents/stats`. No grade pyramid / trend over time for ascents.

### Recommendations — W /profile/recommendations → apps/web/src/components/profile/RecommendationTab.tsx; M apps/mobile/app/profile/recommendations/index.tsx
- List of cards: triggered_by (ascent | manual), created_at, expandable free-text `recommendation.answer` (+sources). "重新產生" → manual trigger mutation; load-more pagination.
- No structured route list, no "save to bucket list / set as goal / open route", no thumbs feedback.

### AI memory — W /profile/ai-memory (page.tsx 216 lines) & M /profile/ai-memory
- `GET /ai/memory`; filter chips by memory_type (preference | behavior | fact); delete with confirm. **View + delete only** — no add/edit/correct.

### Chat
- `ChatWidget` mounted in W [locale]/layout.tsx when `NEXT_PUBLIC_ENABLE_AI_CHAT === 'true'`; M providers/index.tsx when `EXPO_PUBLIC_ENABLE_AI_CHAT === 'true'`. Backend agent already has tools: crag_info, manage_goals, manage_skill, recall_memory, recommend, search_crags, search_routes, sql_query, suggest_training, user_profile, weather (backend/src/services/agent/tools/), plus proactive.ts (recent-week ascents + goal hints + memory highlights context).

### Pain points
- Many AI surfaces, each a dead-end page: recommendations (read text), memory (delete only), coaching (read only), evolution (button), goals (manual form). None cross-link actions.
- Mobile lacks goals + coaching + training.

---------------------------------------------------------------------------
## 5. Bucket list (人生清單) & climbing footprints

### Bucket list
- W `/profile/bucket-list` (apps/web/src/app/[locale]/profile/bucket-list/page.tsx, 524 lines); components apps/web/src/components/bucket-list/{bucket-list-form, bucket-list-completion-form, bucket-list-item, progress-tracker, biography-bucket-list}.tsx. Public detail `/bucket-list/[id]`.
- M `/profile/bucket-list` + `/bucket-list/[id]`; components apps/mobile/src/components/bucket-list/* (same set).
- Create fields (packages/schemas/src/bucket-list.ts): title (required, ≤200), category (outdoor_route | indoor_grade | competition | training | adventure | skill | injury_recovery | other; default other), description, target_grade (free text), target_location (free text), target_date, enable_progress (+ progress_mode manual | milestone; progress %; milestones[] with title/percentage/completed/note), is_public (default true). There's a "quick add" milestone input.
- Complete flow: "完成" → completion form dialog: completion_story (≤5000), psychological_insights, technical_insights, media (YouTube/IG URLs; photos "coming soon") — **all optional, blank textareas, "稍後填寫" allowed** → `POST /bucket-list/:id/complete`. Milestone toggles `/:id/milestone`.
- Social: like, comments, "reference" (copy someone's item into your list), explore by category/location/trending/recent completed.
- **No link to routes/crags/ascents**: target_location and target_grade are free text; logging the matching ascent doesn't complete or progress the item (only goals auto-update).
- Rank points: bucket list items and completions feed Climber Rank.

### Climbing footprints (biography)
- W apps/web/src/components/profile/ClimbingFootprintsSection.tsx (+ biography/climbing-footprints-editor) ; M apps/mobile/src/components/profile/ClimbingFootprintsSection.tsx.
- Data: `climbing_locations` rows {location (free text), country, visit_year, notes, photos, is_public}; diff-and-save batch create/update/delete via climbingLocationService.
- Explore: `/bucket-list/explore/climbing-footprints`, biography explore locations pages.
- **Not derived from ascents** — user manually re-enters places they've already logged ascents at.

### Pain points
- Bucket list, goals, and footprints are three parallel "intent/history" stores with free-text location/grade and no linkage to the structured crag/route DB or to ascents.
- Completion story is a blank long-form box at the moment of highest motivation.

---------------------------------------------------------------------------
## 6. Crag pages

### Entry
- W `/crag` list; `/crag/[id]` → apps/web/src/app/[locale]/crag/[id]/CragDetailClient.tsx; `/crag/[id]/area/[areaId]`.
- M apps/mobile/app/crag/index.tsx, crag/[id]/index.tsx, crag/[id]/area/[areaId].tsx.

### Content
- Header/cover (CragCoverGenerator), info (rock type, type, height, approach, maps link), FAQ (generated from crag data), GradeDistributionChart, map (M GoogleMapsEmbed WebView), DataSourceSection.
- Weather: `WeatherDisplay` (apps/web/src/components/shared/weather-display.tsx; M src/components/crag/WeatherDisplay.tsx) using `crag.weatherLocation || region || location` → B `/weather` → CWA opendata 36-hour forecast (backend/src/services/domain/weather.ts), KV cache 30 min. Shows current temp/condition/precip prob + short forecast (morning/evening periods). No "good to climb?" judgement, no rock-dryness/rain-in-last-24h, no multi-day.
- TrafficCamerasCard, YouTubeLiveCard (live cams at crag).
- Route list: `RouteListFilter` (search text, area, sector (when area chosen), grade range buckets e.g. 5.0–5.7 入門, type) + VirtualizedRouteList; mobile filter syncs URL params; W mobile breakpoint uses a drawer.

### Trip-like features
- **None**: no "plan a trip", itinerary, date picker, "routes I want to try here" list, crag bookmark-with-date, partner/meet-up, packing list. Closest: bucket list (free text), static FAQ gear text, weather card.

### Pain points
- Weather is raw data; user must judge conditions themselves.
- Can't build a target list from the route filter (no multi-select / save to list).
- From crag list → route → log needs leaving the page context (logging only on route detail or profile).

---------------------------------------------------------------------------
## Seams where an agent can slot in (build on, don't duplicate)
1. **Post-session logging**: agent takes "今天在龍洞爬了 X、Y 兩次 flash" → resolves routes via existing search_routes/crag data → produces N prefilled ascent drafts the user confirms (reuse AscentForm fields; needs batch-create or loop of POST /ascents). Replace the wizard's drill-down.
2. **Ascent → follow-ups**: the existing POST /ascents side-effects (rec + goal update) are the natural hook; surface results (goal achieved, bucket-list match, suggested beta post) instead of silent waitUntil.
3. **Notes → beta**: convert ascent notes into a typed route story (set story_type which UI currently never sets).
4. **Training**: wire the orphaned /training/ai/generate|plan|feedback endpoints; let agent adjust the week after check-offs/feedback; bring to mobile.
5. **Recommendations**: turn free-text answer into actionable cards (open route / add to goal / add to bucket list) — tools recommend + manage_goals already exist.
6. **Linking intent stores**: agent maps free-text bucket-list target_location/target_grade and footprints to crag/route IDs; auto-progress from ascents.
7. **Trip planning on crag page**: weather tool + route filter + user level/goals → "this weekend at X: conditions + 5 routes for you" → saves list (new) / bucket list items.
8. **Memory**: ai-memory page is view/delete only — agent-written memories need a correct/confirm UI.
