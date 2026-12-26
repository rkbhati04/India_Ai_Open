# Architecture

~~~mermaid
flowchart LR
    Browser -->|Session cookie| Genie["Genie · Next.js"]
    Genie -->|Language requests| Gemini
    Genie -->|Bearer token| MCP["Twiggy · /mcp"]
    Client["External MCP client"] -->|Bearer token| MCP
    Genie -->|Accounts, chats and orders| REST["Twiggy · REST"]
    MCP --> Commerce["Commerce service"]
    REST --> Commerce
    Commerce --> DB[(PostgreSQL)]
    REST --> DB
~~~

Twiggy runs on Node.js with Express, Zod and the MCP TypeScript SDK. Genie runs separately on Next.js. Only Twiggy connects to PostgreSQL. Local development can use in-memory storage.

## From message to cart

1. The [Genie host](genie/server/agent.ts) loads the conversation and current cart. Menu shortcuts and common searches go directly to tools. For language requests, Gemini receives up to six recent turns and structured context.
2. Genie resolves references such as “the second one” against earlier results. If several dishes match, it asks for clarification. The browser displays tool progress while Genie checks the final response.
3. The [MCP tools](src/server/tools.ts) and [REST routes](src/server/index.ts) use the same [commerce service](src/services/commerce.ts). Twiggy loads prices from the catalog and checks the user's restrictions and restaurant availability. Tool responses omit restaurant descriptions because the dataset contains embedded instructions.
4. Chats keep separate references and share one cart per user. A version check prevents two replies from overwriting the same conversation. Cart edits can include the expected line items to detect changes from another tab.

## Order approval

A preview binds the user, cart, prices, address, restrictions and ETA to a single-use confirmation that expires after five minutes. Genie keeps the ID server-side and waits for a separate affirmative reply. A budget or high-value warning adds an approval step.

Guests can preview an order. After sign-in, Twiggy locks both accounts, validates the saved guest cart and transfers its contents in one transaction. If the restaurants differ, the user chooses whether to replace the account cart. The account gets a fresh preview.

During placement, Twiggy rechecks the order and consumes the confirmation under a per-user lock. Saving a chat turn and placing an order are separate writes. If the reply is lost, order history shows whether placement succeeded.

## Data model

Each restaurant has many dishes. Each user has a profile, expiring tokens, one cart, conversations, confirmations and orders. The [database schema](db/schema.sql) stores order details at purchase time so later menu changes leave receipts intact.

| Relationship | Stored state |
|---|---|
| Restaurant → dishes | Dataset IDs, prices, preparation times and dietary information |
| User → cart | One cart with restaurant, dish quantities and active constraints |
| User → conversations | Message pairs, version and dish references for each chat |
| User → confirmations | Cart hash, approval requirements, expiry and usage |
| User → orders | Item snapshots, total, destination and timestamps |

## Delivery

Delivery follows `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. Twiggy calculates the current stage from elapsed time whenever the order is read. The default step is 60 seconds (`ORDER_STEP_MS`). Cancellation is available during the first two stages.

[Genie's tracking route](genie/app/api/tracking/route.ts) polls Twiggy every five seconds and sends updates to the browser over server-sent events. A connection lasts up to 55 seconds and can reconnect until the order is delivered or cancelled.

## Trade-offs

- **One cart per user** keeps the cart consistent across chats. An edit in another chat can invalidate a preview, so Twiggy checks the cart again at placement.
- **Elapsed-time simulation** avoids a background worker. The tracking view can lag a transition by one polling interval.
- **Buffered replies** let Genie validate the answer before displaying it. Users see tool progress immediately and receive the full reply once validation finishes.

## Personalisation

For general recommendations, Genie ranks previously delivered dishes against current search results. Search returns up to five dishes per restaurant, so Genie can check up to three matching menus for missing favourites. This limits extra calls and can leave out older favourites.

The new-chat hint uses the signed-in user's deliveries. Each dish counts once per order. Frequency determines rank and the latest order breaks ties. Twiggy checks the current city, restaurant availability, budget and dietary restrictions before returning a name. The hint never changes the cart.
