# API and tool reference

Twiggy exposes REST under `/api` and Streamable HTTP at `/mcp`. Send `Authorization: Bearer <token>` except when signing up, logging in or requesting a guest or evaluation token. [Get a test token](../README.md#connect-an-mcp-client).

## Accounts and orders

| Method and path | Behaviour |
|---|---|
| `POST /api/auth/signup`, `POST /api/auth/login` | Start an account session. Signup requires a 15–256 character password. Email identifies the account without mailbox verification. |
| `POST /api/auth/logout` | Revoke the current token and return 204. |
| `POST /api/auth/guest`, `POST /api/eval/token` | Accept `{diet, allergens, city, budget}` and return `{token}`. Guest placement returns 401. Evaluation accounts can place simulated orders. |
| `GET /api/profile`, `PATCH /api/profile` | Read or update delivery and food preferences. |
| `GET /api/restaurants`, `GET /api/restaurants/:id/menu` | Search or read a menu. |
| `GET /api/cart`, `POST /api/cart/items` | Read or edit the current cart. |
| `POST /api/cart/claim` | Supply the account bearer and guest token in `X-Guest-Token`. Quantities merge for the same restaurant. A different restaurant requires `{"replace":true}`. For `CITY_MISMATCH`, the user can provide `delivery: {city, address}` matching the guest restaurant. The profile changes only if the transfer succeeds. |
| `POST /api/orders/preview`, `POST /api/orders` | Preview the cart, then submit its confirmation ID and required approvals. |
| `GET /api/orders`, `GET /api/orders/:id` | List the user's orders newest first or track one order. |
| `POST /api/orders/:id/cancel` | Cancel a placed or accepted order. |
| `GET /api/chat-hint` | Return `{"hint":null}` or a hint with dish and restaurant names for a signed-in user with at least two delivered orders. |

- `diet`: `veg` | `jain` | `eggetarian` | `nonveg`
- `allergens`: `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`. Common variants such as `peanuts` or `nuts` are mapped to these; unknown values return `400`.
- `city`: `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune`

## MCP tools

All tools use strict schemas. Service errors contain `code` and `message`. The MCP SDK handles schema validation errors. Search, menu and cart views can persist constraints, so only tracking is marked read-only.

`constraints` = `{exclude_allergens?, diet?, max_total?, max_eta_mins?}`, accepted by the first four tools below.

| Tool | Inputs | Outputs |
|---|---|---|
| `search_restaurants` | `query?`, `cuisine?`, `diet?`, `max_price?`, `min_rating?`, `max_eta_mins?`, `min_spice?`, `open_only?` (default true), `limit?` (default 5), `constraints?` | restaurants, matching safe dishes, ETA, rating |
| `get_menu` | `restaurant_id`, `query?`, `max_price?`, `min_spice?`, `safe_only?`, `constraints?` | restaurant info and items with `spice_level`, `eta_mins`, `is_safe_for_user` and optional reason |
| `add_to_cart` | `dish_id`, `quantity?`, `mode` (`add` default, or `set`), `replace_cart?`, `replace_dish_id?`, `expected_items?`, `constraints?` | updated cart |
| `view_cart` | `constraints?` | items, total, ETA, active constraints |
| `preview_order` | `checkout?` | `confirmation_id`, `expires_at`, items, total, ETA, address, `requires[]`, `warnings[]` |
| `place_order` | `confirmation_id`, `high_value_confirmed?`, `over_budget_confirmed?`, `checkout?` | `order_id`, status, total, ETA |
| `track_order` | `order_id` | status, ETA, timeline, items |
| `cancel_order` | `order_id`, `reason?` | `CANCELLED`, or error if too late |

## Search and pricing

Dish names support substring matching. To search for a restaurant, use its full name including the number. A venue called Biryani Express can have no biryani on its menu.

Search and menu accept spice levels 0–5. Use `min_spice` and `max_spice_level`. Set `temporary_filters: true` to limit new filters to one lookup. Saved restrictions still apply.

The total is the sum of unit price times quantity in rupees. Delivery time adds the longest preparation time to travel time, rounded up at three minutes per kilometre by default. Restaurant search shows the shortest ETA among displayed dishes. Use the individual dish ETA for a single item and the cart ETA for a full order.

A restaurant must be marked open and have enough time to accept the order before closing in IST. At the default 60-second step, a restaurant closing at 02:00 stops taking orders at 01:59.

### Cart edits

- Ordinary additions default to one portion. Setting a final quantity of zero removes the line. Adding from a second restaurant fails unless `replace_cart` is true.
- Optional `expected_items` lists **all** current `{dish_id, quantity}` pairs once each, in any order. Send `[]` for an empty cart. A mismatch returns `CART_CHANGED`. This check covers line items only. The backend still applies live profile and cart constraints.
- For an atomic swap, pass the old line as `replace_dish_id` and the new dish as `dish_id`. The source must exist, the dishes must differ and belong to the same restaurant, and `replace_cart` must be false or omitted. Otherwise the service returns `INVALID_REPLACEMENT`. The source quantity transfers by default. An explicit quantity must be positive. If the destination already exists, `add` increases its quantity and `set` sets the final quantity. A failed swap leaves the original cart intact.

## Chat and checkout

Send a bearer token to the Next.js host with `POST /api/chat`. Start with `{message}` or continue with `{message, conversation_id, version}`. A successful response contains `{reply, trace, tokens, recommendations, conversation_id, version}`. Use the returned version for the next turn.

### Saved conversations

Twiggy scopes each route to the bearer token's owner. A summary contains `{id, title, version, updatedAt}`. A full conversation also includes `messages` (ordered pairs of `{user, assistant}`) and `state` (a JSON object).

| Twiggy endpoint | Request and response |
|---|---|
| `POST /api/conversations` | Optional `{title}` of 1–120 characters. Returns 201 with an empty conversation at version 0. The default title is `New chat`. |
| `GET /api/conversations` | Returns `{conversations: [...]}` containing summaries ordered by most recent update. |
| `GET /api/conversations/:id` | Returns the full conversation. Reading it has no effect on the cart. |
| `PATCH /api/conversations/:id` | Accepts `{version, turn: {user, assistant}, state}`. Appends one pair, replaces state and increments the version atomically. Returns the updated conversation. |

Turn text must be nonempty after trimming. User messages allow up to 1,500 characters and assistant replies up to 12,000. Invalid payloads return 400. Missing or invalid tokens return 401. Malformed, missing and other users' conversation IDs return 404. A stale version returns 409 without appending a turn.

Genie binds a preview to the conversation ID and next version. Placement uses the current version and requires a separate confirmation. The host retrieves the confirmation ID from Twiggy. External MCP clients can preview and place without a conversation binding.

Orders above ₹2,000 require `high_value_confirmed`. Exceeding the lower of the profile budget and cart budget requires `over_budget_confirmed`. Both flags may apply. Approval cannot override diet, allergens or closure.

### Confirmation errors

`POST /api/orders` returns the code in `code` and the explanation in `error`. MCP `place_order` returns `isError: true` with a JSON text payload containing `code` and `message`.

| Code | REST status | Meaning and recovery |
|---|---|---|
| `CART_CHANGED` | 409 | The cart was edited or the preview no longer matches. Preview again and obtain fresh approval. |
| `CONFIRMATION_USED` | 400 | This ID already placed an order. Check the original result before starting another order. |
| `CONFIRMATION_EXPIRED` | 400 | An unused preview reached its five-minute expiry. Preview again. |
| `INVALID_CONFIRMATION` | 403 | The ID is unknown or belongs to another user. |
