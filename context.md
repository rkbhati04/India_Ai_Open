# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-21 20:57 +05:30 by Antigravity

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Phase 0, 1, 2 + REVIEW.md fixes done.
- Phase 3 done and deployed!
  - Neon Postgres seeded (120 restaurants, 3,000 dishes) via batched `scripts/seed.ts`.
  - Render deployed live at `https://india-ai-open.onrender.com`.
  - `npm run build`, `npm test` (6 files, 33/33 tests), and live `BASE_URL=https://india-ai-open.onrender.com npm run smoke` (`ALL PASSED`) all green.
- Deadline: 2026-12-25 evening (coding finished before 2026-12-26).

## Next action
1. Owner runs git commands to commit batched `scripts/seed.ts` and updated docs (`context.md`, `docs/IMPLEMENTATION_PLAN.md`).
2. Optional: verify `/mcp` in MCP Inspector against `https://india-ai-open.onrender.com/mcp`, and set an uptime ping on `/health`.
3. Next coding phase: Phase 4 (Genie web app + agent loop + host approval gate) and any remaining Commerce REST routes.

## Half done
Nothing.

## Traps to remember
- Render free tier sleeps after 15 idle minutes (~50s cold start); keep `/health` pinged if needed.
- Data lives under `dataset/twiggy_genie_v1/` (gitignored); Neon holds the seeded catalog.
- Never mount `express.json()` on `/mcp` (only on `/api`).
- Data says `peanut`, not `peanuts`; `"nuts"` expands to both `tree_nut` and `peanut`.
- `confirmation_id` does not prove the user said yes; Genie's host must gate `place_order`.

## Open questions for the owner
None currently.

## Commands
- Typecheck: `npm run build` (`tsc --noEmit`)
- Test: `npm test` (`vitest run`)
- Seed DB: `npx tsx --env-file=.env scripts/seed.ts`
- Live Smoke: `$env:BASE_URL="https://india-ai-open.onrender.com"; npm run smoke`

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
