# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-25 12:37 IST by Codex

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Account and navigation changes local. Desktop Orders in header and Account in sidebar, mobile drawer retains both. Server token revocation, session cookies, login throttling, stale tab check and account separation verified. Both builds, 68 backend, 59 Genie, 7 Chrome tests and smoke passed. No production test or live inference. Search 2ee1256 on origin/main.
- Local search fix. Both builds, backend 67, Genie 58 and smoke passed. Delhi has zero biryani dishes. Mumbai returned only biryanis. Exact Delhi menu and an invented model venue tested. Closure commit d32f5cf on origin/main.
- Local mandatory IST service hours including acceptance and locked DB recheck. Both builds, 67 backend, 57 Genie and local smoke passed. No deployment. Owner reports Vercel GitHub connection.
- Deployed Genie bdb61c3 to Vercel (67AaoJd53gTgx1kTDcL6icVsUKc1). Fifth commit day on main and origin/main. Owner redeployed Render. Both health checks and homepage HTTP 200. Genie fix for ambiguous "add one more" in genie/server/conversation/references.ts and genie/server/agent.ts. Multiple dishes trigger one numbered question even with a recent selection. Row order alone no longer signals a stale cart. Both builds, 67 backend tests, 57 Genie tests and local smoke passed. Live guest API with R019 verified unchanged quantities on question and only second item increased after "second". No order placed. Browser retest pending.
- Deployed. Gemini proposes read-only follow-ups in genie/server/conversation/followup.ts. Checkout questions cancel approval before cart menu lookup. Each dish retains its own original card, price and ETA. Cart names come from MCP. No dish rating added. Speech pack moved to Genie preferences with browser fallback after consent. Both builds, 67 backend, 55 Genie, 7 Chrome tests and smoke passed. Gemini and audio simulated.
- Requested free UptimeRobot checks every five minutes for https://india-ai-open.onrender.com/health and https://twiggy-genie-ochre-mu.vercel.app/api/health. Both returned HTTP 200 JSON and both setup emails arrived. Await owner activation and dashboard verification. No database probe configured.
- Deployed personalized discovery. Local and public guest tests with sweet, spicy and general requests in one chat each gave five options from five venues. Three spicy dishes returned three venues. No cart change. Disposable PostgreSQL test verified delivered favorites, budget and account isolation. Both builds, 67 backend, 54 Genie, 6 browser tests and smoke passed.
- Reviewed organizer and live UI screenshots. Local MCP with veg Bengaluru, INR 500, no allergens returned 18 restaurants, before reranking all five leading dishes came from Biryani Express 31. Spicy returned 13 restaurants. Tikka and chai returned none. Original live tool arguments unknown.
- Vercel logs showed guest 502s at 15:02/15:03 IST before chat. Render health took 19.9s then returned 200. Guest creation now waits on bounded health reads. Draft survives guest failure. Production and local Chrome verified the correction suggestion and both INR 300 searches (8 options each, max INR 286). Physical speech retest pending. Builds, 67 backend, 54 Genie, 6 browser tests and local smoke passed.
- Deployed recognition changes to Vercel and refreshed local 3111. Chrome offers an optional Indian English speech pack. Native configuration plus simulated final alternatives passed on both sites. Build, 67 backend, 54 Genie, 6 browser tests and smoke passed. Physical pack install, voice accuracy and playback not tested.
- Local preview and production verified both "Order dose under 200" and "order dosa under 200". Bengaluru correctly returned zero dishes, Hyderabad three affordable dosas, both guest carts empty. Genie build, 54 tests, 5 browser tests passed.
- README, architecture and competition checklist updated. Verified relative links, report metrics and fenced blocks. Physical dictation produced a single draft, with dose for dosa. Corrected on dish lookup.
- Vercel Hobby https://twiggy-genie-ochre-mu.vercel.app includes dictation fix. Render configured. Owner authorized production secret configuration. Sensitive variable added, presence verified, deployment ready. No live inference check. Staging under %TEMP%/twiggy-deploy-20261224/twiggy-genie.
- Render recovered from 429/502. Fresh mobile Chrome guest checkout, tracking, chats and history passed via Vercel. Neon verified a 4-turn conversation with order. MCP listed eight tools and view_cart worked. Local voice preview 127.0.0.1:3111 (Twiggy 3110).
- GitHub public confirmed. Clean 4f751b1 source archive npm ci and build passed. Official zip seeded twice on disposable PostgreSQL 18 (120/3000). Targeted git log scan found no matching credentials.
- Broad meal requests use the diet-aware MCP search directly. Both builds, backend 67, Genie 54, Chrome 5 and local smoke passed. Browser needs PLAYWRIGHT_PATH if playwright is absent. Offline 36/40, case 2 ordered, zero violations. No new live run.
- Approved paced Gemini rerun at bde2466 completed 35/40, zero recorded violations, zero 502s, 28 requests, 22498 tokens, 3769.68 ms average including pacing. Case 2 regressed (114 eligible, missed available dish). 5/6/15/29 unexercised. Prior 28/40 saved as genie/evals/live-2026-12-23.json. README now includes both runs.
- Local search fix committed at d4a1d17. Offline window comparison in genie/evals/history.mjs passed for 3/6/12 pairs and an 8192-byte budget. Keep six for now. All six baseline HTTP 502s occurred on turn one. No live comparison yet.
- Owner redeployed through e19369f. Render health, demo login, profile, orders and conversations returned 200. Anonymous orders returned 401. Neon counts verified.
- Reproduced a post-search 503 as chat 502. Single validated searches now skip the second generation, even for no matches. Both builds, 67 backend and 54 Genie tests, local smoke and offline 36/40 (0 violations) passed. An initial test fixture hit 429 and polluted prompt counts, corrected by reusing its account. Live score unchanged.
- Both builds, 67 backend tests, smoke including eight injection venues, 54 Genie tests, 5 Chrome tests and MiniLM check passed. Paced Gemini 28/40, 92 requests, no quota stop. Final offline 36/40 including the three egg conflicts. Zero recorded violations in either run. Historical baseline only.
- Closed-restaurant database race fixed. PostgreSQL rechecks the restaurant row under FOR SHARE before persisting additions, preview or confirmation. Tested closure after startup, including updates and rollback. 67 backend tests and isolated PostgreSQL replay passed.
- Dictation revisions now replace interim text. Genie build, 54 tests and 5 browser tests passed. Deployed desktop Chrome simulated revisions, manual edits and late events passed. Physical microphone picked up repeated fragments before fix. Single physical draft verified. Speaker feedback pending.
- Browser streams NDJSON tool progress, validated final replies and session-scoped SSE order events. No token streaming.
- Owner-scoped preferences, delivered-order suggestions and optional MiniLM retrieval tested with PGlite/pgvector. No shared vector migration.
- Same-restaurant active orders prompt at checkout. Only PLACED orders can receive additions after an explicit choice and fresh review. Tested identity, closed/accepted/cancelled races and injection exclusion.
- Direct dish spelling, spice, quantities and numbered selection tested against the Hyderabad paneer example. A numbered placement request previews the selected item.
- Existing previews on 3100/3103 may have stale code.
- Verified Sweet Corner 85 item 23 after Desi Cafe 55 item 17, keep/replace buttons and typed confirmations. Tested recovery on simulated old history. Store up to five earlier lists plus current per chat.
- INR formatting via Intl. Plain dish orders use MCP search. No samosa in catalog, so no match is expected. Browse lists nearby restaurants then opens their safe menu. New preview returned 18 eligible restaurants for Bengaluru veg.
- Browser entry genie/app/page.tsx, style.css and art.tsx. Cookie session actions under genie/app/api/web/[action]/route.ts. Authenticated GET /api/orders added to Twiggy. Deploy backend before pointing web app at Render. Browser tests use Playwright + installed Chrome per README.
- Bound checkout stages live in order_confirmations.data, never editable history. No new SQL or secrets. Genie uses deterministic host approval. No model tool for placement.
- Genie POST /api/chat on port 3001 takes message plus conversation_id and version together for continuation. One cart per user. Try checkout, yes, second yes only for warnings requiring approval, order status.
- Tests include forged history, stale and racing approvals, a simulated lost placement response and receipt recovery across service instances with FakePgPool.
- Phase 4.4 Neon conversation schema and recent index verified. Render conversation route returned 401 without credentials after manual deployment.
- GitHub public, created 21 Dec 2026 14:43:47 IST. After the official midnight IST unlock. Backend fixes verified on Render following manual deployment.
- Search now exposes dishes[].eta_mins for REST and MCP. Edited previews return CART_CHANGED (409). See docs/SPECIFICATION.md section 6.
- Neon verified 120 restaurants and 3000 dishes. One reviewer account created via live signup. Login, profile and hashed token verified in Neon. Keep DEMO_EMAIL and DEMO_PASSWORD in ignored .env only.
- Official MCP Inspector CLI 2.20.0 listed eight tools and called view_cart. Cursor Agent called view_cart and search_restaurants on the live server. Claude Desktop was not tested.
- Internal target 25 Dec. Organizer closes 27 Dec 2026 at 23:59 IST. Links lock on submission. Keep live through 31 Jan 2027.

