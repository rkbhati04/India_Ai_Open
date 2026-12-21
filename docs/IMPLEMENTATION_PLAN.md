# Twiggy & Genie: Implementation Plan

Rule for every phase: a guardrail is done only when its test passes.

## Phase 0: Setup
- [ ] Create the **public** GitHub repo (must be created after the brief unlocks).
- [ ] TypeScript monorepo, database, `.env.example`, CI running tests.

## Phase 1: Data and auth (M1)
- [ ] Schema and idempotent seed (120 restaurants, 3,000 dishes, IDs unchanged).
- [ ] Allergen normalisation, with tests.
- [ ] Signup, login, profile, `/api/eval/token`, hashed tokens.
- [ ] Seeded demo accounts for reviewers.
- [ ] Per-user isolation tests.

## Phase 2: Walking skeleton, deployed
- [ ] `/mcp` with bearer auth, `get_menu` and `add_to_cart` (diet, allergen, closed checks).
- [ ] Deploy. Connect from MCP Inspector against the public URL.

## Phase 3: Commerce and remaining tools (M2, M3, M5)
- [ ] Commerce REST API (spec section 5).
- [ ] Search with filters and ETA.
- [ ] Cart edits, cart constraints.
- [ ] Preview and atomic place; high-value and budget approvals.
- [ ] Time-based simulator, track, cancel.
- [ ] Descriptions excluded from all tool output; test the 8 injected restaurants.
- [ ] Verify from Cursor or Claude Desktop.

## Phase 4: Genie (M4, G1)
- [ ] Signup, login and profile screens.
- [ ] Streaming chat, tool trace, live cart.
- [ ] Agent loop and **host approval gate**.
- [ ] Clarifying question, multi-turn edits.

## Phase 5: Evals (M6)
- [ ] Runner for all 40 intents with database-based checks.
- [ ] Record one real failure, its cause and fix.
- [ ] Publish numbers in README.

## Phase 6: Extras, only if Phases 1 to 5 pass
- [ ] Hinglish.
- [ ] G2 past-order memory, G3 live status.
- [ ] Voice.

## Schedule (submit by 25 December)

| Date | Goal | Commit and push |
|---|---|---|
| 21 | Core logic, review fixes | required |
| 22 | Database, REST, `/mcp`, first deploy | required |
| 23 | Genie | required |
| 24 | Evals, README, ARCHITECTURE | required |
| 25 | Buffer, final checks, submit | required |

## Before submitting (organizer's checklist)
- [ ] Repo public, with commits across the 5 days.
- [ ] No secrets in the repo **or its history**.
- [ ] Live link works in an incognito window.
- [ ] `README.md`: setup, `.env.example`, test logins, feature status, AI usage log.
- [ ] `ARCHITECTURE.md`: diagram, data model, trade-offs.
- [ ] Required endpoints and tool names kept exactly.

Also check:
- [ ] A fresh clone can get the dataset and seed the database by following the README.
- [ ] README MCP client instructions work as written.

## Walkthrough answers
1. **Why is the confirmation ID in code?** It binds approval to one user's exact cart, once, for 5 minutes. It does not prove a human agreed; Genie's host gate does that, and external clients rely on their own prompts.
2. **Ask or act?** Act when constraints narrow the choice; ask once when they don't.
3. **An eval failure:** fill in from Phase 5 with what actually happened.