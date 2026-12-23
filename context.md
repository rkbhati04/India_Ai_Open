# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-23 22:05 IST by Codex

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Closed-restaurant database race fixed. PostgreSQL rechecks the restaurant row under FOR SHARE before persisting additions, preview or confirmation. Tested closure after startup, including updates and rollback. 67 backend tests and isolated PostgreSQL replay passed.
- Hinglish lookup, quantity edits and optional speech controls passed 52 Genie tests and 5 Chrome tests. Speech APIs mocked. Live free-tier rerun started. Prior 429 report saved as live-pilot.json.
- Browser requests stream tool progress via NDJSON and render validated replies. SSE order updates are scoped to the session. 51 Genie tests passed including foreign-user denial and terminal cancellation. No token streaming.
- 5.5-7. Owner-scoped preferences, delivered-order suggestions and optional local MiniLM retrieval tested with PGlite/pgvector. Offline 36/40, no observed violations, 257.48 ms average, four unavailable branches. Existing live report still partial.
- 5.3-4 local. Genie checks active same-restaurant orders at checkout. PLACED-only additions require separate decision, new preview and approval. Verified isolated PGlite order identity, closed/accepted/cancelled races, injected description exclusion, 67 backend tests, 47 Genie tests plus one PostgreSQL replay, four Chrome tests and smoke.
- 5.1-2 local build and 45 Genie tests passed, including the Hyderabad paneer replay, spelling correction, spice filter, servings and ordinal checkout preview. No live provider calls.
- Cart replies now give serving prices, plain delivery estimates and review instructions. Verified the Hyderabad two-serving INR 572 / 32 minute example on 3103. Both builds, 59 backend tests, 44 Genie tests and smoke passed. Browser suite not rerun for copy changes.
- Phase 5. Isolated PostgreSQL + Next + MCP. Cases 8 and 22 lost quantity in pilot, now fixed. Offline 36/40, 4 unexercised. npm run eval:live stopped on Gemini HTTP 429 in case 6. Owner confirmed 15 RPM. Added 5-second spacing in genie/evals/provider.mjs instrument(), verified with a fake clock. No new live run.
- Cross-menu fix on 067d204. Use http://localhost:3103 with existing in-memory backend 127.0.0.1:3100. Older 3101 and 3102 previews are stale. No deployment.
- Verified Sweet Corner 85 item 23 after Desi Cafe 55 item 17, keep/replace buttons and typed confirmations. Tested recovery on simulated old history. Store up to five earlier lists plus current per chat.
- INR formatting via Intl. Plain dish orders use MCP search. No samosa in catalog, so no match is expected. Browse lists nearby restaurants then opens their safe menu. New preview returned 18 eligible restaurants for Bengaluru veg.
- Both builds, 59 backend tests, local smoke, 44 Genie tests and 4 Chrome tests passed.
- Browser entry genie/app/page.tsx, style.css and art.tsx. Cookie session actions under genie/app/api/web/[action]/route.ts. Authenticated GET /api/orders added to Twiggy. Deploy backend before pointing web app at Render. Browser tests use Playwright + installed Chrome per README. No deployment performed.
- Bound checkout stages live in order_confirmations.data, never editable history. No new SQL or secrets. Genie uses deterministic host approval. No model tool for placement.
- Genie POST /api/chat on port 3001 takes message plus conversation_id and version together for continuation. One cart per user. Try checkout, yes, second yes only for warnings requiring approval, order status.
- Tests include forged history, stale and racing approvals, a simulated lost placement response and receipt recovery across service instances with FakePgPool. Actual Neon and Render checkout still unverified.
- Phase 4.4 Neon conversation schema and recent index verified. Render conversation route returned 401 without credentials after manual deployment.
- GitHub public, created 21 Dec 2026 14:43:47 IST. Confirm brief unlock time. Backend fixes verified on Render following manual deployment.
- Search now exposes dishes[].eta_mins for REST and MCP. Edited previews return CART_CHANGED (409). See docs/SPECIFICATION.md section 6.
- Neon verified 120 restaurants and 3000 dishes. One reviewer account created via live signup. Login, profile and hashed token verified in Neon. Keep DEMO_EMAIL and DEMO_PASSWORD in ignored .env only.
- Official MCP Inspector CLI 2.20.0 listed eight tools and called view_cart. Cursor Agent called view_cart and search_restaurants on the live server. Claude Desktop was not tested.
- Deadline: 2026-12-25 evening.

## Next action
Finish paced live evaluation and verify updated docs. No rebuild during the live run.

## Half done
No unfinished local function. Approval and placement use trusted commerce state. Conversation version checks and appends are separate from the commerce transaction. On interrupted placement recover via order status. Review temporary six-turn window before final prototype. Live eval incomplete.

## Traps to remember
- Render free tier sleeps after 15 idle minutes (~50s cold start).
- Data lives under `dataset/twiggy_genie_v1/` (gitignored); Neon holds the seeded catalog.
- Never mount `express.json()` on `/mcp` (only on `/api`).
- Dataset README has no individual allergen list; distinct dish allergens are the 7 canonical values in `src/domain/allergens.ts`.
- Allergen aliases are expanded; truly unknown names (sesame, mustard, sulfites) still throw `UnknownAllergenError`.
- Rate limiter is in-memory per process (30/min per IP), so restarts reset it; `trust proxy` is 1 for Render.
- `confirmation_id` does not prove the user said yes; Genie's host must gate `place_order`.

## Open questions for the owner
None currently.

## Commands
- Optional live API check (consumes quota): npm.cmd --prefix genie run check:gemini
- Genie (root deps and dataset required for tests): Push-Location genie; npm.cmd ci; npm.cmd run build; npm.cmd test; Pop-Location
- Local Genie: npm.cmd --prefix genie run dev (default Twiggy origin http://127.0.0.1:3000, override in genie/.env.local)
- Typecheck: `npm run build` (`tsc --noEmit`)
- Test: `npm test` (`vitest run`)
- Seed DB: `npx tsx --env-file=.env scripts/seed.ts`
- Local server: `$env:PORT="3100"; npx tsx --env-file=.env src/server/index.ts`
- Local Smoke: `$env:BASE_URL="http://127.0.0.1:3100"; npm.cmd run smoke`
- Live Smoke: `$env:BASE_URL="https://india-ai-open.onrender.com"; npm.cmd run smoke`

## Layout
```
AGENTS.md  context.md  takeoff.md  REVIEW.md  PHASE3.md  README.md  ARCHITECTURE.md
package.json  tsconfig.json  .env.example  .gitignore
genie/{app/api/{cart,health,chat}/route.ts,server/{agent,gemini,twiggy}.ts,server/conversation/,tests/,package.json,next.config.mjs}
db/schema.sql  scripts/seed.ts  scripts/smoke.ts
docs/SPECIFICATION.md  docs/IMPLEMENTATION_PLAN.md
src/data/loader.ts  src/db/{auth,catalog,conversations,pool,store}.ts
src/domain/{allergens,cities,guardrails,types}.ts
src/server/{conversations,index,tools}.ts  src/services/{auth,commerce,eta}.ts
tests/{allergens,auth,commerce,dbStore,guardrails,loader,server}.test.ts
```