## Next action
Owner to commit account changes and deploy Twiggy with POST /api/auth/logout before verifying Vercel. Test sign-out, exact menus and closed checkout in production. Confirm monitor activation, personalization after delivery and physical speech.

## Half done
No unfinished local function. Approval and placement use trusted commerce state. Conversation version checks and appends are separate from the commerce transaction. On interrupted placement recover via order status. Current live 35/40 has no 502s. Case 2 fix verified offline only.

## Traps to remember
- Render free tier sleeps after 15 idle minutes (~50s cold start).
- Data lives under `dataset/twiggy_genie_v1/` (gitignored); Neon holds the seeded catalog.
- Never mount `express.json()` on `/mcp` (only on `/api`).
- Dataset README has no individual allergen list; distinct dish allergens are the 7 canonical values in `src/domain/allergens.ts`.
- Allergen aliases are expanded; truly unknown names (sesame, mustard, sulfites) still throw `UnknownAllergenError`.
- Rate limiter is in-memory per process (30/min per IP), so restarts reset it; `trust proxy` is 1 for Render.
- `confirmation_id` does not prove the user said yes; Genie's host must gate `place_order`.

## Open questions for the owner
Physical speaker result.

## Commands
- Optional live API check (consumes quota): npm.cmd --prefix genie run check:gemini
- Genie (root deps and dataset required for tests): Push-Location genie; npm.cmd ci; npm.cmd run build; npm.cmd test; Pop-Location
- Local Genie: npm.cmd --prefix genie run dev (default Twiggy origin http://127.0.0.1:3000, override in genie/.env.local)
- Typecheck: `npm run build` (`tsc --noEmit`)
- Test: `npm test` (`vitest run`)
- Seed DB: `npx tsx --env-file=.env scripts/seed.ts`
- Local server: `$env:PORT="3100"; npx tsx --env-file=.env src/server/index.ts`
- Local Smoke: `$env:BASE_URL="http://127.0.0.1:3100"; npm.cmd run smoke`
- Live Smoke: `$env:BASE_URL="https://india-ai-open.onrender.com"; npm.cmd run smoke`

## Layout
```
AGENTS.md  context.md  takeoff.md  REVIEW.md  PHASE3.md  README.md  ARCHITECTURE.md
package.json  tsconfig.json  .env.example  .gitignore
genie/{app/api/{cart,health,chat}/route.ts,server/{agent,gemini,twiggy}.ts,server/conversation/,tests/,package.json,next.config.mjs}
db/schema.sql  scripts/seed.ts  scripts/smoke.ts
docs/SPECIFICATION.md  docs/IMPLEMENTATION_PLAN.md
src/data/loader.ts  src/db/{auth,catalog,conversations,pool,store}.ts
src/domain/{allergens,cities,guardrails,types}.ts
src/server/{conversations,index,tools}.ts  src/services/{auth,commerce,eta}.ts
tests/{allergens,auth,commerce,dbStore,guardrails,loader,server}.test.ts
```
