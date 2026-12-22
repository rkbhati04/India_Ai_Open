# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-22 11:39 IST by Codex

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Backend implemented locally. Earlier deployment at https://india-ai-open.onrender.com predates these fixes. Verify after deploy.
- 2026-12-22 changes (check git log/status before staging):
  - REST commerce routes added in `src/server/index.ts` using `runForUser` and zod validation; shared formatters exported from `src/server/tools.ts`.
  - `scripts/smoke.ts` now checks REST add/preview/place/track/cancel and 401 without token.
  - Allergen aliases expanded in `src/domain/allergens.ts`; test added in `tests/allergens.test.ts`.
  - `POST /api/eval/token` rate-limited to 30/min per IP; `trust proxy` set to 1; test in `tests/server.test.ts`.
  - `getMenu` ETA uses max dish `prep_minutes`; regression test in `tests/commerce.test.ts`.
- D-021 and D-022 local commerce and API changes verified by build, 42 tests and 44 in-memory smoke checks. No live or Neon run this session.
- Previous session reported 404 for new REST routes on Render. Current live status unverified.
- Commerce commit 8f394aa and API commit e715a7e seen locally. D-021 requires fresh previews after rollout. D-022 adds strict schemas, spice filters and tracking details. README, architecture, spec and plan aligned with local behavior.
- Pending checklist items include reviewer demo accounts and external MCP client verification.
- Deadline: 2026-12-25 evening.

## Next action
1. Owner reviews remaining allergen, test and documentation changes, commits and pushes. Wait for Render deploy.
2. Rerun live smoke: `$env:BASE_URL="https://india-ai-open.onrender.com"; npm.cmd run smoke`; expect `ALL PASSED`.
3. Continue with Phase 4 (Genie web app + agent loop + host approval gate).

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
