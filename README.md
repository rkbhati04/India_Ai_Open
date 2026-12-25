# Twiggy & Genie: AI-Native Food Delivery

Twiggy is a 6-city food delivery backend with a remote MCP server and **Genie**, its web ordering agent. Both Genie and external MCP clients use the same tools and the same server-side rules.

**India AI Open, Round 2 · AI Engineer (Build)**

[Open Genie](https://twiggy-genie-ochre-mu.vercel.app) · [Twiggy health](https://india-ai-open.onrender.com/health) · [Evaluation results](#eval-results)

## Reviewer quick start

1. Open Genie in a private browser window. Choose **Dosa** and add a dish as a guest. Refresh and check that the cart still contains the same item and quantity.
2. Open the bag on mobile. Choose **Review order**, then **Yes, place order**. Guests see **Log In** and **Sign Up**. The cart stays saved, including after a wrong password.
3. Authenticate, then check the fresh review for your account address, quantities, total, ETA and warnings. Confirm again to place a simulated order. Choose **Track order** to view it.

The 24 December production walkthrough predates this sign-in requirement. Guest sessions now wait on backend health before requesting a token. A failed guest connection leaves the draft editable. If the service is waking up, wait for the health endpoint to return JSON and retry browsing. After an interrupted placement check **My orders** before confirming again.

**Deployment scope.** Menu browsing, direct dish and dietary meal requests, order review and tracking work without a model key. The Gemini production secret is configured. Model inference remains unverified on Vercel. Tool progress streams during processing. The final answer appears after validation. The [live Gemini evaluation](genie/evals/live.json) used local commerce services.

**Hosting.** For Twiggy, install from the root lockfile, set `DATABASE_URL` privately, seed PostgreSQL once and run `node --import tsx src/server/index.ts`. For Genie deploy the `genie/` Next.js app with its own lockfile. Set `TWIGGY_BASE_URL=https://india-ai-open.onrender.com` and configure `GEMINI_API_KEY` only as a server-side secret. Check [Genie liveness](https://twiggy-genie-ochre-mu.vercel.app/api/health) separately from Twiggy health. The owner connected Vercel to GitHub. Deploy Twiggy with `/api/auth/guest` and `/api/cart/claim` before deploying Genie from `genie/`. No database migration is needed for these changes.

### Account, search and checkout checks

- Desktop keeps **Orders** in the header and the account in the sidebar. On mobile open the chats drawer for both. Guests have separate carts and chats. To keep your own history, choose **Create an account** and set a delivery address, diet, allergens and budget. Sign out on shared devices. Email identifies the account without proving mailbox ownership.
- In Delhi try “suggest good biryani”, then “show menu for Biryani Express 93”. The first request has no matching dishes in the supplied city catalog. Only the second asks for the venue menu. Try Mumbai during opening hours to see biryani dishes.
- At 12:21 IST an 18:00–02:00 venue cannot take a Dabeli order, even with a budget override. Choose another open venue in **Browse menu**. The server rechecks availability before committing.
- Tests use a fixed 19:00 IST availability clock for general fixtures, plus specific boundary cases. The running server uses real time. Fixture evaluation scores do not predict catalog availability at every hour.

Account handling follows [OWASP session management guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) and [authentication guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html). See [MDN on BroadcastChannel](https://developer.mozilla.org/en-US/docs/Web/API/Broadcast_Channel_API) for the tab notification mechanism.

## Components

1. **Commerce backend:** users, restaurants, dishes, carts, orders and an order-status simulator.
2. **MCP server (`/mcp`):** Streamable HTTP, per-user bearer token, 8 typed tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
3. **Genie host:** Next.js server routes for health, authenticated cart reads and multi-turn chat via MCP. Includes profile settings, menu search, tool traces, a cart and order history.

## Feature status

| Area | Status | Notes |
|---|---|---|
| **M1** Auth & profile | Done | Signup, login, logout token revocation, profile (address, diet, allergens, budget), `/api/eval/token`, hashed expiring tokens, per-user isolation |
| **M2** Commerce API | Done | REST parity with MCP, filters, per-dish ETA, restaurant & dish ratings, IST opening hours + live DB availability lock, elapsed-time order simulator |
| **M3** MCP server (`/mcp`) | Done | Streamable HTTP, 8 typed tools, bearer auth, confirmation flow; verified with MCP Inspector CLI and Cursor Agent (Claude Desktop not tested) |
| **M4** Genie web agent | Done | Multi-turn cart edits, single clarifying questions, mandatory preview + host-gated confirmation before `place_order`, dish ratings shown on cards |
| **M5** Guardrails in code | Done | Allergen normalization & blocking, strict diet rules, closed-restaurant checks, `> ₹2,000` & over-budget approvals, restaurant `description` dropped |
| **M6** Evals | Done | 40-intent runner: **35/40** live Gemini (0 violations, 0 502s), **36/40** offline (0 violations) |
| **G1** Streaming + tool trace | Done | NDJSON tool progress + readable trace (final reply buffered until validation) |
| **G2** Preference memory | Done (API/agent) | Delivered-order favorites & `"my usual"` work in the agent; not yet surfaced as a quick chip in the UI |
| **G3** Live order tracking (SSE) | Done | `/api/tracking` SSE + `LiveOrder` shown on the active checkout turn (not in the Orders drawer) |
| **Bonus** Hinglish & Voice | Built | Hinglish ordering and optional browser/on-device speech input; physical speaker playback pending verification |
| **Bonus** Group orders | Deferred | Removed to keep scope clean before submission |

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

## Genie web app (Phase 4.6)

Install the root dependencies and dataset as above. From the repository root, run these commands in PowerShell.

```powershell
Push-Location genie
npm.cmd ci
npm.cmd run build
npm.cmd test
Pop-Location
```

The integration tests use the production build and start both services on temporary loopback ports. They use the root project's `tsx` and in-memory Twiggy. Rebuild before testing changes.

For development, run Twiggy on port 3000. In a second terminal run `npm.cmd --prefix genie run dev`. Check `http://localhost:3001/api/health` for Genie liveness. Open [Twiggy & Genie](http://localhost:3001) to use the app.

`GET http://localhost:3001/api/cart` accepts a Twiggy bearer token and calls `view_cart` on the configured server. Use a token issued by that same backend. To change the server, set `TWIGGY_BASE_URL` in `genie/.env.local` using `genie/.env.example`. Keep backend database credentials out of Genie.

### Browser walkthrough

Start the local in-memory backend from the repository root with `node --import tsx src/server/index.ts` and no DATABASE_URL. Set `TWIGGY_BASE_URL=http://127.0.0.1:3000` for local development. Use a separate terminal to start Genie. Restarting the in-memory backend clears accounts, chats and orders.

1. Sign up, sign in or choose a food photo to start a guest session with a vegetarian profile in Bengaluru and an INR 500 budget. Change these defaults in Genie preferences before searching if needed. A guest uses `/api/auth/guest` and a temporary HTTP-only cookie. Twiggy stores the cart. After login or registration, matching restaurant carts merge by dish ID. A different restaurant requires a choice. A conflict or a safety rejection leaves the guest cart available for retry. Guest chat history and previous approvals stay separate. Signing out or clearing the session ends guest access.
2. Try **Dosa** or **Browse menu** for local catalog results without Gemini. **See nearby restaurants** lists open restaurants with eligible dishes, sorted by distance from profile coordinates or the city centre. Select **Menu** to see only that restaurant's eligible dishes. Older servers without distances fall back to fastest delivery. Plain requests such as `order samosa` search the catalog and report missing matches without adding or placing an order. Other free-text requests and suggestion prompts require the configured Gemini key. Review the dish, restaurant, price and ETA before adding. Each catalog entry has its own numbered card, even when dishes share a name. Photos illustrate categories and are independent of restaurant data.
3. Use the cart to change quantities, review the order and confirm separately. On narrow screens, use the header bag and the chats menu. The Orders panel polls every 12 seconds while open.
4. To run optional visual smoke tests with Chrome installed, install Playwright locally in Genie without changing the lockfile using `npm.cmd install --no-save --package-lock=false playwright` and run `node --import tsx --test tests/browser.mjs` from `genie/` after a build. The fixture uses isolated local services and saves screenshots in the system temp directory.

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

1. Send `checkout`. Guest placement requests return `checkout.stage = login_required`. After login, review the restored cart and issue a new confirmation. The competition evaluator continues to use a fresh `/api/eval/token` for its own isolated simulated orders. Review the items, total, address, ETA, warnings and expiry in `checkout.preview`.
   Asking `okay show the menu for this restro` during review opens the cart restaurant's eligible menu and cancels approval. The cart stays intact. Send `checkout` again to review it.
2. Send `yes` in a separate message to approve. If the stage is `extra`, read the warnings before sending another yes. Orders above INR 2,000 or the default budget require this additional approval. A hard chat spending limit still blocks checkout.
3. Send `cancel` before placement to keep the cart. After an edit, request a fresh preview.
4. After placement, use `order status` in the same chat for the receipt. If the response was lost, reload the conversation version and check status before another checkout. Never automatically repeat placement.

Checkout uses the authenticated Twiggy backend and no Gemini quota. Deploy the Phase 4.6 backend before connecting Genie. Existing databases with the conversation schema need no additional migration.

Twiggy's `GET /api/conversations` lists saved chats and `GET /api/conversations/:id` loads a transcript. All chats share the user's live cart. After a conflict or interrupted edit, refresh history and cart before acting again. The cart change and history append commit separately.

Gemini receives the current message, up to six recent complete turns, structured preferences and recommendations, and selected tool results. This temporary window limits prompt size. Full history stays on Twiggy. The bearer token stays out of the model prompt. Use synthetic profiles for tests.

Apply the conversation section of `db/schema.sql` to a fresh database after creating the base tables. Deploy the updated Twiggy backend before connecting Genie to Render. In-memory mode loses chats on restart.

The default tests simulate Google responses and exercise real local MCP calls. The optional `npm.cmd --prefix genie run check:agent` requires a production Genie build, uses Gemini quota and sends synthetic conversation and cart data to Google. It checks search, an empty cart, addition, a rejected over-budget quantity change, a cart read and removal against in-memory Twiggy.

## Get a test token

Set `BASE_URL=https://india-ai-open.onrender.com` in Bash for the public backend. Keep the returned bearer token private.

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

**MCP Inspector:** transport "Streamable HTTP", URL `https://india-ai-open.onrender.com/mcp`, header `Authorization: Bearer <token>`. Replace the placeholder with the token from the previous step. List tools and call `view_cart` with `{}`. Expect eight tools and an empty cart for a new account.

**Cursor:**

```json
{ "mcpServers": { "twiggy": {
  "url": "https://india-ai-open.onrender.com/mcp",
  "headers": { "Authorization": "Bearer <token>" }
} } }
```

**Claude Desktop** (local bridge, needs Node.js):

```json
{ "mcpServers": { "twiggy": {
  "command": "npx",
  "args": ["-y", "mcp-remote", "https://india-ai-open.onrender.com/mcp", "--header", "Authorization:${AUTH_HEADER}"],
  "env": { "AUTH_HEADER": "Bearer <token>" }
} } }
```

Clients that only support OAuth are not supported.

## Dataset

[Source zip](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip): 120 restaurants (20 per city), 3,000 dishes (25 per restaurant), 40 sample intents. Dataset IDs (`R001`, `D0001`) are kept unchanged because the graders use them.

## Try context and order changes

- Try "show me sweet things, because I want to eat sweet today" followed by "kuch spicy suggest kro". Genie searches for desserts first, then spicy food. Matching favorites from delivered orders get priority within your current restrictions. New guests get variety across restaurants.

- Try "order spicy paneer", then "order panneer tikka salad two". The first applies a spice filter. The second corrects the food spelling and retains two servings. "Place order for 5th item" reviews a selection when that position exists. Placement still needs a separate yes.
- At checkout with another active order at that restaurant, say "separate order" or, while eligible, "update existing order". A bare yes cannot decide between them. An update adds the cart to the unaccepted order and preserves its original clock. Review the combined total before confirming.
- Try "I prefer paneer tikka" and ask "What do I usually like?" in another chat. "My usual" looks for past delivered dishes that remain available under current restrictions.
- Optional semantic ranking uses [MiniLM](https://huggingface.co/Xenova/all-MiniLM-L6-v2). From the root run `node scripts/cache-minilm.mjs` after installing dependencies, then `npm --prefix genie run check:semantic`. Weights live under ignored node_modules. Set `GENIE_SEMANTIC_MEMORY=true` on the backend to enable it. PostgreSQL deployments need the vector extension for semantic scores. The test uses disposable PGlite with pgvector. Missing models or extension fall back to matching recognized words. No external embedding API is used.

### Try a conversation locally

Try "I want to eat some healthy dish", then "something steamed". Genie explains that the catalog lacks nutrition facts. Try "mujhe do masala dosa chahiye", "option 1 add kar do", "isko ek kar do" and "review dikhao". Check the preview before sending "yes". Only use these commands with a test account.

Browser speech input is optional. In supported browsers, select **Download Indian English for offline dictation** in **Genie preferences** to install the browser's speech pack. A failed download leaves browser dictation available with consent. With the pack available, Genie requests local recognition with dish-name hints. Other browsers may [process audio remotely](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) after consent. Offline dictation still needs a network connection to send the order.

Genie asks for up to five interpretations of the audio. For a final result it can prefer a close dish-name alternative when the rest of the words match. A browser may return only one result. For a misheard budget request, select the suggested wording to edit the draft. Review it before sending. Tests simulate speech events, including repeated partial results and changed prices. Physical recognition accuracy and speaker playback still need verification.

## AI usage log

Multiple AI coding assistants were used during development and review, with all decisions, tests, and code verified by the owner. Gemini helped plan the layers and serves as Genie's runtime model (`gemini-3.5-flash-lite`). Claude helped design the approval gate, review guardrails, and refine cart constraints. DeepSeek contributed REST commerce routes and allergen aliases. Codex worked on the web agent, tests, evaluation harness, deployment, and documentation. Antigravity helped scaffold initial phases, add dish ratings, and finalize documentation and submission checks. The host validates all tool proposals and controls every write; the model cannot place an order directly.

## Eval results

Measured on 24 December 2026 (IST) using local servers and disposable PostgreSQL. Each attempted case counts, including errors and unavailable checkout targets.

| Metric | [Simulated model](genie/evals/offline.json) | [Gemini 3.5 Flash-Lite](genie/evals/live.json) |
|---|---:|---:|
| Task success | 36/40 (90%) | 35/40 (87.5%) |
| Observed constraint violations | 0 | 0 |
| Average MCP calls | 2.50 | 2.35 |
| Average chat latency | 190.00 ms | 3769.68 ms |
| Estimated cost per intent | $0, no provider traffic | $0, free tier estimate |

Both runs used real auth, chat, MCP, cart, checkout and database code. Simulated proposals do not measure Gemini accuracy. Offline cases 5, 6, 15 and 29 could not exercise checkout or injection handling with the available restaurants and dishes. Separate smoke and checkout tests cover injected descriptions and high-value approval.

The paced run made 28 provider requests using 22,498 tokens. Latency includes an average 1,413.58 ms of pacing per intent and excludes account setup and database audits. Tool calls include automatic cart reads. Cost is estimated from the configured free tier. The [earlier pilot](genie/evals/live-pilot.json) stopped on HTTP 429 at case 6 after 18 provider requests.

**Remaining gaps.** Both modes left cases 5, 6, 15 and 29 unexercised. The live run also missed case 2 despite 114 eligible dishes. The report did not capture the model's exact filters. Simple dietary meal requests now go directly to filtered search. Case 2 completed checkout offline after that change. Its live result remains a miss.

**Comparison.** The [23 December baseline](genie/evals/live-2026-12-23.json) scored 28/40 with 92 provider requests and six chat 502s. A simulated provider 503 after search reproduced a 502. The host now renders a validated search directly. The next live run had zero 502s and passed the three previously missed allergen explanations. The two runs differ in more than one change.

### Reproduce locally

From the repository root with Node 22.14 or newer, run

```bash
npm ci
npm --prefix genie ci
npm --prefix genie run build
npm --prefix genie run eval
```

After the partial run, we added a five-second minimum between Gemini request starts in each live evaluator process (12 RPM against the observed 15 RPM limit). Run one evaluator at a time. Other traffic on the project can still cause a 429. The runner stops on that response without retrying. New reports include pacing in chat latency and record the average wait separately as `averagePacingMs`.

For a live run, configure a free-tier `GEMINI_API_KEY` in ignored `genie/.env.local` and run `npm --prefix genie run eval:live`. This sends synthetic prompts and tool results to Google and consumes quota. Both modes overwrite their respective JSON reports after each attempt. Inspect individual results even on exit code zero. The runner sends each original intent as a fresh user, selects option 1 for eligible ordering tasks, requests checkout and confirms only after validating the preview. It checks persisted state after every turn.

**Walkthrough failure.** In the [initial offline pilot](genie/evals/offline-sample.json), cases 8 and 22 requested two servings. Selecting option 1 reset the quantity to one. Genie now displays the serving count and carries it into the selection unless the user specifies another quantity. Both cases passed through checkout on rerun. The pilot predates stricter scoring for unexercised cases.

### Food photography

The following representative photographs are from Unsplash and are covered by the [Unsplash License](https://unsplash.com/license).

- [dosa.jpg](https://unsplash.com/photos/a-delicious-dosa-is-served-with-sides-3qHDm3IQCUs)
- [paneer.jpg](https://unsplash.com/photos/paneer-tikka-with-onion-rings-WwmZjy-nVPs)
- [biryani.jpg](https://unsplash.com/photos/vegetable-paneer-biryani-lunch-bowl-EE6nlhmmhJo)
- [curry.jpg](https://unsplash.com/photos/a-pan-of-food-0aoa87mpy18)
- [thali.jpg](https://unsplash.com/photos/a-tray-of-food-u8oFTbtcTQM)
- [rice.jpg](https://unsplash.com/photos/a-wooden-bowl-with-rice-on-a-table-EVNL45JMmGE)
