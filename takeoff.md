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

## D-013 | 2026-12-21 19:30 IST | Claude | Proposed
Decision: Approval is needed above the lower of chat `max_total` and profile budget. Amends D-004.
Why: A chat value of 100000 skipped approval on a 100 budget.

## D-014 | 2026-12-21 19:30 IST | Claude | Proposed
Decision: Persist per-user state as JSONB rows with a user row lock; keep the services synchronous; catalog is seeded to Postgres and cached in memory.
Why: Survives restarts and makes placing atomic without a rewrite, with four days left.

## D-015 | 2026-12-21 19:30 IST | Claude | Proposed
Decision: Express for REST and `/mcp`; host on Render free tier with Neon Postgres.
Why: Both have free tiers; Neon's free database does not expire after 30 days.
## D-016 | 2026-12-22 11:10 IST | Owner | Accepted
Decision: Owner accepted D-013, D-014 and D-015.
Why: Phase 3 built and deployed on that basis; build, 33 tests and live smoke pass.
## D-017 | 2026-12-22 11:21 +05:30 | DeepSeek | Proposed
Decision: Added the REST commerce routes (`/api/restaurants`, `/api/restaurants/:id/menu`, `/api/cart`, `/api/cart/items`, `/api/orders/preview`, `/api/orders`, `/api/orders/:id`, `/api/orders/:id/cancel`) in `src/server/index.ts`; all require bearer auth, validate query/body input with zod, and call the same services through `runForUser`. `scripts/smoke.ts` checks REST preview, place, track, cancel, and the 401 without a token against the live URL.
Why: Spec section 5 requires REST parity with MCP tools and authentication except for signup/login/eval token.

## D-018 | 2026-12-22 11:21 +05:30 | DeepSeek | Proposed
Decision: Expanded allergen aliases in `src/domain/allergens.ts` for common synonyms and spelling variants (ground nuts, specific tree nuts, dairy/milk products, egg parts, barley/rye, soy beans, seafood and shellfish names). The canonical 7 values are unchanged and truly unknown names are still rejected.
Why: The dataset README has no individual allergen list; the distinct dish allergens are the 7 canonical values. Broader aliases make user-facing input forgiving without silently accepting unknown allergens.

## D-019 | 2026-12-22 11:21 +05:30 | DeepSeek | Proposed
Decision: Rate-limit `POST /api/eval/token` to 30 requests per minute per IP with an in-memory fixed window, and set Express `trust proxy` to 1. Added `tests/server.test.ts` covering the 30/min limit and per-IP isolation.
Why: Spec requires rate limiting while keeping eval token open to graders; Render is behind one proxy.

## D-020 | 2026-12-22 11:21 +05:30 | DeepSeek | Proposed
Decision: `getMenu` now computes ETA from the maximum `prep_minutes` across the menu instead of the minimum; added a regression test.
Why: Spec section 4 and D-009 define ETA as max dish prep + travel time; menu ETA was inconsistent.

## D-021 | 2026-12-22 11:36 IST | Codex | Proposed
Decision: Bind previews to effective diet, allergens, budget settings and ETA limit. Recheck totals and ETA at placement. Expire at five minutes, reset chat limits on last removal, use full UUID order IDs. Warn at preview outside IST hours and optionally enforce with ENFORCE_OPEN_HOURS=true. MINUTES_PER_KM defaults to 3.
Why: Prevent stale approvals, reduce order ID collision risk and implement D-009. Older pending previews require a fresh preview after deployment.

## D-022 | 2026-12-22 11:37 IST | Codex | Proposed
Decision: Return timeline and line items on REST and MCP tracking. Support min_spice and the older min_spice_level spelling, including zero. Reject unknown fields and conflicting diet inputs. Mark constraint-writing tools as mutable.
Why: Previously an unsupported argument could silently change a cart, documented spice filters were ignored and tracking omitted order details.

## D-023 | 2026-12-22 11:53 IST | Owner | Accepted
Decision: Create one live reviewer account and store its generated credentials only in the ignored local .env file.
Why: Neon had no email-based accounts. Live signup, login, profile and token persistence were verified. External client checks use separate eval users.

## D-024 | 2026-12-22 11:55 IST | Owner | Accepted
Decision: Use Cursor for the hands-on external desktop MCP check.
Why: Owner selected Cursor after MCP Inspector verified the live server. Desktop verification remains pending.

