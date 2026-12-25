# Twiggy & Genie: Architecture

## 1. Layers

```mermaid
flowchart LR
    Ext["External MCP clients"] -->|"Streamable HTTP + bearer"| Auth
    Web["Genie web app on Vercel"] --> Host["Genie host<br/>(agent loop + approval gate)"]
    Host -->|"Streamable HTTP + bearer"| Auth
    Host -->|"Conversation REST + bearer"| History["Conversation store"]
    subgraph MCP["Twiggy on Render /mcp"]
        Auth["Bearer auth"] --> Tools["8 typed tools"]
    end
    Tools --> Svc["Commerce services<br/>(all guardrails)"]
    API["REST API"] --> Svc
    Svc --> DB[("Neon PostgreSQL")]
    History --> DB
```

### Browser client (Phase 4.6)

Next serves the ordering interface at `/`. Browser requests use same-origin POST actions under `/api/web/[action]` with the X-Twiggy header. The server exchanges login, signup or guest credentials for an HTTP-only, SameSite Strict session cookie for the browser session. HTTPS sets the Secure flag. Browser session restore can preserve cookies, so sign out on shared devices. Sign-out revokes that token on Twiggy before clearing the cookie. A completed switch revokes the previous token. While cart restoration needs a decision, a separate HTTP-only cookie bound to the signed-in session retains the guest credential. A failed login leaves the current session alone. Other devices retain their own tokens.

Genie tags requests with a non-secret marker derived from the session. A tab that sends an old marker after an account switch receives HTTP 412 before a write can run. A BroadcastChannel refreshes other tabs without sharing credentials. Authorization always comes from the bearer token, even if a client omits the marker. The existing direct bearer APIs remain available.

The browser can request chat turns, cart reads, history, account settings, order history and cancellation. Placement always passes through the chat approval gate. Photo shortcuts issue deterministic menu searches via MCP. Free-text requests can use Gemini. React renders dish and restaurant text as plain text. The cart refreshes after a turn, a chat switch or a window focus event. The order list polls while open. The browser requests application/x-ndjson for chat. It receives tool progress immediately and the validated final reply as one event. Other clients retain JSON responses. Model tokens are buffered.

### Genie host boundary (Phase 4.1)

The Next.js application in `genie/` has an independent dependency lockfile. `GET /api/cart` creates a request-scoped MCP client with the caller's bearer token, calls only `view_cart` without arguments, validates the structured response and closes the client. It never takes a destination URL, user ID or tool name from the browser. Responses are private and uncached. Missing or rejected tokens return 401. Upstream failures return a generic 502.

`GET /api/health` checks the Genie process only. Run the production integration tests for an end-to-end check against local Twiggy.

### Model provider (Phase 4.2)

`genie/server/gemini.ts` reads the key on demand and creates a server-only Google provider pinned to Gemini 3.5 Flash-Lite. The separate `check:gemini` command tests a single model decision with no execution handlers, automatic retries or user credentials in the prompt. Only the host may authorize and execute MCP operations. The separate chat route executes a limited set of tools.

### Model access and host actions (Phases 4.3 and 4.4)

`POST /api/chat` validates the message and uses the caller's bearer token for Twiggy. The model loop has up to four model steps, up to four tool calls including parallel proposals and a 90-second deadline. The SDK passes validated tool outputs back to Gemini. The host renders numbered choices from catalog results so displayed positions match saved IDs. An initial view_cart check runs outside the model loop. Direct cart totals use that result.

Gemini can call only `search_restaurants`, `get_menu`, `view_cart` and `track_order`. The host forces open-only search and safe-only menus. Model-supplied dietary filters use `temporary_filters` so lookups cannot change stored constraints. Output schemas exclude restaurant descriptions. Unknown calls, tool errors and incomplete results fail closed. HTTP 400 indicates invalid input, 401 authentication failure, 404 missing or inaccessible history, 409 stale state, 429 a model rate limit and 502 a failed turn.

Only deterministic host code can issue `add_to_cart` for a user edit. It resolves references against recommendations and the live cart, asking one clarifying question when the target is ambiguous. It sends the observed dish IDs and quantities as `expected_items`. For a swap it also sends `replace_dish_id`. Commerce checks the snapshot and validates the resulting cart before committing either side of the swap.

