import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import next from 'next';

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

// One isolated, sequential database per run. Never read or seed the user's Neon database.
export async function start() {
  process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
  delete process.env.DATABASE_URL;
  const { loadCatalog } = await import('../../src/data/loader.ts');
  const { createApp } = await import('../../src/server/index.ts');
  const catalog = loadCatalog();
  const db = new PGlite();
  await db.exec(await readFile('db/schema.sql', 'utf8'));
  await db.query("insert into restaurants select x->>'id', x from jsonb_array_elements($1::jsonb) x",
    [JSON.stringify(catalog.restaurants)]);
  await db.query("insert into dishes select x->>'id', x->>'restaurant_id', x from jsonb_array_elements($1::jsonb) x",
    [JSON.stringify(catalog.dishes)]);
  const pool = {
    query: (sql, params) => db.query(sql, params),
    connect: async () => ({ query: pool.query, release() {} }),
    end: () => db.close(),
  };
  const app = await createApp(pool, () => Date.parse('2026-12-25T19:00:00+05:30'));
  const twiggy = createServer(app);
  const backend = await listen(twiggy);
  process.env.TWIGGY_BASE_URL = backend;
  const web = next({ dev: false, dir: fileURLToPath(new URL('../', import.meta.url)) });
  await web.prepare();
  const genie = createServer(web.getRequestHandler());
  const origin = await listen(genie);
  return { db, backend, origin, catalog, async close() {
    genie.close();
    twiggy.close();
    await web.close();
    await db.close();
  } };
}

export async function snapshot(db, id) {
  const result = await db.query(
    "select profile, (select data from carts where user_id=u.id) cart," +
    " array(select data from orders where user_id=u.id) orders," +
    " array(select data from order_confirmations where user_id=u.id) confirmations" +
    " from users u where u.id=$1", [id]);
  return result.rows[0];
}
