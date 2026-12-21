# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-21 15:07 +05:30 by Antigravity

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Phase 0 done: TypeScript (`package.json`, `tsconfig.json`, `.env.example`, `.gitignore`) and Vitest installed; `dataset/twiggy_genie_v1/` verified (120 restaurants, 3,000 dishes, 7 canonical allergens).
- Phase 1 started: allergen normalizer (`src/domain/allergens.ts`) + unit tests (`tests/allergens.test.ts`) passing.
- Deployment: none.
- Deadline: 25-12-2026 (evening) With all code-work finished.

## Next action
1. Owner runs git commands below to commit Phase 0 + allergen normalizer.
2. Agent: Phase 1 next step — dataset loader/types (`src/data/loader.ts`) + diet/guardrail rules with tests.

## Half done
Nothing.

## Traps to remember
- Data lives under `dataset/twiggy_genie_v1/` (gitignored).
- Data says `peanut`, not `peanuts`. Normalise; reject unknown allergens (`src/domain/allergens.ts`).
- `prep_minutes` is per dish. Total = price x quantity (no fees).
- `confirmation_id` does not prove the user said yes; Genie's host must gate `place_order`.
- No tool returns restaurant `description` or accepts a delivery address.

## Open questions for the owner
- 26-12-2026 ( so we will finish the coding part on 25th december evening)

## Commands
- Typecheck: `npm run build` (`tsc --noEmit`)
- Test: `npm test` (`vitest run`)

## Layout
```
AGENTS.md  context.md  takeoff.md  README.md  ARCHITECTURE.md
package.json  tsconfig.json  .env.example  .gitignore
docs/SPECIFICATION.md  docs/IMPLEMENTATION_PLAN.md
src/domain/allergens.ts
tests/allergens.test.ts
dataset/twiggy_genie_v1/   (dataset files, gitignored)
```
