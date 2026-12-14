# Existing NobodyClimb AI agent: capability inventory (read-only investigation, 2026-12-09)

Repo: <repo root> (branch develop @ 4eef00dd). Nothing was modified.
Caveat: live D1 contents (ai_config.ai_mode, extra admin-created skills/tools/hooks) NOT verified. wrangler had no CLOUDFLARE_API_TOKEN, so everything below comes from code and migration seeds.

## 0. Entry path
- `POST /api/v1/ai/ask` (backend/src/routes/ai.ts:115) needs `authMiddleware`, so anonymous users can't call it. Quota is deducted atomically before the run and refunded on failure or disconnect. Admins bypass quota.
- `services/entry.ts:436`: the agent runs only when `ai_config.ai_mode === 'agent'` (migration 0072 seeds 'agent' unless the old rag_strategy wasn't 'react'). On agent error it falls back to the classic RAG pipeline.
- `runAgent` in services/agent/index.ts:220 runs this sequence: classifier fast path, then skill direct-route to a sub-agent, then the full ReAct `runAgentLoop` (agent-loop.ts) with DB tool registry, MCP tools, HookBus, memory summary, ascents context and proactive context.

## 1. Tools (TOOL_MAP in services/agent/tools/index.ts; DB `tools` table only enables/disables or overrides the description. Code is required for a new tool)
| name | does | inputs | writes? |
|---|---|---|---|
| search_routes | hybrid vector+BM25 route search (+latest video links) | query*, crag | read |
| search_crags | hybrid crag search | query* | read |
| sql_query | fixed SQL templates (COUNT_ROUTES_AT_CRAG, LIST_ROUTES_*, ROUTE_INFO_LOOKUP, CRAG_INFO_LOOKUP, RANK_CRAGS_BY_ROUTES, GRADE/TYPE_DISTRIBUTION, ROUTE_FIRST_ASCENT, *_VIDEOS, MY_ASCENT_COUNT/BY_TYPE/LIST/AT_CRAG/BY_DATE, MY_HIGHEST_GRADE, MY_RATED_ROUTES) via TextToSqlService | template* (enum), params | read |
| weather | CWA forecast for crag lat/lng | crag* | read (external API) |
| crag_info | crag row + route count/grade range + areas | crag* | read |
| user_profile | user, rank, recent ascents, stats, personality type | none | read (auth) |
| recall_memory | reads user_ai_memory (filter by keyword) | query | read (auth) |
| recommend | personal next-route recommendation (hybrid search, excludes done) | crag, grade | read (auth) |
| suggest_training | ascents/stats/type distribution, returns training direction | focus | read (auth) |
| recommend_agent | sub-agent wrapper (see 2) | query, crag, grade | read (auth) |
| coaching_agent | sub-agent wrapper (see 2) | query, focus | read (auth) |
| manage_goals | GoalService on `user_goals`: list / create / progress / achieve | action* (list/create/progress/achieve), goal_type (grade/route/volume/custom), title, target, goal_id, target_date, notes | **WRITES**: INSERT user_goals, UPDATE current_value, UPDATE status='achieved'. Executes immediately with no user-confirm step |
| manage_skill | create/update/delete a user's personal skill (skill, skill_version, skill_binding) | action*, name*, description, body, allowed_tools | **WRITES** (skill tables) |

- No tool creates, edits or deletes ascents (`user_route_ascents` has no INSERT/UPDATE in services/agent or services/domain). No tool for training plans (writes), injury, nutrition, taping or trips.
- MCP: `registerMCPTools` (mcp/registry.ts) adds tools from the `mcp_server` table via streamable HTTP. This is the only path to new tools without code, and it needs an external MCP server.
- **Gotcha** (tools/db-registry.ts:30): the registry loads ONLY the tools in `requiredTools` = union of `allowed_tools` of the resolved skills. The seeded skills never list `recommend`, `suggest_training` or `manage_skill`, so in the agent loop those three are effectively unreachable (unless a DB skill lists them). manage_skill is also not in any seed skill.

## 2. Sub-agents & skills
Sub-agents (sub-agents/*.ts) follow gatherContext (DB) then one synthesize LLM call:
- **coaching_agent** (coaching-agent.ts): gathers user_profile + suggest_training output, personality type and training school mapping, rule-based `analyzeWeaknesses` (type bias, no onsight, too much top-rope, grade plateau, anti-style protocol), TRAINING_BY_LEVEL exercises from @nobodyclimb/constants, training_progress, latest ai_training_plans, ai_training_feedback and goals. Its prompt is a 5-section framework (status, weakness, goal alignment, 2–3 week plan, next action) with concrete sets and reps. **Text only. It does not save a plan.**
- **recommend_agent** (recommend-agent.ts): personal route recommendations.
- Direct route (index.ts:290): if exactly one sub-agent skill's trigger words match and the user is logged in, it skips the orchestrator. The slug→sub-agent mapping is hard-coded (`coaching`, `recommend` only). The system prompt can be overridden from R2 SKILL.md (`AGENT_STORAGE`).

Skills (migration 0076, tables skill / skill_version / skill_file / skill_binding / skill_invocation; admin routes in routes/admin-ai-skills.ts):
- Seeded skills: search, weather, data, profile, memory, goals, recommend, coaching. Each has description + allowed_tools + optional body (or R2 SKILL.md with @reference()).
- Trigger mechanism (skills/resolver.ts): regex `當使用者[^。]*?([^。]+)觸發` over the description, split on 、，, and plain `query.includes(word)`. `search` and `data` always load. **If nothing matches, ALL skills/tools load.** Matched skill bodies get injected into the system prompt under 「你具備以下能力」.
- coaching triggers: 訓練、練習、怎麼進步、弱點、指力.
- **DB-configurable? Partly.** A new skill row (e.g. injury, nutrition, taping, trip) with a description, trigger words and a markdown body (prompt guidance, protocols, disclaimers) can be added via admin API or SQL with no code. It can only reuse EXISTING tools in allowed_tools. A skill can't define new tools, sub-agents (the direct-route map is hard-coded), memory keys or UI actions. A knowledge/prompt-only skill works today. Anything needing new data (injury log, trip plan, tape guide DB) needs code.
- Plugins (0078, plugins/): a manifest bundles skills + mcp_servers. Hooks (0075/0077/0079): DB-toggled builtin hooks (input_guard, token_budget, tool_failure_circuit, output_guard, thinking_leak_guard, repetition_guard, async_judge, memory_extraction). handler_type exists, but only builtin handlers are in use.
- Proactive (proactive.ts): appends last-7-day ascents + active goals (user_goals) hints to the system prompt.

## 3. Classifier (classifier.ts, rule-based, 0 LLM)
Categories: greeting | system | general_knowledge | needs_tool (default).
- greeting and system return canned text. SYSTEM_RESPONSE lists only routes, weather, records, recommendations and climbing knowledge.
- general_knowledge matches only narrow regexes: what is flash/onsight/RP, grade systems, climbing types, getting started, gear terms. It goes to the hyde small model with a one-line prompt 「你是攀岩知識專家…」, 512 tokens, no tools, no grounding. Post-loop guards only check leaks and repetition.
- Training, injury, nutrition, taping and trip questions don't hit GK regexes, so they become **needs_tool** and go to the agent loop. Examples:
  - 「怎麼練指力」 matches the coaching skill, so it direct-routes to coaching_agent (grounded on user data, but generic knowledge comes from the LLM).
  - 「手指滑車受傷怎麼辦」「攀岩前吃什麼」「怎麼貼膠帶」 match no skill, so all tools load. The base prompt says 「必須先呼叫工具…只根據工具回傳資料回答」. The likely outcome is an irrelevant tool call (coaching/search) and then either "資料中找不到" or an ungrounded LLM answer. This is inferred, not run. Note: query 「訓練後手指痛」 contains 訓練, so it goes to the coaching agent with no medical handling.
  - Trip 「下週去龍洞」 → keyword 龍洞 triggers search/weather/data tools, which is decent partial coverage (weather + crag_info + routes) but has no trip planning or persistence.

## 4. Memory (services/domain/memory.ts, repositories/memory.ts)
- Table user_ai_memory, UNIQUE(user_id, memory_key) upsert, so there's ONE value per key and new values overwrite.
- Allowed keys are hard-coded in VALID_MEMORY_KEYS: climbing_level, preferred_region, preferred_style, preferred_crag, goals. Types: preference/behavior/fact. Max 3 per query.
- Trigger: the `memory_extraction` post_response observe hook (async) and also direct-route waitUntil. It extracts from the user QUERY only using `@cf/meta/llama-3.1-8b-instruct`, then OpenCC to Traditional Chinese.
- Read: getMemoriesSummary is injected into the system prompt, plus the recall_memory tool. User CRUD: GET/DELETE /ai/memory.
- Extending is easy but needs code. Edit the prompt and VALID_MEMORY_KEYS (e.g. injury_history, diet, height/ape). The one-value-per-key design is a problem for history-type data (multiple injuries, trips), which need a real table.

## 5. System prompt / guardrails
- AGENT_SYSTEM_PROMPT_TEMPLATE (backend/src/utils/ai-prompts.ts:32): Traditional Chinese only, must call tools first, never fabricate routes/grades/crags/ascents, route format rules, Beta/training tips only when a single route is asked, ---SUGGESTIONS--- 3 user-voice questions. Plus format_rules from DB (0082) and the language directive.
- **No medical/injury disclaimer, no nutrition rule, no topic restriction, no off-topic refusal anywhere** in the agent (grep 醫/受傷/營養/免責 found nothing in agent code). The only 免責 is the pipeline's groundedness-based judge disclaimer (judge-answer.ts), which isn't in the agent path.
- Input guard (utils/guardrails.ts): blocklist, prompt-injection and jailbreak keywords (incl. 扮演/假裝你是), meaningless input. It won't refuse nutrition or injury. Output guards: too short, tool/prompt leak, thinking leak, repetition. Coaching prompt safety: only 「入門者不建議指板」.
- So it wouldn't refuse injury or nutrition questions. It would either answer from LLM knowledge without a disclaimer or say "no data". Both are bad for the new feature.

## 6. Output to UI: text only (plus sources, tool-progress, suggestions)
- SSE events: `token`, `token_reset`, `progress` {id, tool, status executing|done, input, output (≤2000 chars), is_error, duration_ms}, `done` {answer, sources, suggested_questions, quota_remaining, query id}, `error` {code timeout|circuit_open|internal}, heartbeat.
- Web (apps/web/src/components/ai/): ChatWidget.tsx (floating) + /chat page (ChatClient.tsx), ChatMessage.tsx renders a hand-written Markdown parser, ToolActivity (collapsible tool calls), SourceCard (route/crag/video links), suggestion chips, thumbs feedback. Mobile has a ChatWidget, ToolProgressList, SourceCard, and RecommendationCard (for /ai/recommendations).
- **There are NO structured UI actions, cards-with-buttons, or draft→confirm flows.** manage_goals writes directly, then reports in text. Training plans live in a separate non-agent API: routes/training.ts `/plan/:type`, `/progress`, `/ai/generate` (AITrainingService, per personality_type+week, daily rate limit), `/ai/plan`, `/ai/feedback`. routes/coaching.ts `GET /coaching/analysis` returns structured coaching data (no LLM), suitable for cards.

## 7. Access & quota
- Web flag `NEXT_PUBLIC_ENABLE_AI_CHAT` is 'true' in both deploy.yml envs (lines 44, 82) and in .env.local. layout.tsx:122 renders `<ChatWidget />` with no admin gate. MEMORY.md's "AdminChatWidget, admin-only" is **outdated**.
- Backend: login required. Quota uses user_ranks daily_ai_limit + daily_token_limit by Climber Rank (麓 2/5k, 壁 6/15k, 稜 12/30k, 巔 24/60k). Admin bypass. `GET /ai/quota/me`.

## Implications for the climbing-assistant feature
- Reuse: skill tables (prompt-only domains + trigger words), coaching_agent / weakness analysis, manage_goals, user_profile/sql_query MY_* (ascent reads), weather/crag_info (trip), training APIs (plan generation/progress), memory hook.
- Gaps needing code: write tools for ascent logging and saving training plans (ideally draft→confirm); a structured SSE event (e.g. `action`/`card`) + renderer; medical/nutrition safety rules (prompt + skill body + classifier awareness); new memory keys or an injury/trip table; classifier/skill triggers for 傷/痛/營養/貼紮/行程; the direct-route map for new sub-agents; the db-registry gotcha (tools not in any skill's allowed_tools are unreachable).
