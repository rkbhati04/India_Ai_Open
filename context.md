# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-21 18:20 +05:30 by Antigravity

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Phase 0 & 1 done: TypeScript + Vitest, dataset loader, allergen normalizer (`Map` lookup, `"nuts"` -> `tree_nut`+`peanut`), code-level guardrails, city coordinates, auth & user store.
- Phase 2 done + all 9 `REVIEW.md` items fixed and tested:
  - `placeOrder` enforces `overBudgetConfirmed` (`#1`), resets `cart.constraints` (`#4`), and binds `deliveryAddress`/`deliveryCoords` + unit prices into `cartHash` (`#7`).
  - `addToCart` removed bypass flags (`#2`) and validates on tentative state before mutating (`#3`).
  - `searchRestaurants`, `getMenu`, `addToCart`, `viewCart` share chat `constraints` (`#5`), filter per-dish ETA, and `previewOrder` rechecks ETA (`#6`).
  - All 5 test files / 30 tests passing.
- Deployment: none.
- Deadline: 2026-12-25 evening (coding finished before 2026-12-26).

## Next action
1. Owner runs git commands to commit `REVIEW.md` fixes.
2. Agent: Phase 3 — install MCP SDK + HTTP server, expose Commerce REST API (including `POST /api/eval/token`) and Streamable HTTP `/mcp` with all 8 tools + tests.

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
AGENTS.md  context.md  takeoff.md  REVIEW.md  README.md  ARCHITECTURE.md
package.json  tsconfig.json  .env.example  .gitignore
docs/SPECIFICATION.md  docs/IMPLEMENTATION_PLAN.md
src/data/loader.ts
src/domain/allergens.ts  src/domain/cities.ts  src/domain/guardrails.ts  src/domain/types.ts
src/services/auth.ts  src/services/commerce.ts  src/services/eta.ts
tests/allergens.test.ts  tests/auth.test.ts  tests/commerce.test.ts  tests/guardrails.test.ts  tests/loader.test.ts
dataset/twiggy_genie_v1/   (dataset files, gitignored)
```
