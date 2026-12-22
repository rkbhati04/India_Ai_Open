# Twiggy & Genie: AI-Native Food Delivery

Twiggy is a 6-city food delivery backend with a remote MCP server and **Genie**, its web ordering agent. Both Genie and external MCP clients use the same tools and the same server-side rules.

> **Status:** Commerce REST and MCP are implemented and tested locally. Genie supports saved conversations, filtered recommendations, validated cart edits and checkout locally. Streaming, the visual interface and evaluations are pending. Built for India AI Open, Round 2, AI Engineer (Build).

## Components

1. **Commerce backend:** users, restaurants, dishes, carts, orders and an order-status simulator.
2. **MCP server (`/mcp`):** Streamable HTTP, per-user bearer token, 8 typed tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
3. **Genie host:** Next.js server routes for health, authenticated cart reads and multi-turn chat via MCP. Streaming chat and the live cart panel are planned.

## Docs

- [ARCHITECTURE.md](ARCHITECTURE.md): components, trust model, confirmation flow, guardrails.
- [docs/SPECIFICATION.md](docs/SPECIFICATION.md): data model, API and tool contracts, evals.
- [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md): phases and checklists.

## Local setup

Use Node.js 22 and extract the [dataset](#dataset) into `dataset/twiggy_genie_v1/` so that `restaurants.json` and `dishes.json` are directly inside that folder.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd test
npx.cmd tsx src/server/index.ts
```

With `DATABASE_URL` unset the server runs in memory. In another PowerShell terminal, run the smoke checks against that local server. The checks create evaluation accounts and simulated orders.

```powershell
$env:BASE_URL = "http://127.0.0.1:3000"
npm.cmd run smoke
```

For persistent storage, set `DATABASE_URL` in a private `.env` using `.env.example` as a guide. The seed command creates tables and upserts the catalog in the selected database. Run it once before starting the database-backed server.

```powershell
npx.cmd tsx --env-file=.env scripts/seed.ts
npx.cmd tsx --env-file=.env src/server/index.ts
```

See the [shared rules](docs/SPECIFICATION.md#4-shared-rules) for ETA and IST opening hours. `ORDER_STEP_MS` defaults to 60000. The examples below use Bash syntax with `BASE_URL` set to the server origin.

## Genie host (Phase 4.5)

Install the root dependencies and dataset as above. From the repository root, run these commands in PowerShell.

```powershell
Push-Location genie
npm.cmd ci
npm.cmd run build
npm.cmd test
Pop-Location
```

The integration tests use the production build and start both services on temporary loopback ports. They use the root project's `tsx` and in-memory Twiggy. Rebuild before testing changes.

For development, run Twiggy on port 3000. In a second terminal run `npm.cmd --prefix genie run dev`. Check `http://localhost:3001/api/health` for Genie liveness. The root page is pending UI approval.

`GET http://localhost:3001/api/cart` accepts a Twiggy bearer token and calls `view_cart` on the configured server. Use a token issued by that same backend. To change the server, set `TWIGGY_BASE_URL` in `genie/.env.local` using `genie/.env.example`. Keep backend database credentials out of Genie.

### Optional live Gemini check

After installing both packages, set `GEMINI_API_KEY` in the ignored `genie/.env.local` file. Keep `GEMINI_MODEL=gemini-3.5-flash-lite`. Use the server-side names from `genie/.env.example` and never expose the key through a public environment variable.

Run `npm.cmd --prefix genie run check:gemini` from the repository root to send one synthetic cart question to Google. This consumes API quota on the configured project. The check passes if Gemini selects `view_cart` with empty arguments from two available tools. It prints token usage and does not execute any tool or send user data. Check project limits in [Google AI Studio](https://aistudio.google.com/rate-limit).

The normal test command uses a simulated Google response. It requires no Gemini credentials or quota.

### Multi-turn chat

Send a Twiggy bearer token to Genie on port 3001. Start with `POST /api/chat` and `{"message":"Show me Jeera Rice from Tadka Cafe 73 under 300 rupees"}`. Each message must contain 1 to 1500 characters. For a follow-up, send the latest returned `conversation_id` and `version` with the new message. Omitting both starts a new conversation.

```powershell
$headers = @{ Authorization = "Bearer $env:TWIGGY_MCP_TOKEN" }
$url = "http://localhost:3001/api/chat"
$body = @{ message = "Show me Jeera Rice from Tadka Cafe 73 under 300 rupees" }
$turn = Invoke-RestMethod -Method Post -Uri $url -Headers $headers -ContentType "application/json" -Body ($body | ConvertTo-Json)
$turn.reply
# After reviewing the first recommendation, add it to the test cart.
$body = @{ conversation_id = $turn.conversation_id; version = $turn.version; message = "Add the first one" }
$turn = Invoke-RestMethod -Method Post -Uri $url -Headers $headers -ContentType "application/json" -Body ($body | ConvertTo-Json)
$turn.reply
```

Responses include the numbered recommendations, reply, token usage, and tool trace. `cart_checked` records the initial live cart check. The trace shows model-requested reads or the host's edit flow. Genie handles supported English commands such as "make it two", "remove it" and "swap it for something less spicy". A restaurant change requires confirmation.

### Checkout

Continue the same chat with the latest returned conversation ID and version for every message. Use a test account. A successful confirmation creates a simulated order and clears its cart.

1. Send `checkout`. Review the items, total, address, ETA, warnings and expiry in `checkout.preview`.
2. Send `yes` in a separate message to approve. If the stage is `extra`, read the warnings before sending another yes. Orders above INR 2,000 or the default budget require this additional approval. A hard chat spending limit still blocks checkout.
3. Send `cancel` before placement to keep the cart. After an edit, request a fresh preview.
4. After placement, use `order status` in the same chat for the receipt. If the response was lost, reload the conversation version and check status before another checkout. Never automatically repeat placement.

Checkout uses the authenticated Twiggy backend and no Gemini quota. Deploy the Phase 4.5 backend before connecting Genie. Existing databases with the conversation schema need no additional migration.

Twiggy's `GET /api/conversations` lists saved chats and `GET /api/conversations/:id` loads a transcript. All chats share the user's live cart. After a conflict or interrupted edit, refresh history and cart before acting again. The cart change and history append commit separately.

Gemini receives the current message, up to six recent complete turns, structured preferences and recommendations, and selected tool results. This temporary window limits prompt size. Full history stays on Twiggy. The bearer token stays out of the model prompt. Use synthetic profiles for tests.

Apply the conversation section of `db/schema.sql` to a fresh database after creating the base tables. Deploy the updated Twiggy backend before connecting Genie to Render. In-memory mode loses chats on restart.

The default tests simulate Google responses and exercise real local MCP calls. The optional `npm.cmd --prefix genie run check:agent` requires a production Genie build, uses Gemini quota and sends synthetic conversation and cart data to Google. It checks search, an empty cart, addition, a rejected over-budget quantity change, a cart read and removal against in-memory Twiggy.

## Get a test token

```bash
curl -X POST "$BASE_URL/api/eval/token" \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# → {"token":"..."}
```

- `diet`: `veg` | `jain` | `eggetarian` | `nonveg`
- `allergens`: `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`. Common variants such as `peanuts` or `nuts` are mapped to these; unknown values return `400`.
- `city`: `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune`

## Connect an MCP client

**MCP Inspector:** transport "Streamable HTTP", URL `$BASE_URL/mcp`, header `Authorization: Bearer <token>`.

**Cursor:**

```json
{ "mcpServers": { "twiggy": {
  "url": "https://YOUR_HOST/mcp",
  "headers": { "Authorization": "Bearer <token>" }
} } }
```

**Claude Desktop** (local bridge, needs Node.js):

```json
{ "mcpServers": { "twiggy": {
  "command": "npx",
  "args": ["-y", "mcp-remote", "https://YOUR_HOST/mcp", "--header", "Authorization:${AUTH_HEADER}"],
  "env": { "AUTH_HEADER": "Bearer <token>" }
} } }
```

Clients that only support OAuth are not supported.

## Dataset

[Source zip](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip): 120 restaurants (20 per city), 3,000 dishes (25 per restaurant), 40 sample intents. Dataset IDs (`R001`, `D0001`) are kept unchanged because the graders use them.

## Eval results

| Metric | Result |
|---|---|
| Task success (40 intents) | not yet measured |
| Constraint violations | not yet measured |
| Average tool calls | not yet measured |
| Average latency | not yet measured |
| Average cost per intent | not yet measured |