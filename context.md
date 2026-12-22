# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-22 14:43 IST by Codex

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Local main and origin/main at 2d12508 include 136bef7. GitHub public, created 21 Dec 2026 14:43:47 IST. Confirm brief unlock time. Render served older behavior during the latest check. Active deployment SHA unknown.
- D-025 and D-026 verified locally with npm.cmd run build, npm.cmd test (44/44), scripts/smoke.ts (49/49, in-memory). Live npm.cmd run smoke again failed 4/49 checks (MCP dish ETA, Jeera Rice cart ETA match, removal invalidation and REST/MCP dish ETA parity).
- Search now exposes dishes[].eta_mins for REST and MCP. Edited previews return CART_CHANGED (409). See docs/SPECIFICATION.md section 6.
- Neon verified 120 restaurants and 3000 dishes. One reviewer account created via live signup. Login, profile and hashed token verified in Neon. Keep DEMO_EMAIL and DEMO_PASSWORD in ignored .env only.
- Official MCP Inspector CLI 2.20.0 listed eight tools and called view_cart. Cursor Agent called view_cart and search_restaurants on the live server. Claude Desktop was not tested.
- Deadline: 2026-12-25 evening.

## Next action
Check Render Events for 136bef7. Once deployed, run $env:BASE_URL="https://india-ai-open.onrender.com"; npm.cmd run smoke and verify all 49 checks. Discuss Option B layout and theme before coding. D-027 accepted. Exact Gemini model pending quota and tool tests.

## Half done
Phase 4 discussion only. No implementation started. Latest Render run 45/49. Deployment investigation pending. Cursor previously reproduced the R073 ETA and stale ID issues.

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
db/schema.sql  scripts/seed.ts  scripts/smoke.ts
docs/SPECIFICATION.md  docs/IMPLEMENTATION_PLAN.md
src/data/loader.ts  src/db/{auth,catalog,pool,store}.ts
src/domain/{allergens,cities,guardrails,types}.ts
src/server/{index,tools}.ts  src/services/{auth,commerce,eta}.ts
tests/{allergens,auth,commerce,dbStore,guardrails,loader,server}.test.ts
```
