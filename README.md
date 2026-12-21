# Twiggy & Genie: AI-Native Food Delivery

Twiggy is a 6-city food delivery backend with a remote MCP server and **Genie**, its own streaming web agent. Both Genie and external MCP clients use the same tools and the same server-side rules.

> **Status:** design complete, not yet implemented. Built for India AI Open, Round 2, AI Engineer (Build).

## Components

1. **Commerce backend:** users, restaurants, dishes, carts, orders and an order-status simulator.
2. **MCP server (`/mcp`):** Streamable HTTP, per-user bearer token, 8 typed tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
3. **Genie web app:** streaming chat, visible tool calls, live cart panel.

## Docs

- [ARCHITECTURE.md](ARCHITECTURE.md): components, trust model, confirmation flow, guardrails.
- [docs/SPECIFICATION.md](docs/SPECIFICATION.md): data model, API and tool contracts, evals.
- [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md): phases and checklists.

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