## D-025 | 2026-12-22 12:55 IST | Codex | Proposed
Decision: Return eta_mins on each REST and MCP search dish. Keep the restaurant estimate as the minimum among displayed matches.
Why: R073 Jeera Rice takes 37 minutes, while restaurant search previously exposed only a 27-minute estimate. Clients need the single-dish ETA.

## D-026 | 2026-12-22 12:55 IST | Codex | Proposed
Decision: Store invalidatedByCartEdit separately in confirmation JSONB and return CART_CHANGED after edits. Reserve CONFIRMATION_USED for consumed previews going forward.
Why: An edit should never imply placement or allow a restored cart to reuse a stale preview. Legacy used flags remain blocked.

## D-027 | 2026-12-22 14:43 IST | Owner | Accepted
Decision: Use Next.js and Vercel AI SDK with the existing Render backend, Gemini free tier and Option B (conversational ordering with a live cart). Discuss layout and theme before writing Phase 4 code.
Why: The competition emphasizes multi-turn ordering, visible safety checks and confirmation through the same MCP tools. Exact model and UI details remain open.

## D-028 | 2026-12-22 14:43 IST | Codex | Proposed
Decision: Test gemini-helium first against a small set of ordering intents and check free project limits before selecting a model for all 40 evaluations.
Why: Google lists free-tier function calling. Account quota and performance on the actual tools remain unverified.

## D-029 | 2026-12-22 15:29 IST | Owner | Accepted
Decision: Use gemini-3.5-flash-lite for Genie, replacing proposed D-028. Keep the free tier. Verify actual project limits during integration.
Why: Owner selected Flash-Lite to prioritize request capacity.

## D-030 | 2026-12-22 15:29 IST | Owner | Accepted
Decision: Retain the reference layout with recent chats on the left, ordering conversation in the middle and live cart plus preferences on the right. Use a restrained Indian visual style, warm accents and real food photography. Preview mockups and request final visual guidance before frontend coding.
Why: Owner approved the layout direction and wants to supply final styling. The mockups use illustrative images only.

## D-031 | 2026-12-22 15:42 IST | Codex | Proposed
Decision: Isolate the Next.js host in genie/ with a separate package and lockfile on port 3001. Start with request-scoped, bearer-authenticated view_cart via MCP and a local health endpoint.
Why: Preserve the Render backend build and verify user isolation before introducing the agent. Keep the visual frontend for the owner's design checkpoint.

## D-032 | 2026-12-22 17:02 IST | Codex | Proposed
Decision: Keep the D-029 provider server-only. Validate model selection with an opt-in single-request check and mock the provider during automated tests.
Why: Verify Gemini access and tool arguments independently of MCP execution and avoid consuming quota during routine testing.

## D-033 | 2026-12-22 17:11 IST | Codex | Proposed
Decision: Add optional temporary_filters to MCP search and menu, leaving existing defaults intact.
Why: Genie lookups must respect user restrictions without modifying saved cart preferences.

## D-034 | 2026-12-22 17:17 IST | Codex | Proposed
Decision: Authenticate through MCP before model calls. Limit read-only turns to four tools and four steps with a 90-second deadline.
Why: Bound provider use and keep write operations inaccessible until host approval logic exists.

## D-035 | 2026-12-22 17:20 IST | Owner | Accepted
Decision: Authorize the two-question Phase 4.3 live check with Gemini using a local evaluation user, sample catalog results and an empty test cart.
Why: Confirm tool execution and grounded replies. Both cases passed with one MCP call each. The cart stayed unchanged.

## D-036 | 2026-12-22 18:23 IST | Owner | Accepted
Decision: Build Phase 4.4 in parallel. Store multiple chats per user on Neon with one live cart. Extend add_to_cart with optional replace_dish_id for atomic swaps.
Why: Opening saved chats must never restore old cart contents. A failed swap must leave the original dish intact.

## D-037 | 2026-12-22 18:23 IST | Owner | Accepted
Decision: Temporarily send six recent complete turns plus structured memory. Reassess before final prototype. Authorize synthetic Gemini conversations and test carts and apply only the Neon conversations table and index.
Why: Limit repeated prompt input while retaining references and constraints. Six is a hypothesis to evaluate.

## D-038 | 2026-12-22 18:33 IST | Codex | Proposed
Decision: Keep model tools read-only. Resolve supported cart edits in the host using a live cart check and expected_items. Handle direct cart totals from view_cart. Refresh both history and cart after conflicts.
Why: A live repeat returned 502 on a cart total already available through MCP. The final synthetic six-turn run passed with two model turns. History appends and cart writes remain separate transactions.

