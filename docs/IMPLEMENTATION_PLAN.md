# Verification guide

Follow the [local setup](../README.md#run-locally) first. Run commands from the repository root.

## Automated checks

~~~bash
npm run build
npm test
npm --prefix genie run build
npm --prefix genie test
~~~

Genie's integration tests start local services on temporary ports and use the production build. Rebuild Genie after changes.

With a local Twiggy server running on port 3000, run `npm run smoke`. The script creates test accounts and simulated orders. Check that `BASE_URL` is unset or points to your local server.

## Browser checks

| Action | Expected result |
|---|---|
| Add a dish as a guest and reload. | The cart keeps the dish and quantity. |
| Sign in during checkout. | The account gets a fresh review with its address and restrictions. |
| Review an order, edit a quantity and try to confirm the earlier review. | Checkout requires a new preview. |
| Review an order above ₹2,000. | Genie requests additional approval before placement. |
| Start a new chat after two deliveries. | An eligible dish can appear as a hint. Typing hides it and the cart stays unchanged. |
| Track a new order. | The status advances automatically. Cancellation ends tracking. |

## Reproduce the evaluation

The [runner](../genie/evals/run.mjs) reads all 40 requests from `intents.json`. It starts local services with disposable PostgreSQL, creates a fresh user for each request and checks stored state after each turn. For ordering tasks it selects the first eligible option and checks the preview before confirming.

**Save a copy of any report you want to keep.** Each run overwrites its JSON report after every attempt.

| Command | Model | Report |
|---|---|---|
| `npm --prefix genie run eval` | Simulated proposals, no provider calls | [offline.json](../genie/evals/offline.json) |
| `npm --prefix genie run eval:live` | Gemini, requires a server key in `genie/.env.local` | [live.json](../genie/evals/live.json) |

Live evaluation sends synthetic requests and tool results to Google and consumes quota. Run one evaluator at a time. The runner spaces requests five seconds apart and stops on HTTP 429.

Use the report's individual outcomes to interpret the [summary](../README.md#evaluation-results). A completed run can include failed cases. The benchmark uses 19:00 IST for availability. The deployed server uses the current time.
