# Twiggy & Genie: Implementation Plan

Rule for every phase: a guardrail is done only when its test passes.

## Phase 0: Setup
- [x] Create the **public** GitHub repo (must be created after the brief unlocks).
- [x] TypeScript monorepo, database, `.env.example`, tests running.

## Phase 1: Data and auth (M1)
- [x] Schema and idempotent seed (120 restaurants, 3,000 dishes, IDs unchanged).
- [x] Allergen normalisation, with tests.
- [x] Signup, login, profile, `/api/eval/token`, hashed tokens.
- [x] One live reviewer account provisioned via signup. Login and profile verified. Credentials are stored privately.
- [x] Per-user isolation tests.

## Phase 2: Walking skeleton, deployed
- [x] `/mcp` with bearer auth, `get_menu` and `add_to_cart` (diet, allergen, closed checks).
- [x] Deploy. Connect from MCP Inspector against the public URL.

## Phase 3: Commerce and remaining tools (M2, M3, M5)
- [x] Commerce REST API (spec section 5), verified locally.
- [x] Render passed all 44 REST and MCP smoke checks on 2026-12-22. Inspector CLI listed eight tools and called `view_cart`.
- [x] Search with filters and ETA.
- [x] Cart edits, cart constraints.
- [x] Preview and atomic place; high-value and budget approvals.
- [x] Time-based simulator, track, cancel.
- [x] Descriptions excluded from all tool output; test the 8 injected restaurants.
- [x] Cursor called view_cart and search_restaurants against Render.

## Phase 4: Genie (M4, G1)
- [x] 4.1 Next.js host, health route and authenticated MCP cart read with isolation tests.
- [x] 4.2 Integrate Gemini 3.5 Flash-Lite through Vercel AI SDK and verify live tool selection.
- [x] 4.3 Read-only host loop tested against local MCP with simulated model responses.
- [x] Verify live Gemini with local MCP for Jeera Rice search and an empty cart (2026-12-22).
- [x] 4.4.1-2 Save multiple versioned conversations in PostgreSQL with structured memory.
- [x] 4.4.3-4 Resolve displayed recommendations and retain diet, allergen, budget and ETA constraints.
- [x] 4.4.5-6 Add, change, remove and atomically swap cart items through MCP.
- [x] 4.4.7 Test account isolation, old chats and racing edits.
- [x] 4.4.8 Exercise a six-message synthetic conversation with live Gemini and local Twiggy.
- [x] 4.4.9 Document history, edits and verification.
- [x] Compare 3, 6, 12 and budgeted histories locally. From genie run `node --conditions=react-server --import tsx evals/history.mjs`. See SPECIFICATION.md section on saved chat context.
- [ ] With owner approval measure Gemini's free-form recall, violations, actual input tokens and latency across windows.
- [ ] Deploy updated Twiggy and verify saved conversations against Neon through Render.
- [x] 4.6 Responsive desktop and mobile ordering, signup, login, preferences, menu, tool trace, cart and orders.
- [x] Stream tool activity and push order updates into chat. G1 remains partial because reply text arrives after validation.
- [x] 4.5.1-3 Bind trusted checkout state to a conversation and return a structured MCP preview.
- [x] 4.5.4-6 Require explicit approval and a second turn for budget or high-value exceptions, then issue a receipt.
- [x] 4.5.7-9 Test replay, race, forged history and lost responses locally. Document recovery and deployment.
- [ ] Verify Phase 4.5 against Render and Neon after deployment.
- [x] Evaluate clarification and multi-turn edits across sample intents and regression tests.

## Phase 5: Agent quality and evals (M6)
- [x] 5.1 Direct dish requests, conservative typo correction and quantities.
- [x] 5.2 Explain ambiguity and use the next answer to refine the lookup.
- [x] 5.3 Check active orders at the same restaurant before checkout.
- [x] 5.4 Add to a PLACED order only after explicit selection, fresh review and confirmation. Recheck availability and status at commit.
- [x] 5.5 Optional local MiniLM retrieval tested with pgvector in PGlite.
- [x] 5.6 Account-scoped preferences and delivered-order suggestions.
- [x] 5.7 Integrated verification and reporting.
- [x] Runner for all 40 intents with database-based checks.
- [x] Record one real failure, its cause and fix.
- [x] Publish offline and live numbers in README.
- [x] Attempted 40 live cases with pacing. 28 passed. See README for failure breakdown.

## Phase 6: Extras, only if Phases 1 to 5 pass
- [x] Selected Hinglish commands tested locally.
- [x] G2 past-order suggestions and G3 order status via SSE tested locally.
- [x] Voice draft and read-aloud controls tested with simulated browser APIs.
- [ ] Verify physical microphone, speech playback and production deployment.

## Schedule (submit by 25 December)

| Date | Goal | Commit and push |
|---|---|---|
| 21 | Core logic, review fixes | required |
| 22 | Database, REST, `/mcp`, first deploy | required |
| 23 | Genie | required |
| 24 | Evals, README, ARCHITECTURE | required |
| 25 | Buffer, final checks, submit | required |

## Before submitting (organizer's checklist)
- [ ] Repo public, with commits across the 5 days.
- [ ] No secrets in the repo **or its history**.
- [ ] Live link works in an incognito window.
- [ ] `README.md`: setup, `.env.example`, test logins, feature status, AI usage log.
- [ ] `ARCHITECTURE.md`: diagram, data model, trade-offs.
- [ ] Required endpoints and tool names kept exactly.

Also check:
- [ ] A fresh clone can get the dataset and seed the database by following the README.
- [ ] README MCP client instructions work as written.

## Walkthrough answers
1. **Why is the confirmation ID in code?** It binds approval to one user's exact cart, once, for 5 minutes. It does not prove a human agreed; Genie's host gate does that, and external clients rely on their own prompts.
2. **Ask or act?** Act when constraints narrow the choice; ask once when they don't.
3. **An eval failure:** Cases 8 and 22 lost the second serving when selecting a numbered choice. Genie now carries the requested count into the next selection. The database checks caught the error and verified the fix.
