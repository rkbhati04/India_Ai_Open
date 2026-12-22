# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-22 18:23 IST by Codex

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Phase 4.4 in progress. Conversation schema and index applied and verified on Neon. Conversation routes and atomic cart swap wired locally.
- Phase 4.3 POST /api/chat in Genie supports single-turn search, menu, cart and tracking. Live Gemini 3.5 Flash-Lite with local MCP passed both check:agent cases (search 2292 tokens, cart 1431). No deployment performed.
- 4.3 backend supports temporary_filters on MCP search/menu. Build, 45 tests and 49 local smoke checks passed. Deploy backend before pointing Genie at Render.
- 4.2 complete locally. Server-only Google provider in genie/server/gemini.ts. Live minimal request HTTP 200 (6 tokens) and SDK tool proposal view_cart (97 tokens). No MCP tool executed by Gemini. Quota limits unverified.
- Phase 4.1 complete locally. Independent genie/ Next.js host on port 3001 with GET /api/health and GET /api/cart via MCP view_cart. No deployment changes.
- Both builds passed, 45 backend tests, 49 local smoke checks, 10 Genie host tests and 3 offline provider tests passed. No current failures.
- GitHub public, created 21 Dec 2026 14:43:47 IST. Confirm brief unlock time. Backend fixes verified on Render following manual deployment.
- Build and 44 tests passed. During deployment /health returned 502 and smoke received HTML. Recovered on retry with 49/49 live smoke checks and /health 200. No current failing command.
- Search now exposes dishes[].eta_mins for REST and MCP. Edited previews return CART_CHANGED (409). See docs/SPECIFICATION.md section 6.
- Neon verified 120 restaurants and 3000 dishes. One reviewer account created via live signup. Login, profile and hashed token verified in Neon. Keep DEMO_EMAIL and DEMO_PASSWORD in ignored .env only.
- Official MCP Inspector CLI 2.20.0 listed eight tools and called view_cart. Cursor Agent called view_cart and search_restaurants on the live server. Claude Desktop was not tested.
- Deadline: 2026-12-25 evening.

## Next action
Integrate Genie conversation memory and edits, then run both builds, tests, smoke and live synthetic chat. Keep placement unavailable until the host approval gate is tested.

## Half done
The read-only agent is local. Live model tests covered search and cart only. Menu and tracking used simulated Gemini. Approval gate, writes and UI pending. Do not print keys. Check project limits in AI Studio before evaluation.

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
genie/{app/api/{cart,health}/route.ts,server/twiggy.ts,tests/host.mjs,package.json,next.config.mjs}
db/schema.sql  scripts/seed.ts  scripts/smoke.ts
docs/SPECIFICATION.md  docs/IMPLEMENTATION_PLAN.md
src/data/loader.ts  src/db/{auth,catalog,pool,store}.ts
src/domain/{allergens,cities,guardrails,types}.ts
src/server/{index,tools}.ts  src/services/{auth,commerce,eta}.ts
tests/{allergens,auth,commerce,dbStore,guardrails,loader,server}.test.ts
```
