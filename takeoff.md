# takeoff.md: decision log (append only, newest at the bottom)

Entry format:

```
## D-NNN | YYYY-MM-DD HH:MM IST | agent | Proposed / Accepted / Replaces D-xxx
Decision: ...
Why: ...
```

---

## D-001 | date not recorded | Gemini | Proposed
Decision: Three layers (commerce backend, MCP server, Genie); Genie uses only MCP; guardrails in code; two-step preview then place.
Why: One set of rules for Genie and external clients.

## D-002 | 2026-12-21 14:12 IST | Claude | Proposed
Decision: Genie's host code gates `place_order` on a later user turn and sets the approval flags itself.
Why: An LLM can call preview and place back to back, or pass `true` on its own.

## D-003 | 2026-12-21 14:12 IST | Claude | Proposed
Decision: `add_to_cart` gets `mode: add | set` (set 0 removes).
Why: The 8 required tools otherwise cannot edit a cart.

## D-004 | 2026-12-21 14:12 IST | Claude | Proposed
Decision: Chat constraints (allergens, diet, max total, ETA) are stored on the cart and enforced; over-budget needs explicit approval.
Why: Checking only the profile misses "no peanuts, under 300".

## D-005 | 2026-12-21 14:12 IST | Claude | Proposed
Decision: TypeScript throughout; MCP SDK v2 `createMcpHandler`; deploy a skeleton early; Hinglish as first bonus.
Why: Official SDK, current protocol, less last-day risk.

## D-006 | 2026-12-21 14:16 IST | Claude | Proposed
Decision: Normalise allergen names; reject unknown ones.
Why: Data uses `peanut`; earlier docs used `peanuts`.

## D-007 | 2026-12-21 14:16 IST | Claude | Proposed
Decision: Never return restaurant descriptions; no address parameter on any tool.
Why: 8 restaurants carry planted instructions.

## D-008 | 2026-12-21 14:16 IST | Claude | Proposed
Decision: Drop the keyword allergen check suggested at 14:12.
Why: Dishes have no descriptions and tags are consistent.

## D-009 | 2026-12-21 14:16 IST | Claude | Proposed
Decision: Enforce `is_open`; `open_hours` only warns (config flag, default off). ETA = max dish prep + ceil(km x 3). Users without coordinates use the city centre.
Why: Grading must not depend on time of day; dataset gives no speed or addresses.

## D-010 | 2026-12-21 14:55 IST | Owner | Accepted
Decision: The owner performs all git updates; agents only give commands.
Why: Owner's instruction.

## D-011 | 2026-12-21 14:55 IST | Claude | Proposed
Decision: Handoff through `AGENTS.md`, `context.md`, `takeoff.md`.
Why: Work must continue when one agent's free quota ends.

## D-012 | 2026-12-21 15:05 +05:30 | Owner | Accepted
Decision: Owner accepted all Proposed decisions (D-001 through D-009, and D-011).
Why: Owner confirmed in chat to proceed as planned.
