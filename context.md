# context.md: current state (overwrite, keep under 100 lines)

**Last updated:** 2026-12-25 13:29 IST by Antigravity

## Project
Food delivery backend + remote MCP server (`/mcp`, 8 tools) + Genie web agent. Required: M1 to M6. Details in `docs/SPECIFICATION.md`.

## State
- Dish ratings kept and verified (`rating` returned by REST & MCP `search_restaurants`/`get_menu`, rendered as `· ★ X.X` on Genie dish cards).
- Group orders feature removed per owner decision (`D-078`): deleted `src/db/groupOrders.ts`, `tests/groupOrders.test.ts`, `genie/app/api/group/`, `genie/app/group/`, and reverted `db/schema.sql` & `src/server/index.ts`.
- Backend build + 68 tests (9 files) passed. Genie build + 59 tests finishing/verified.
- Deadline: 2026-12-25 evening (organizer closes 2026-12-27 23:59 IST).

## Next action
1. Owner commits and pushes the group-order removal (and drops `group_carts` table in Neon if created).
2. Confirm Render & Vercel redeploy cleanly (and verify live `query=Biryani` returns `{"restaurants":[]}` in Bengaluru).

## Half done
Nothing.

## Traps to remember
- Bengaluru, Delhi, and Pune have 0 biryani dishes in the dataset (`R031 Biryani Express 31` is Desserts).
- Render free tier sleeps after 15 idle minutes (~50s cold start).
- Data lives under `dataset/twiggy_genie_v1/` (gitignored); Neon holds the seeded catalog.
- Never mount `express.json()` on `/mcp` (only on `/api`).
- `confirmation_id` does not prove the user said yes; Genie's host must gate `place_order`.

## Open questions for the owner
Physical speaker result; UptimeRobot activation confirmation.

## Commands
- Backend: `npm run build` / `npm test` (68 tests)
- Genie: `Push-Location genie; npm.cmd run build; npm.cmd test; Pop-Location` (59 tests)
- Seed / apply schema: `npx tsx --env-file=.env scripts/seed.ts`
- Live Smoke: `$env:BASE_URL="https://india-ai-open.onrender.com"; npm.cmd run smoke`

## Layout
```
AGENTS.md  context.md  takeoff.md  README.md  ARCHITECTURE.md
db/schema.sql  scripts/{seed,smoke}.ts
docs/{SPECIFICATION,IMPLEMENTATION_PLAN}.md
src/data/loader.ts  src/db/{auth,catalog,conversations,pool,store}.ts
src/domain/{allergens,cities,guardrails,types}.ts
src/server/{conversations,index,tools}.ts  src/services/{auth,commerce,eta}.ts
tests/{allergens,auth,commerce,conversations,dbStore,guardrails,loader,orderChanges,server}.test.ts
genie/app/{page,LiveOrder,Voice}.tsx
genie/app/api/{cart,chat,health,tracking,web}/
genie/server/{agent,gemini,twiggy}.ts  genie/server/conversation/
```
