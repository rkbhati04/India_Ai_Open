# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-22 18:33 IST by Codex

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Phase 4.4 implemented locally. Backend 9cac478 on main and origin/main. Neon conversations table and recent index applied and verified. Full Neon chat round trip pending.
- Genie on port 3001 supports POST /api/chat with message, plus conversation_id and version together for continuation. Multiple chats share one live cart. Host handles edits via MCP. No checkout.
- Both builds, 51 backend tests, local in-memory smoke, 9 Genie unit tests and 14 host tests passed.
- Live Gemini 3.5 Flash-Lite and local MCP passed six synthetic turns (1886 + 2373 model tokens, then four deterministic turns). Earlier repeat returned 502 on cart total. Direct totals now use the live cart read.
- Render returned 502 with x-render-routing no-deploy, then GET /health 200 but unauthenticated GET /api/conversations 404 instead of 401. Current deployment unverified.
- GitHub public, created 21 Dec 2026 14:43:47 IST. Confirm brief unlock time. Backend fixes verified on Render following manual deployment.
- Search now exposes dishes[].eta_mins for REST and MCP. Edited previews return CART_CHANGED (409). See docs/SPECIFICATION.md section 6.
- Neon verified 120 restaurants and 3000 dishes. One reviewer account created via live signup. Login, profile and hashed token verified in Neon. Keep DEMO_EMAIL and DEMO_PASSWORD in ignored .env only.
- Official MCP Inspector CLI 2.20.0 listed eight tools and called view_cart. Cursor Agent called view_cart and search_restaurants on the live server. Claude Desktop was not tested.
- Deadline: 2026-12-25 evening.

## Next action
Verify Render deploy of 9cac478 or later. Check /health 200 and unauthenticated /api/conversations 401, then test authenticated persistence with a synthetic account. Plan Phase 4.5 preview and explicit approval gate before enabling placement.

## Half done
No unfinished local function. Cart edits and history appends are separate transactions. Refresh both on conflict. Temporary six-turn Gemini window needs comparison before final prototype. Confirm visual mockups with owner before coding UI. Evals pending.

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