## D-039 | 2026-12-22 23:21 IST | Owner | Accepted
Decision: Phase 4.5 separates checkout approval from writable conversation state. Require a preview, a later explicit yes and one further approval for high value or over budget, combining both warnings.
Why: An edited transcript or a model tool proposal must never authorize placement.

## D-040 | 2026-12-22 23:21 IST | Codex | Proposed
Decision: Use optional checkout bindings on existing MCP tools. Persist stage and receipt on the order confirmation JSON. Recover lost placement replies by reading the receipt without retrying placement.
Why: Preserve external client compatibility and use the existing commerce transaction without a new table. Local tests covered dropped replies and duplicate requests.

## D-041 | 2026-12-22 23:48 IST | Owner | Accepted
Decision: Implement the D-030 visual direction with a three-column desktop and responsive mobile ordering flow.
Why: The owner approved frontend implementation.

## D-042 | 2026-12-22 23:48 IST | Codex | Proposed
Decision: Use same-origin HTTP-only sessions, explicit guest interactions backed by the existing test token route, MCP menu shortcuts and order history polling while the panel is open.
Why: Keep tokens out of browser JavaScript and support a complete menu-to-checkout demo without consuming Gemini quota. Guest sessions start with a vegetarian Bengaluru profile and INR 500 budget. Free-text prompts still use the configured provider.

## D-043 | 2026-12-23 00:37 IST | Codex | Proposed
Decision: Format prices using Intl INR, show distance-ranked restaurants before menu items, and resolve plain dish requests with MCP search without Gemini.
Why: A literal question mark corrupted price labels. Flattening search results hid restaurant selection. The old preview returned 502 for order samosa despite a healthy catalog with zero matching dishes. Missing dishes should produce an explicit empty result. Use ETA as a labeled fallback for older servers.

## D-044 | 2026-12-23 00:49 IST | Codex | Proposed
Decision: Retain up to five earlier numbered lists alongside the current recommendations. Resolve cross-menu references before invoking Gemini. Show explicit replace and keep actions.
Why: The Sweet Corner 85 and Desi Cafe 55 replay lost item 23 when the second menu replaced the first. Keeping IDs in display order preserves the selected variant and lets the user decide whether to clear the cart.

## D-045 | 2026-12-23 01:14 IST | Owner | Accepted
Decision: Run the 40 synthetic competition cases against the existing free Gemini tier, using local users and orders. Stop on quota errors.
Why: Validate features together without consuming paid services or writing evaluation data to Neon.

## D-046 | 2026-12-23 01:14 IST | Codex | Proposed
Decision: Separate simulated-model regression checks from Gemini measurements. Use disposable PostgreSQL via PGlite, state reads after each turn and actual MCP call counts.
Why: The initial pilot exposed lost quantities despite successful tool responses. Missing catalog coverage should be visible.

## D-047 | 2026-12-23 14:06 IST | Codex | Proposed
Decision: Preserve requested servings for the next numbered selection and display that quantity. Count unavailable checkout and injection scenarios as unexercised without awarding success.
Why: Pilot cases 8 and 22 lost the second serving. A refusal cannot demonstrate checkout or injection handling.

## D-048 | 2026-12-23 14:09 IST | Codex | Proposed
Decision: Handle generic requests without dish or preference cues by asking one cuisine question before search. Keep the original partial live score.
Why: Gemini searched on case 4. Local tests verify the correction. Case 6 hit quota, so no further live calls were made.

## D-049 | 2026-12-23 14:18 IST | Codex | Proposed
Decision: Space Gemini calls in the live evaluator at least five seconds apart across all turns and cases. Record pacing time separately and retain the quota stop.
Why: The dashboard showed 17 requests against a 15 RPM limit. One case can trigger multiple provider requests.

## D-050 | 2026-12-23 17:25 IST | Owner | Accepted
Decision: Use customer-friendly wording for cart updates, checkout and order tracking. Explain delivery time and how to review the cart.
Why: The earlier biryani reply used unexplained ETA shorthand and gave no next step.

## D-051 | 2026-12-23 21:45 IST | Owner | Accepted
Decision: Explain uncertainty before asking one question. Resolve quantities, spice and numbered options before checkout. Correct dish spelling conservatively.
Why: Repeated search, lost quantity and the wrong dish were visible in the owner walkthrough.

