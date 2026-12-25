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
- [x] Verified four saved turns and a matching order through Vercel, Render and Neon on 24 December.
- [x] 4.6 Responsive desktop and mobile ordering, signup, login, preferences, menu, tool trace, cart and orders.
- [x] Stream tool activity and push order updates into chat. G1 remains partial because reply text arrives after validation.
- [x] 4.5.1-3 Bind trusted checkout state to a conversation and return a structured MCP preview.
- [x] 4.5.4-6 Require explicit approval and a second turn for budget or high-value exceptions, then issue a receipt.
- [x] 4.5.7-9 Test replay, race, forged history and lost responses locally. Document recovery and deployment.
- [x] Local Chrome tested guest review, the login gate, cart restoration, fresh confirmation and tracking on desktop and mobile.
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
- [x] Attempted 40 live cases with pacing. 35 passed, zero recorded violations. The earlier run passed 28. See README for the breakdown.

## Phase 6: Extras, only if Phases 1 to 5 pass
- [x] Selected Hinglish commands tested locally.
- [x] G2 past-order suggestions and G3 order status via SSE tested locally.
- [x] Voice draft and read-aloud controls tested with simulated browser APIs.
- [x] Production website deployed. Desktop Chrome passed simulated speech revisions, manual edits and late events.
- [ ] Retest physical dictation and speaker playback after the repeated-fragment fix.
- [x] Configure the production model credential with authorization and redeploy.
- [ ] Verify a model-backed request on Vercel.

## Schedule (internal target 25 December)

The organizer screenshots show a submission deadline of **27 December 2026, 11:59 PM IST**. Links lock at submission. Keep the public app and its dependencies available through **31 January 2027**. The page still specifies five days of commits despite the longer date range.

| Date | Goal | Commit and push |
|---|---|---|
| 21 | Core logic, review fixes | required |
| 22 | Database, REST, `/mcp`, first deploy | required |
| 23 | Genie | required |
| 24 | Evals, README, ARCHITECTURE | required |
| 25 | Buffer, final checks, submit | required |

## Before submitting (organizer's checklist)
- [x] Public GitHub repository verified. Local commits on 21, 22, 23 and 24 December.
- [x] Repository created 21 December at 14:43 IST, after the stated midnight unlock.
- [ ] Verify a fifth day of substantive commits on the public repository.
- [x] Targeted scan of local Git history found no known credential values, tracked private env files or common key patterns on 24 December. Repeat before submission.
- [ ] Repeat the public walkthrough after deploying the guest checkout gate. Test both login and registration with a saved guest cart.
- [x] `README.md`: setup, `.env.example`, guest and reviewer access, feature status, AI usage log.
- [x] `ARCHITECTURE.md`: diagram, data model, trade-offs.
- [x] Verified /api/eval/token, /mcp and eight tool names against the repository specification.
- [x] Cross-checked the organizer's requirements and submission screenshots on 24 December.
- [ ] Check both locked links before submission. Prepare three lines within 600 characters covering functionality, implementation and next improvement.
- [ ] Recheck public availability through 31 January, including backend wake-up and model quota.

### Scoring and open risks

The project contributes 50% and the 20-minute AI walkthrough contributes 50%. Core points are auth 10, commerce 15, MCP 20, agent 20, guardrails 15, evals 10 and engineering 10. Live bonus work can earn up to 30 additional points within the 100-point project cap. Only working live requirements count. The organizer runs 15 hidden ordering tasks through MCP.

- Broad discovery prioritizes eligible delivered favorites and diversifies remaining suggestions. A Bengaluru guest received five restaurants for each of the sweet, spicy and general prompts locally. Ownership, delivery status and tighter budgets were tested with disposable PostgreSQL.
- Read-only Hinglish cravings such as "kuch spicy milega kya?" can include question marks. Cart commands retain separate confirmation rules. The local Bengaluru spicy search found 13 restaurants. Chai and tikka returned none under the same profile.
- G1 remains partial. Tool activity streams and reply text arrives after validation. G2 and G3 cover past-order preferences and live tracking. Voice and Hinglish need live walkthrough checks. Group links and time/weather suggestions are optional.
- A real MCP client is sufficient. Inspector and Cursor were already tested. Claude Desktop is optional.

Also check:
- [x] Clean public source archive at 4f751b1 built with npm ci. Official dataset seeded twice on a disposable PostgreSQL 18 database (120 restaurants and 3,000 dishes).
- [x] Remote SDK token, listTools and view_cart verified. Inspector and Cursor were previously verified.
- [ ] Claude Desktop bridge instructions remain untested.

## Walkthrough answers
1. **Why is the confirmation ID in code?** It binds approval to one user's exact cart, once, for 5 minutes. It does not prove a human agreed; Genie's host gate does that, and external clients rely on their own prompts.
2. **Ask or act?** Act when constraints narrow the choice; ask once when they don't.
3. **An eval failure:** Cases 8 and 22 lost the second serving when selecting a numbered choice. Genie now carries the requested count into the next selection. The database checks caught the error and verified the fix.
