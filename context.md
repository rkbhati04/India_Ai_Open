# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-21 17:26 +05:30 by Antigravity

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Phase 0 done: TypeScript + Vitest scaffolded; `dataset/twiggy_genie_v1/` verified (120 restaurants, 3,000 dishes, 7 allergens).
- Phase 1 done:
  - Allergen normalizer (`src/domain/allergens.ts`), domain types (`src/domain/types.ts`), city coordinates (`src/domain/cities.ts`).
  - Dataset loader (`src/data/loader.ts`, strips `description` per D-007).
  - Code-level guardrails (`src/domain/guardrails.ts`).
  - Auth & user store (`src/services/auth.ts`: signup, login, profile, eval token) + tests (19/19 passing).
- Deployment: none.
- Deadline: 2026-12-25 evening (coding finished before 2026-12-26).

## Next action
1. Owner runs git commands to commit city coords + auth service.
2. Agent: Phase 2 — Commerce service (`search_restaurants`, `get_menu`, ETA Haversine + prep, cart with constraints, `preview_order`, `place_order`, `track_order`, `cancel_order`, and order-status simulator) + tests.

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

## Layout
```
AGENTS.md  context.md  takeoff.md  README.md  ARCHITECTURE.md
package.json  tsconfig.json  .env.example  .gitignore
docs/SPECIFICATION.md  docs/IMPLEMENTATION_PLAN.md
src/data/loader.ts
src/domain/allergens.ts  src/domain/cities.ts  src/domain/guardrails.ts  src/domain/types.ts
src/services/auth.ts
tests/allergens.test.ts  tests/auth.test.ts  tests/guardrails.test.ts  tests/loader.test.ts
dataset/twiggy_genie_v1/   (dataset files, gitignored)
```
