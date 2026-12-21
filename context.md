# context.md: current state (overwrite)

**Last updated:** 2026-12-21 19:57 +05:30 by Antigravity

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Phase 0, 1, 2 + REVIEW.md fixes done.
- Phase 3 in progress:
  - Task 0 (budget cap) & Task 1 (elapsed-time order status) done.
  - Task 2 (Postgres) done: `db/schema.sql`, `scripts/seed.ts`, `src/db/pool.ts`, `src/db/catalog.ts` (`loadCatalogFromDb`), `src/db/auth.ts` (`DbAuthService`, sha256 tokens), `src/db/store.ts` (`withUser` `FOR UPDATE` row lock), `CommerceService` `hydrate`/`exportState`/`evict`.
  - `npm run build` and `npm test` (6 files, 33/33 tests, including parallel `place_order`) passing.
- Deployment: none.
- Deadline: 2026-12-25 evening (coding finished before 2026-12-26).

## Next action
1. Owner runs git commands to commit Phase 3 Task 2 (Postgres layer).
2. Agent: Phase 3 Tasks 3 & 4 — `src/server/tools.ts` (8 MCP tools) and `src/server/index.ts` (Express 5 + `/health` + REST routes + `/mcp` Streamable HTTP) + run `npm run smoke` locally.

## Half done
Nothing.

## Traps to remember
- Data lives under `dataset/twiggy_genie_v1/` (gitignored); `scripts/seed.ts` seeds Postgres from local laptop.
- Data says `peanut`, not `peanuts`. Normalise; reject unknown allergens (`src/domain/allergens.ts`).
- `prep_minutes` is per dish. Total = price x quantity (no fees).
- `confirmation_id` does not prove the user said yes; Genie's host must gate `place_order`.
- No tool returns restaurant `description` or accepts a delivery address.

## Open questions for the owner
None currently.

## Commands
- Typecheck: `npm run build` (`tsc --noEmit`)
- Test: `npm test` (`vitest run`)
- Seed DB: `npx tsx --env-file=.env scripts/seed.ts`
- Smoke (once server runs): `npm run smoke`

## Layout
```
AGENTS.md  context.md  takeoff.md  REVIEW.md  phase3.md  README.md  ARCHITECTURE.md
package.json  tsconfig.json  .env.example  .gitignore
db/schema.sql  scripts/seed.ts  scripts/smoke.ts
docs/SPECIFICATION.md  docs/IMPLEMENTATION_PLAN.md
src/data/loader.ts  src/db/{auth,catalog,pool,store}.ts
src/domain/{allergens,cities,guardrails,types}.ts
src/services/{auth,commerce,eta}.ts
tests/{allergens,auth,commerce,dbStore,guardrails,loader}.test.ts
dataset/twiggy_genie_v1/   (dataset files, gitignored)
```
