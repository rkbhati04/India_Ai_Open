# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-21 20:08 +05:30 by Antigravity

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Phase 0, 1, 2 + REVIEW.md fixes done.
- Phase 3 Tasks 0–5 done locally:
  - Task 0 (budget cap) & Task 1 (elapsed-time order status `ORDER_STEP_MS`, default 60s) done.
  - Task 2 (Postgres): `db/schema.sql`, `scripts/seed.ts`, `src/db/{pool,catalog,auth,store}.ts`, `CommerceService` `hydrate`/`exportState`/`evict`.
  - Task 3 & 4 (Server + MCP): `src/server/index.ts` (Express 5, `/health`, `/api/*`, `/mcp` Streamable HTTP with Bearer auth) & `src/server/tools.ts` (8 typed tools).
  - Task 5 (Smoke): `npm run build`, `npm test` (6 files, 33/33 tests), and local `scripts/smoke.ts` (`ALL PASSED`).
- Deployment: pending (Task 6: Neon + Render).
- Deadline: 2026-12-25 evening (coding finished before 2026-12-26).

## Next action
1. Owner runs git commands to commit `src/server/tools.ts`, `src/server/index.ts`, and updated docs.
2. Owner follows Task 6 deploy steps (Neon Postgres + `scripts/seed.ts` + Render web service + `BASE_URL=https://... npm run smoke`).
3. Agent (next session): add REST commerce routes if needed, then Phase 4 (Genie web app + agent loop).

## Half done
Nothing.

## Traps to remember
- Data lives under `dataset/twiggy_genie_v1/` (gitignored); run `npx tsx --env-file=.env scripts/seed.ts` from laptop to seed Neon before Render starts.
- Never mount `express.json()` on `/mcp` (only on `/api`).
- Data says `peanut`, not `peanuts`; `"nuts"` expands to both `tree_nut` and `peanut`.
- `confirmation_id` does not prove the user said yes; Genie's host must gate `place_order`.
- No tool returns restaurant `description` or accepts a delivery address.

## Open questions for the owner
None currently.

## Commands
- Typecheck: `npm run build` (`tsc --noEmit`)
- Test: `npm test` (`vitest run`)
- Start server: `npx tsx src/server/index.ts`
- Seed DB: `npx tsx --env-file=.env scripts/seed.ts`
- Smoke: `BASE_URL=http://127.0.0.1:3099 npm run smoke`

## Layout
```
AGENTS.md  context.md  takeoff.md  REVIEW.md  phase3.md  README.md  ARCHITECTURE.md
package.json  tsconfig.json  .env.example  .gitignore
db/schema.sql  scripts/seed.ts  scripts/smoke.ts
docs/SPECIFICATION.md  docs/IMPLEMENTATION_PLAN.md
src/data/loader.ts  src/db/{auth,catalog,pool,store}.ts
src/domain/{allergens,cities,guardrails,types}.ts
src/server/{index,tools}.ts  src/services/{auth,commerce,eta}.ts
tests/{allergens,auth,commerce,dbStore,guardrails,loader}.test.ts
```
