# Twiggy & Genie

Food ordering across six Indian cities for India AI Open, Round 2. Genie takes orders by chat or menu. Twiggy handles the catalog, cart and simulated delivery. No payment or real delivery takes place.

[Open Genie](https://twiggy-genie-ochre-mu.vercel.app) · [Backend health](https://india-ai-open.onrender.com/health) · [Evaluation results](#evaluation-results)

## Try an order

1. Choose **Dosa** or type “Show me vegetarian dishes under ₹300”. Results depend on the delivery city and opening hours.
2. Add a dish and ask for “two of those”. Check the quantity and total in the cart.
3. Select **Review order**. If you're a guest, sign in or create an account to continue. Review the restored cart and delivery address before confirming.
4. Open **Track order** for status updates. If the connection drops during confirmation, check **My orders** before trying again.

The backend can take a moment to wake up. If the menu fails to load, wait for the health link to return JSON and retry.

## Test logins

- **Guest** — Open Genie and browse without credentials. The cart stays in the guest session until you sign in.
- **Checkout** — Choose **Account → Create an account**. Use a unique test email, a password of at least 15 characters and a sample address. No mailbox verification is required. Sign out and sign back in with those credentials to check saved orders. Each reviewer creates a separate account.
- **Automated tests** — [Request a test token](#connect-an-mcp-client) for a fresh user without a browser login.

## Feature status

M1–M6 are implemented. The [verification guide](docs/IMPLEMENTATION_PLAN.md) covers local checks and evaluation commands.

| Area | What to try |
|---|---|
| M1 · Accounts | Set your city, address, diet, allergens and budget. Sign in to return to saved chats and orders. |
| M2 · Ordering | Filter by price, rating or ETA. Edit quantities, swap dishes or cancel an early-stage order. |
| M3 · MCP | Connect a client to the eight tools at `/mcp` using a bearer token. |
| M4 · Genie | Refer to a previous suggestion by number, change the cart and review the order in chat. |
| M5 · Order checks | Test a dietary restriction or a closed restaurant. Orders over ₹2,000 or the applicable budget require extra approval. |
| M6 · Evaluation | Inspect the 40 sample requests and their individual outcomes below. |

Genie shows tool progress (G1), suggests previously delivered dishes (G2) and streams order status (G3). After two deliveries, a new chat can show a dish from your history as a typing hint. Voice input creates an editable draft. Selected searches and cart edits also support Hinglish.

## Run locally

The default in-memory setup needs no environment files. For configuration, copy [`.env.example`](.env.example) to `.env` and [`genie/.env.example`](genie/.env.example) to `genie/.env.local`.

Use Node.js 22.14 or later in the 22.x series. Extract the [dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) into `dataset/twiggy_genie_v1/`. The directory should contain `restaurants.json`, `dishes.json` and `intents.json` (120 restaurants, 3,000 dishes and 40 requests).

Start Twiggy from the repository root. With `DATABASE_URL` unset, restarting the server clears local accounts and orders.

~~~bash
npm ci
node --import tsx src/server/index.ts
~~~

In a second terminal, start Genie from the same directory.

~~~bash
npm --prefix genie ci
npm --prefix genie run dev
~~~

Open [Genie on port 3001](http://localhost:3001). Twiggy listens on port 3000. Menu browsing and checkout work without a model key. For Gemini requests, set `GEMINI_API_KEY` in `genie/.env.local` using [Genie's environment example](genie/.env.example). Set `TWIGGY_BASE_URL` there to use another backend.

For persistence, set `DATABASE_URL` in a private root `.env` using the [backend example](.env.example). Seed the selected PostgreSQL database once, then start Twiggy with the same environment.

~~~bash
node --env-file=.env --import tsx scripts/seed.ts
node --env-file=.env --import tsx src/server/index.ts
~~~

## Connect an MCP client

Request an isolated test account in Bash. Keep the returned token private.

```bash
BASE_URL=https://india-ai-open.onrender.com
curl -X POST "$BASE_URL/api/eval/token" \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# → {"token":"..."}
```

Select **Streamable HTTP** in MCP Inspector. Use `https://india-ai-open.onrender.com/mcp` and the header `Authorization: Bearer <token>`. List the tools, then call `view_cart` with `{}` to check the new account.

Each `POST /api/eval/token` creates a fresh user. The eight tools at `/mcp` are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`. After the user approves the preview, pass its single-use `confirmation_id` to `place_order` within five minutes.

## Evaluation results

The 24 December 2026 runs used local services and disposable PostgreSQL. The Gemini run used the live model API. Both runs predate the guest sign-in change.

| Metric | [Simulated model](genie/evals/offline.json) | [Gemini 3.5 Flash-Lite](genie/evals/live.json) |
|---|---:|---:|
| Task success | 36/40 (90%) | 35/40 (87.5%) |
| Observed constraint violations | 0 | 0 |
| Average MCP calls | 2.50 | 2.35 |
| Average chat latency | 190.00 ms | 3769.68 ms |
| Estimated cost per intent | $0, no provider traffic | $0, free tier estimate |

Cases 5, 6, 15 and 29 lacked eligible catalog items for the intended checks and counted as unsuccessful. Gemini also missed case 2. Its run used 28 requests and 22,498 tokens. Average latency includes 1,414 ms of request pacing per intent. The cost estimate assumes free-tier access.

[Run tests and evaluations](docs/IMPLEMENTATION_PLAN.md) · [Architecture](ARCHITECTURE.md) · [API and tool reference](docs/SPECIFICATION.md)

## AI usage log

Gemini helped with planning and powers chat. Claude assisted with checkout and safety checks, DeepSeek with REST routes and allergen handling, Codex with Genie, testing, evaluation, deployment and documentation, and Antigravity with scaffolding, ratings and documentation.

## Food photography

The [46 dish images](genie/public/food/dishes) are AI-generated serving examples. Sizes and combos share the base recipe's image. Ingredients and allergen checks come from the catalog.

The following representative photographs are from Unsplash and are covered by the [Unsplash License](https://unsplash.com/license).

- [dosa.jpg](https://unsplash.com/photos/a-delicious-dosa-is-served-with-sides-3qHDm3IQCUs)
- [paneer.jpg](https://unsplash.com/photos/paneer-tikka-with-onion-rings-WwmZjy-nVPs)
- [biryani.jpg](https://unsplash.com/photos/vegetable-paneer-biryani-lunch-bowl-EE6nlhmmhJo)
