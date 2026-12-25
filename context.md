# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-25 13:15 IST by Antigravity

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Local dish ratings + group orders implemented and verified (not yet pushed/deployed):
  - Dish ratings (`rating` from `dishes.json`) returned by REST & MCP `search_restaurants` / `get_menu` (optional in schemas) and rendered as `· ★ X.X` on dish cards in `genie/app/page.tsx`.
  - Group orders via shared link: `group_carts` table in `db/schema.sql`, `src/db/groupOrders.ts` (DB + memory fallback, host diet/allergen/closed checks, single-restaurant rule, no host PII in public response), REST routes (`/api/group`, `/api/group/:code`, `/api/group/:code/items`, `/api/group/:code/import`), Next.js proxies (`genie/app/api/group/`), and `genie/app/group/[code]/page.tsx`.
  - Backend build + 71 tests (10 files) passed. Genie `next build` + 59 tests passed.
- Live Render (`https://india-ai-open.onrender.com`) is still on a deploy BEFORE `2ee1256` (still returns `R031` Desserts for `query=Biryani` in Bengaluru — confirmed by live probe). Needs manual redeploy from `origin/main` (and applying `group_carts` DDL on Neon after push).
- Deadline: 2026-12-25 evening (organizer closes 2026-12-27 23:59 IST).

## Next action
1. Owner commits and pushes dish ratings + group orders using the git commands below.
2. Owner applies `group_carts` DDL to Neon (or re-runs `npx tsx --env-file=.env scripts/seed.ts` which applies `db/schema.sql`).
3. Owner redeploys Render from `origin/main` (fixes live Biryani bug AND deploys logout + ratings + group orders) and lets Vercel redeploy Genie.

## Half done
Nothing local. Group orders UI uses `/group/[code]` direct link; optional "Start group order" button in main Genie sidebar can be added if desired.

## Traps to remember
- Bengaluru, Delhi, and Pune have 0 biryani dishes in the dataset (`R031 Biryani Express 31` is Desserts).
- Render free tier sleeps after 15 idle minutes (~50s cold start).
- Data lives under `dataset/twiggy_genie_v1/` (gitignored); Neon holds the seeded catalog.
- Never mount `express.json()` on `/mcp` (only on `/api`).
- `confirmation_id` does not prove the user said yes; Genie's host must gate `place_order`.

## Open questions for the owner
Physical speaker result; UptimeRobot activation confirmation.

## Commands
- Backend: `npm run build` / `npm test` (71 tests)
- Genie: `Push-Location genie; npm.cmd run build; npm.cmd test; Pop-Location` (59 tests)
- Seed / apply schema: `npx tsx --env-file=.env scripts/seed.ts`
- Live Smoke: `$env:BASE_URL="https://india-ai-open.onrender.com"; npm.cmd run smoke`

## Layout
```
AGENTS.md  context.md  takeoff.md  README.md  ARCHITECTURE.md
db/schema.sql  scripts/{seed,smoke}.ts
docs/{SPECIFICATION,IMPLEMENTATION_PLAN}.md
src/data/loader.ts  src/db/{auth,catalog,conversations,groupOrders,pool,store}.ts
src/domain/{allergens,cities,guardrails,types}.ts
src/server/{conversations,index,tools}.ts  src/services/{auth,commerce,eta}.ts
tests/{allergens,auth,commerce,conversations,dbStore,groupOrders,guardrails,loader,orderChanges,server}.test.ts
genie/app/{page,LiveOrder,Voice}.tsx  genie/app/group/[code]/page.tsx
genie/app/api/{cart,chat,group,health,tracking,web}/
genie/server/{agent,gemini,twiggy}.ts  genie/server/conversation/
```
