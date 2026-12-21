# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-21 19:52 +05:30 by Antigravity

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Phase 0, 1, 2 + REVIEW.md fixes done.
- Phase 3 in progress:
  - Task 0 done: `previewOrder` uses `Math.min(constraints.maxTotal ?? Infinity, user.defaultBudget)`.
  - Task 1 done: elapsed-time order status (`ORDER_STEP_MS`, default 60000ms), removed `setTimeout` / `advanceOrder` / `dispose`.
  - Dependencies installed: `@modelcontextprotocol/server` 2.6.0, `@modelcontextprotocol/node` 2.1.3, `@modelcontextprotocol/client` 2.6.0, `zod` 4, `express` 5, `pg` 8, `tsx` in dependencies, `"smoke": "tsx scripts/smoke.ts"`.
  - `npm run build` and `npm test` (31/31) passing.
- Deployment: none.
- Deadline: 2026-12-25 evening (coding finished before 2026-12-26).

## Next action
1. Owner runs git commands to commit Phase 3 Task 0, Task 1, and dependencies.
2. Agent: Phase 3 Task 2 — Postgres (`db/schema.sql`, `scripts/seed.ts`, `loadCatalogFromDb()`, `CommerceService` `hydrate`/`exportState`/`evict`, `withUser` row lock + parallel test, `src/db/auth.ts`).

## Half done
Nothing.

## Traps to remember
- Data lives under `dataset/twiggy_genie_v1/` (gitignored).
- Data says `peanut`, not `peanuts`. Normalise; reject unknown allergens (`src/domain/allergens.ts`).
- `prep_minutes` is per dish. Total = price x quantity (no fees).
- `confirmation_id` does not prove the user said yes; Genie's host must gate `place_order`.
- No tool returns restaurant `description` or accepts a delivery address.

## Open questions for the owner
None currently.

## Commands
- Typecheck: `npm run build` (`tsc --noEmit`)
- Test: `npm test` (`vitest run`)
- Smoke (once server runs): `npm run smoke`

## Layout
```
AGENTS.md  context.md  takeoff.md  REVIEW.md  phase3.md  README.md  ARCHITECTURE.md
package.json  tsconfig.json  .env.example  .gitignore
docs/SPECIFICATION.md  docs/IMPLEMENTATION_PLAN.md
scripts/smoke.ts
src/data/loader.ts
src/domain/allergens.ts  src/domain/cities.ts  src/domain/guardrails.ts  src/domain/types.ts
src/services/auth.ts  src/services/commerce.ts  src/services/eta.ts
tests/allergens.test.ts  tests/auth.test.ts  tests/commerce.test.ts  tests/guardrails.test.ts  tests/loader.test.ts
dataset/twiggy_genie_v1/   (dataset files, gitignored)
```