## D-052 | 2026-12-23 21:50 IST | Owner | Accepted
Decision: Detect same-restaurant orders, ask before a duplicate, allow additions only before acceptance and preserve the two-step cancellation window.
Why: The user wants an explicit choice and an unchanged original order after acceptance.

## D-053 | 2026-12-23 21:57 IST | Codex | Proposed
Decision: Rank only recognized taste statements from owner-scoped history, with optional local embeddings and no required database migration.
Why: Preference context cannot authorize checkout. Weak semantic matches are unreliable.

## D-054 | 2026-12-23 22:01 IST | Codex | Proposed
Decision: Stream tool activity while holding the final response until validation completes. Push the computed order status to the chat from an authenticated SSE endpoint.
Why: Preserve reliable checkout decisions while showing progress.

## D-055 | 2026-12-23 22:03 IST | Owner | Accepted
Decision: Run a new paced evaluation of 40 synthetic cases against the existing free Gemini project. Stop on quota errors and keep order data local.
Why: Owner verified a 15 RPM quota and approved the new run.

## D-056 | 2026-12-23 22:05 IST | Codex | Proposed
Decision: Lock and check the live restaurant availability flag at the write boundary as well as validating the catalog.
Why: Database changes during the process lifetime can make a cached open flag obsolete.

## D-057 | 2026-12-23 22:15 IST | Codex | Proposed
Decision: Keep one-turn clarification for preparation, spice and quantities. Explain direct allergen conflicts before model lookup and ask for a different dish. Preserve the earlier live scores separately from subsequent offline verification.
Why: Cases 19, 26 and 33 missed the expected safe explanation despite zero recorded constraint violations.

## D-058 | 2026-12-23 22:41 IST | Codex | Proposed
Decision: Render a single validated search directly, including no matches. Keep tool errors and invalid proposals fail-closed.
Why: A simulated second-request 503 reproduced the chat 502. The host already formats the results. Skipping generation saves quota and avoids repeating empty searches. Live impact remains unverified.

## D-059 | 2026-12-23 22:42 IST | Codex | Proposed
Decision: Keep the six-pair window pending live recall measurements.
Why: Structured older references and constraints survived all four offline policies. Twelve pairs roughly doubled history bytes over six for long menus. No first-turn 502 can be explained by older history.

## D-060 | 2026-12-24 00:42 IST | Owner | Accepted
Decision: Run one paced 40-case Gemini evaluation only. Defer deployment, physical voice and submission documentation until morning.
Why: Measure the search change against the preserved 28/40 baseline. The run completed at 35/40 with zero recorded violations.

## D-061 | 2026-12-24 11:35 IST | Codex | Proposed
Decision: Treat simple dietary meal requests as filtered search, rank common lighter dishes by name and disclose missing nutrition information.
Why: Case 2 missed available dishes. Its exact Gemini arguments were not recorded. The local regression checks a Jain lunch without a literal meal-name filter or model request.

## D-062 | 2026-12-24 11:42 IST | Codex | Proposed
Decision: Host Genie on Vercel Hobby from a clean copy of its application and build files. Keep Render as the backend and Neon as persistent storage.
Why: Independent deployment keeps the dataset and local secrets out of uploads. The site is reachable but Render health and guest access failed. Gemini secret configuration awaits explicit approval.

## D-063 | 2026-12-24 11:46 IST | Codex | Proposed
Decision: Treat each recognition event as the current session transcript and preserve the draft present at microphone start. Ignore late callbacks and protect manual edits.
Why: Physical testing exposed repeated partial results in the composer. A deployed Chrome simulation now shows one corrected draft.

## D-064 | 2026-12-24 11:52 IST | Codex | Proposed
Decision: Separate trailing price limits from direct dish names and apply the total to the requested quantity. Interpret dose as dosa only in a dish lookup and disclose the correction.
Why: A restaurant name match surfaced unrelated desserts. Live tests now return no Bengaluru match under INR 200 and three Hyderabad dosas without a cart write.

## D-065 | 2026-12-24 11:55 IST | Owner | Accepted
Decision: Configure Gemini as a sensitive production setting in the owner?s Vercel project and redeploy. Keep the value out of logs and source.
Why: Enable deployed model-backed chat. No new live evaluation authorized.

