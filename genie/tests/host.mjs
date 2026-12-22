import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import next from 'next';

const root = fileURLToPath(new URL('../../', import.meta.url));
const genieDir = fileURLToPath(new URL('../', import.meta.url));
let twiggy, genie, web, origin, backend;
const calls = [];

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

before(async () => {
  // Import after changing cwd because the catalog resolves the dataset at import time.
  process.chdir(root);
  delete process.env.DATABASE_URL;
  const { createApp } = await import('../../src/server/index.ts');
  const app = await createApp();
  twiggy = createServer((req, res) => {
    calls.push(req.url);
    app(req, res);
  });
  backend = await listen(twiggy);
  process.env.TWIGGY_BASE_URL = backend;
  web = next({ dev: false, dir: genieDir });
  await web.prepare();
  genie = createServer(web.getRequestHandler());
  origin = await listen(genie);
});

after(async () => {
  genie?.close();
  twiggy?.close();
  await web?.close();
});

async function user(diet) {
  const response = await fetch(backend + '/api/eval/token', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet, city: 'Bengaluru', budget: 500 }),
  });
  assert.equal(response.status, 200);
  const { token } = await response.json();
  return { Authorization: 'Bearer ' + token };
}

test('host health does not depend on an account', async () => {
  const response = await fetch(origin + '/api/health');
  assert.deepEqual(await response.json(), { ok: true, service: 'genie' });
});

test('missing and invalid tokens are rejected', async () => {
  for (const headers of [{}, { Authorization: 'Bearer invalid' }]) {
    const r = await fetch(origin + '/api/cart', { headers });
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { error: 'Unauthorized' });
  }
});

test('parallel cart reads use MCP and stay isolated despite query overrides', async () => {
  const a = await user('veg');
  const b = await user('nonveg');
  const added = await fetch(backend + '/api/cart/items', {
    method: 'POST', headers: { ...a, 'Content-Type': 'application/json' },
    body: JSON.stringify({ dish_id: 'D0001' }),
  });
  assert.equal(added.status, 200);
  calls.length = 0;
  const read = async headers => {
    const r = await fetch(origin + '/api/cart?tool=place_order&user_id=other', { headers });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('cache-control'), /no-store/);
    return r.json();
  };
  const [first, second] = await Promise.all([read(a), read(b)]);
  assert.deepEqual(first, await added.json());
  assert.equal(second.constraints.diet, 'nonveg');
  assert.deepEqual(second.items, []);
  assert.ok(calls.length >= 2 && calls.every(path => path === '/mcp'));
  assert.equal((await fetch(origin + '/api/cart', { method: 'POST', headers: a })).status, 405);
});
