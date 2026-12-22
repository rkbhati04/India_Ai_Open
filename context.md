# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-22 11:53 IST by Codex

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Backend live at https://india-ai-open.onrender.com. Local origin/main at ccb6cd3. D-017 through D-022 implemented.
- Build passed, 42/42 tests passed. During deployment 20 smoke checks failed, including HTTP 404 on /api/cart. After rollout all 44 live checks passed.
- Neon verified 120 restaurants and 3000 dishes. One reviewer account created via live signup. Login, profile and hashed token verified in Neon. Keep DEMO_EMAIL and DEMO_PASSWORD in ignored .env only.
- Official MCP Inspector CLI 2.20.0 listed all eight public tools and called view_cart with an isolated eval token. Node 22.14 emitted an engine warning. Cursor and Claude Desktop remain unverified.
- Deadline: 2026-12-25 evening.

## Next action
1. Guide owner through a desktop MCP check if desired. Verify tools/list and view_cart with a fresh eval token.
2. On owner request, begin Phase 4 (Genie web app, agent loop and host approval gate).

## Half done
Nothing.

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
