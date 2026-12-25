import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { after, before } from 'node:test';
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
  const app = await createApp(undefined, () => Date.parse('2026-12-25T19:00:00+05:30'));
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

function chat(headers, body = { message: 'Check my cart' }) {
  return fetch(origin + '/api/chat', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function user(diet, city = 'Bengaluru', allergens = []) {
  const response = await fetch(backend + '/api/eval/token', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet, city, budget: 500, allergens }),
  });
  assert.equal(response.status, 200);
  const { token } = await response.json();
  return { Authorization: 'Bearer ' + token };
}

export { backend, calls, chat, origin, user };