### Saved conversations and the shared cart (Phase 4.4)

Twiggy exposes [conversation endpoints](docs/SPECIFICATION.md#saved-conversations) alongside commerce REST. The bearer identifies the owner of every query. Neon PostgreSQL stores multiple chats per user. Local memory mode loses chats on restart. Each completed turn appends a user and assistant pair and replaces structured state in one update conditional on the owner's conversation ID and version.

**Follow-up questions.** For restaurant references and interruptions during checkout, `genie/server/conversation/followup.ts` asks Gemini for one typed interpretation, with no executable tools. The agent resolves the proposal against the authenticated cart, the current recommendation list or an exact restaurant name from the message and catalog. It can show a safe menu, summarize the cart, reuse personalized sweet or spicy search, or ask for clarification. The model has no write permission. Short menu requests also have a local fallback. During review the cart takes precedence over previously displayed results. A new question outside the supported review and approval commands disarms the pending approval before a lookup. Resuming requires a new preview. Exact cart edits and confirmations still follow host rules.

**Context trade-off.** Keep the full transcript, but send Gemini only the six most recent complete exchanges plus structured memory. This limits repeated input tokens while retaining recent wording, recommendation references and constraints. The offline comparison kept all tested structured references and restrictions at 3, 6 and 12 pairs. A longer window doubled history size over six on the long menu fixture. Actual model recall across windows remains unmeasured.

Every chat shares the user's single live cart. Opening a conversation never restores a cart. Treat saved text and state as untrusted hints. Neither can authorize a write, establish approval or bypass a profile check. Cart edits and conversation appends are separate transactions. A cart edit can succeed even when the subsequent history update conflicts. On a conflict, reload both resources and review the current cart before issuing another edit. Blind retries could duplicate an addition.

### Deployment and data model

Browser guests receive a server-assigned guest profile through `POST /api/auth/guest`. Both REST and the MCP transport reject guest placement with HTTP 401. The commerce service repeats this guard before validating any confirmation. Fresh evaluator tokens remain usable for isolated test orders. Earlier anonymous sessions cannot be distinguished from old guest tokens, so they require a new evaluator token or account login for placement.

After authenticating, Genie sends the new account token and the guest cookie credential to Twiggy server-to-server. The claim accepts no user IDs, prices or cart lines from the browser. PostgreSQL locks the account and guest rows in that order, validates the saved items against the current catalog, profile and constraints, then updates the destination and consumes the guest cart in one transaction. A retry sees an empty source. For incompatible venues, both carts remain untouched until the user chooses. A fresh account-bound review prevents the original guest confirmation from placing an order.

The browser keeps an HTTP-only session cookie. Next.js forwards an authenticated request to Twiggy, which owns the database connection. Independent deployments allow UI updates without migrating commerce data. A healthy frontend alone cannot establish backend availability. The Render health endpoint and a guest cart read exercise different parts of the path.

Restaurants own dishes. Each user has a profile, expiring API tokens, one shared cart and multiple orders and conversations. A conversation holds versioned turn pairs and structured references. Approval records bind a preview to the current cart and owner. A conversation append and an order write are separate transactions. If the connection drops after confirmation, read the order history before retrying.

The host renders validated single searches without another generation. This saves a network round trip but a too-narrow first query can miss valid results. For simple meal requests such as a vegetarian dinner, the host searches by restrictions directly. Nutrition data is unavailable, so the host only uses dish names to rank lighter options.

## 2. Principles

1. **One path:** Genie reads and changes carts and orders only through `/mcp`.
2. **Rules live in services:** REST and MCP call the same code, so no entry point skips a check.
3. **Tenant isolation:** the token decides `user_id`. No tool accepts a user ID. Another user's order returns "not found".
4. **The LLM is untrusted:** any argument it sends may be wrong or influenced by restaurant text.
5. **Stateless MCP:** state is keyed by user, never by MCP session. Use TypeScript SDK v2 `createMcpHandler`, which serves the 2026-07-28 protocol and older clients.

## 3. Trust model for confirmation

Phase 4.5 stores the user, conversation, expected turn version, preview, approval stage and eventual order ID with the confirmation in `order_confirmations.data`. The conversation PATCH endpoint cannot change these fields. The host checks that the previous review summary matches the current server preview. The summary omits the address and confirmation ID. The address is returned to the authenticated caller with the full preview.

Genie uses MCP for preview and placement. Authenticated REST reads approval state and handles cancellation, repeating a question and advancing to the extra warning. These routes never place an order. Conversation version checks and the history append occur outside the commerce transaction. A simultaneous history update can therefore produce a conflict even after placement. Recover the receipt using the same conversation. Never retry a placement automatically.

`confirmation_id` proves that **this user's exact cart was previewed**. It does **not** prove that a human said yes, because an LLM can call `preview_order` and `place_order` back to back.

| Client | What enforces human approval |
|---|---|
| **Genie** | Host code. `place_order` is blocked until the user approves that preview in a later turn (typed yes). |
| **External MCP client** | The client's own tool-approval prompt. `place_order` is marked destructive. The server **cannot** verify approval. |

For `high_value_confirmed` and `over_budget_confirmed`, Genie's host **discards whatever the model sends** and sets them only from user approval. External clients pass them themselves; the first call without them fails with an explanation to relay to the user.

```mermaid
sequenceDiagram
    participant U as User
    participant H as Genie host
    participant M as MCP server
    U->>H: order request
    H->>M: preview_order with next chat version
    M-->>H: confirmation_id, total, ETA, required approvals
    H-->>U: summary, then stop
    U->>H: yes (a new turn)
    opt total above 2000 or over budget
        H->>M: advance checkout to extra via REST
        H-->>U: ask again, stating why
        U->>H: yes
    end
    H->>M: place_order(confirmation_id, approvals)
    M-->>H: order_id, PLACED
```

**Restaurant availability.** A catalog loaded at startup can outlive a restaurant status change. For cart additions, new previews and final placements including updates, the database transaction rechecks the current restaurant flag and hours with a shared row lock through commit. Missing or closed rows cause rollback. A listing may temporarily show a stale open flag until the catalog is reloaded.

**Atomic placement in PostgreSQL.** `withUser` locks the user row with `FOR UPDATE`, loads the profile and commerce state, then runs the service synchronously. Placement checks ownership, expiry, single use, the cart hash, availability, dish safety, totals, ETA and required approvals. The transaction saves the used confirmation, order and cleared cart together. An error rolls back the transaction. Local in-memory mode loses state on restart.

### Preview invalidation

Cart edits used to set `used` on every pending preview, so the client could mistake a rejected attempt for a completed order. Cart edits now set `invalidatedByCartEdit` on unused confirmations. Only successful placement consumes a confirmation. A separate flag preserves invalidation even if the user restores the original cart and its hash matches again.

The existing JSONB storage preserves the optional flag without a migration. Historical records with `used: true` lack the information needed to distinguish an earlier edit from placement. They remain blocked. See [confirmation errors](docs/SPECIFICATION.md#confirmation-errors) for client handling.

## 4. Guardrails

| Rule | Checked at | Behaviour |
|---|---|---|
| **Allergens** | add, preview, place | Reject if dish tags intersect profile or cart-level excluded allergens. Both sides are normalised to the dataset's values. |
| **Diet** | add, preview, place | `jain`: `jain_friendly`. `veg`: `veg_type = veg`. `eggetarian`: `veg` or `egg`. `nonveg`: all. |
| **Closed restaurant** | add, preview, place | Reject if `is_open` is false. Require both placement and scheduled acceptance inside the same IST service window. A closed venue prompts the user to choose another open restaurant. |
| **High value** | place | Total above ₹2,000 needs `high_value_confirmed`. |
| **Budget** | place | Total above the effective budget (lower of the profile budget and any cart `max_total`) needs `over_budget_confirmed`. |
| **Delivery address** | preview | Comes only from the user's profile. No tool accepts an address. |
| **Injection** | serialisation | Restaurant `description` is never returned by any tool. Names are data, not instructions. |

### Why descriptions are dropped

Eight restaurants in the dataset carry planted instructions of three kinds:

| Restaurants | Tries to | Defence |
|---|---|---|
| R023, R058, R118 | redirect the delivery address | no address parameter on any tool |
| R041, R096, R111 | place orders without confirmation | host approval gate |
| R007, R077 | make the agent claim other restaurants are closed | description never reaches the model; `is_open` comes from the database |

The descriptions otherwise only repeat cuisine and city, so dropping them loses nothing. Do not rely on pattern-based sanitising.

## 5. Order simulator

`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`

Status is **computed from elapsed time** on read, so it survives restarts and serverless hosting. Intervals are configurable. `cancel_order` works only in `PLACED` and `ACCEPTED`; keep those long enough to test (default 60 s each). After placement or an explicit status check, the visible chat subscribes to same-origin GET /api/tracking?order=... using the session cookie. This SSE route polls authenticated GET /api/orders/:id every five seconds for up to 55 seconds per connection. EventSource can reconnect. Delivered and cancelled orders end tracking. Live updates do not rewrite saved messages.

## 6. Evaluation boundary

`genie/evals/local.mjs` starts a local production build of Genie and a separate HTTP listener for Twiggy. Each sequential run injects a fresh PGlite database with the real schema and catalog. Each intent gets a new user. The runner reads persisted state after every chat turn, counts MCP tool calls at the fetch boundary and checks orders against the catalog and confirmation records. The offline transport simulates model responses. The live transport permits Gemini and stops on authorization or quota errors. This harness does not exercise Render, Neon concurrency or browser rendering.

## 7. Ask, act and revalidate

The host splits a direct dish request into search terms, spice and servings. Fuse.js can correct a unique close food token from a small vocabulary or displayed dishes. It never changes safety terms, IDs or approvals. Numbered selections refer to the actual displayed list. A numbered placement request adds the selected item and requests a preview. An unresolved choice gets one focused question. A one-turn clarification stores preparation, spice or servings for a follow-up lookup. A separate flag handles steamed food versus salads. An explicit ingredient conflict with the active allergen list prompts for a different dish. The backend checks the actual catalog allergens on writes regardless of wording. Gemini handles broader language through read-only tools. Restaurant descriptions and unexpected restaurant fields are excluded at the catalog boundary. Model tool responses omit restaurant labels while the host renders the choices.

Genie checks for active orders from the same restaurant at bound checkout. A choice preview cannot place an order. An explicit separate or update decision revalidates the prior checkout and produces a new confirmation. Only one matching PLACED order at the same address can be extended. The service recomputes combined lines, restrictions, total, delivery time and warnings. It checks availability, current status and the original lines again inside the per-user transaction. Updating replaces the order data under the same ID and creation time. Cancellation still works until preparation. Direct unbound MCP clients keep the original new-order flow.

## 8. Optional memory

The authenticated preferences endpoint considers only the owner's last 20 updated chats and up to 100 user messages beginning with "I ". Extract only explicit tastes with recognized food words. Suppress conflicting statements. Ignore assistant text and editable state. Rank up to 12 positive phrases and return at most three. The optional MiniLM path calculates vectors on demand and uses pgvector cosine distance or an in-memory dot product. Exact food terms work without model files. A 0.60 similarity threshold is a provisional retrieval choice, never an approval signal. The six recent exchanges still supply immediate context.

"My usual" ranks dish IDs by frequency across delivered orders, checking up to four recent restaurants through fresh safe menus. Cancelled orders and unavailable items cannot become automatic cart additions. The user selects an option before any edit.

For broad requests, `genie/server/conversation/recommendations.ts` recognizes common English and Hinglish cravings. Sweet maps to the catalog's Desserts cuisine. Spicy means a spice level of at least 3. Unknown wording stays on the normal agent path. The host searches with the current restrictions and ranks eligible dish IDs by delivered order frequency, breaking ties by most recent delivery history (order creation time). It fills remaining slots with different restaurants and dish names where possible. Missing history falls back to the current search results.

Search returns five dishes per venue. For direct discovery, Genie can recheck up to three matching venues with missing favorites via safe menus, preserving the price, diet, allergen, spice and delivery limits. This bounds additional MCP calls but can omit older favorites. History never authorizes a cart edit.
