# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-21 15:32 +05:30 by Antigravity

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Phase 0 done: TypeScript + Vitest scaffolded; `dataset/twiggy_genie_v1/` verified (120 restaurants, 3,000 dishes, 7 allergens).
- Phase 1 in progress:
  - Allergen normalizer (`src/domain/allergens.ts`) + tests (`tests/allergens.test.ts`) passing.
  - Domain types (`src/domain/types.ts`), dataset loader (`src/data/loader.ts`, strips restaurant `description` per D-007), and code-level diet/allergen/closed-restaurant guardrails (`src/domain/guardrails.ts`) + tests passing (14/14 total).
- Deployment: none.

## Next action
1. Owner runs git commands to commit domain types, dataset loader, and guardrails.
2. Agent: Phase 1 next step — user store & auth service (`signup`, `login`, `profile`, `eval/token`) with per-user isolation tests.

## Half done
Nothing.

## Traps to remember
- Data lives under `dataset/twiggy_genie_v1/` (gitignored).
- Data says `peanut`, not `peanuts`. Normalise; reject unknown allergens (`src/domain/allergens.ts`).
- `prep_minutes` is per dish. Total = price x quantity (no fees).
- `confirmation_id` does not prove the user said yes; Genie's host must gate `place_order`.
- No tool returns restaurant `description` or accepts a delivery address.

## Open questions for the owner
- Hackathon deadline?

## Commands
- Typecheck: `npm run build` (`tsc --noEmit`)
- Test: `npm test` (`vitest run`)

## Layout
```
AGENTS.md  context.md  takeoff.md  README.md  ARCHITECTURE.md
package.json  tsconfig.json  .env.example  .gitignore
docs/SPECIFICATION.md  docs/IMPLEMENTATION_PLAN.md
src/data/loader.ts
src/domain/allergens.ts  src/domain/guardrails.ts  src/domain/types.ts
tests/allergens.test.ts  tests/guardrails.test.ts  tests/loader.test.ts
dataset/twiggy_genie_v1/   (dataset files, gitignored)
```