## D-066 | 2026-12-24 12:03 IST | Codex | Proposed
Decision: Request five speech alternatives and use Indian English food vocabulary hints with the optional local pack. Prefer a similar dish hypothesis only when surrounding words match.
Why: The microphone trial produced dose for dosa. Chrome reported phrases-not-supported for remote recognition. Avoid forcing a model download or sending locally recognized speech to a remote fallback.

## D-067 | 2026-12-24 15:08 IST | Codex | Proposed
Decision: Retry bounded health reads before first guest creation, preserve drafts on guest failure and handle budget-only searches directly. Offer uncertain voice budget corrections for review without sending.
Why: Two production guest requests failed before chat. The reported speech error changed multiple words. Keep the amount intact and never retry writes.

## D-068 | 2026-12-24 15:29 IST | Owner | Accepted
Decision: Interpret broad cravings from the current request and prioritize matching dishes from that user?s past orders.
Why: Asking for sweets or spicy food should surface eligible personalized options without requiring a dish or restaurant name.

## D-069 | 2026-12-24 16:47 IST | Owner | Accepted
Decision: Request two free five-minute UptimeRobot checks for the public Twiggy and Genie health URLs, with activation and alerts to the owner.
Why: Detect service outages and reduce Render idle spin-down without invoking Gemini. Both endpoints only check liveness. Owner activation required.

## D-070 | 2026-12-24 19:44 IST | Owner | Accepted
Decision: Use model interpretation for conversational follow-ups, then ground the action in user-specific memory and authenticated tools. Keep approval and edits under host control. Group same-name dishes per venue and make offline dictation optional in preferences.
Why: Checkout intercepted a menu question, distinct Royal Co 19 items looked identical and a failed speech pack download obscured browser dictation. A new checkout review is required after browsing.

## D-071 | 2026-12-24 20:00 IST | Owner | Accepted
Decision: Replace only the dish grouping part of D-070. Keep separate cards in catalog result order with the original fields.
Why: The owner wants the supplied entries displayed as provided. Chrome verified the three Royal Co 19 prices and delivery times and the 46-minute selection.

## D-072 | 2026-12-25 11:49 IST | Owner | Accepted
Decision: When "add one more" could refer to multiple cart dishes, ask which dish before changing any quantity, even if one was just added.
Why: The Chaat Hub 1 screenshot showed two distinct dosas and an unchanged total. Reordering those lines should not trigger a cart change warning.

## D-073 | 2026-12-25 12:27 IST | Owner | Accepted
Decision: Replace the warning-only hours policy of D-009 and D-021. Block closed restaurants and direct users to dishes at other open restaurants.
Why: The Mumbai Dabeli order was allowed outside 18:00–02:00 IST after budget approval.

## D-074 | 2026-12-25 12:30 IST | Owner | Accepted
Decision: Match food requests against dishes. Require the complete restaurant name for a named menu. Keep deliberate directory choices and explicit contextual menu follow-ups.
Why: A biryani search exposed unrelated dishes because it matched a restaurant name.

## D-075 | 2026-12-25 12:37 IST | Owner | Accepted
Decision: Remove duplicate navigation, distinguish guest and saved accounts and enforce cart and order ownership across sign-in and sign-out.
Why: The owner questioned account access. Password verification already existed but browser logout left the bearer token valid. No mailbox verification service was added.

## D-076 | 2026-12-25 13:15 IST | Antigravity | Proposed
Decision: Expose optional `rating` on dish items in REST and MCP `search_restaurants` and `get_menu` responses, and display `· ★ {rating}` on Genie dish cards.
Why: Dataset includes `dish.rating`; owner requested displaying available item ratings alongside restaurant ratings.

## D-077 | 2026-12-25 13:15 IST | Antigravity | Proposed
Decision: Add minimal group orders via `group_carts` table, 4 REST routes (`/api/group`, `/api/group/:code`, `/api/group/:code/items`, `/api/group/:code/import`), and `/group/[code]` in Genie. Friend additions are checked against host diet/allergens and open-restaurant rules; checkout reuses the host's normal preview -> approval -> place flow.
Why: Owner requested the group-order bonus feature with minimal code change and no separate auth or WebSocket service.

## D-078 | 2026-12-25 13:29 IST | Owner | Replaces D-077 | Accepted
Decision: Remove the group orders feature for now; keep dish ratings (D-076).
Why: The shared page clashed with Genie's global layout styles and needed deeper open-hours handling; owner chose to drop it to keep scope clean before submission.
