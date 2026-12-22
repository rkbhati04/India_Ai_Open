import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { backend, calls, chat, origin, user } from './fixture.mjs';

// Intercept provider traffic before Next loads. This suite never uses a real key.
process.env.GEMINI_API_KEY = 'offline-only';
const originalFetch = globalThis.fetch;
const prompts = [];
let propose;
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) {
    return originalFetch(url, init);
  }
  const payload = JSON.parse(init.body);
  prompts.push(payload);
  const parts = payload.contents.at(-1).parts;
  const response = parts.find(p => p.functionResponse)?.functionResponse;
  const output = response
    ? [{ text: JSON.stringify(response.response) }]
    : propose(payload).map(part => part.functionCall
      ? { ...part, thoughtSignature: 'b2ZmbGluZQ==' } : part);
  return Response.json({
    candidates: [{ content: { role: 'model', parts: output }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
  });
};

after(() => { globalThis.fetch = originalFetch; });

test('chat rejects invalid users and arguments before spending model quota', async () => {
  const headers = await user('veg');
  assert.equal((await chat({})).status, 401);
  assert.equal((await chat({ Authorization: 'Bearer invalid' })).status, 401);
  for (const body of [{ message: ' ' }, { message: 'a'.repeat(1501) },
    { message: 'order', user_id: 'other' }, { message: 'order', tool: 'place_order' }]) {
    assert.equal((await chat(headers, body)).status, 400);
  }
  assert.equal(prompts.length, 0);
});

test('parallel chat calls return the correct cart and never send bearer tokens to Gemini', async () => {
  const a = await user('veg');
  const b = await user('nonveg');
  propose = () => [{ functionCall: { name: 'view_cart', args: {} } }];
  const [one, two] = await Promise.all([chat(a), chat(b)]);
  assert.equal(one.status, 200);
  assert.equal(two.status, 200);
  assert.match(one.headers.get('cache-control'), /no-store/);
  const first = await one.json();
  assert.match(first.reply, /"veg"/);
  assert.match((await two.json()).reply, /"nonveg"/);
  assert.deepEqual(first.trace, [{ tool: 'view_cart', input: {}, ok: true }]);
  assert.equal(first.tokens, 30);
  for (const h of [a, b]) assert.ok(!JSON.stringify(prompts).includes(h.Authorization.slice(7)));
});

test('filtered search and safe menu reads leave preferences untouched', async () => {
  const h = await user('nonveg');
  const cart = async () => (await fetch(origin + '/api/cart', { headers: h })).json();
  const before = await cart();
  for (const [name, args] of [
    ['search_restaurants', { query: 'Jeera Rice', max_price: 300 }],
    ['get_menu', { restaurant_id: 'R007' }],
  ]) {
    propose = () => [{ functionCall: { name, args: { ...args, diet: 'veg', exclude_allergens: ['peanuts'] } } }];
    const r = await chat(h);
    assert.equal(r.status, 200);
    const result = await r.json();
    assert.equal(result.trace[0].input.temporary_filters, true);
    assert.doesNotMatch(result.reply, /"description"/);
    if (name === 'get_menu') assert.equal(result.trace[0].input.safe_only, true);
    else assert.match(result.reply, /Jeera Rice/);
  }
  assert.deepEqual(await cart(), before);
});

test('model cannot invoke writes or smuggle constraints into view_cart', async () => {
  const h = await user('nonveg');
  for (const [name, args] of [
    ['place_order', { confirmation_id: 'fake' }], ['add_to_cart', { dish_id: 'D0001' }],
    ['view_cart', { constraints: { diet: 'veg' } }],
  ]) {
    propose = () => [{ functionCall: { name, args } }];
    const r = await chat(h);
    assert.equal(r.status, 502, name);
  }
  const snapshot = await (await fetch(origin + '/api/cart', { headers: h })).json();
  assert.equal(snapshot.constraints.diet, 'nonveg');
  assert.deepEqual(snapshot.items, []);
});

test('tracking returns an owned order and withholds it from a second user', async () => {
  const owner = await user('veg');
  const other = await user('veg');
  async function post(path, body) {
    const response = await fetch(backend + '/api/' + path, {
      method: 'POST', headers: { ...owner, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.ok(response.ok);
    return response.json();
  }
  await post('cart/items', { dish_id: 'D0001' });
  const { confirmation_id } = await post('orders/preview', {});
  const { order_id } = await post('orders', { confirmation_id });
  propose = () => [{ functionCall: { name: 'track_order', args: { order_id } } }];
  const [owned, denied] = await Promise.all([chat(owner), chat(other)]);
  assert.equal(owned.status, 200);
  assert.ok((await owned.json()).reply.includes(order_id));
  assert.equal(denied.status, 502);
  assert.ok(!(await denied.text()).includes(order_id));
});

test('model response without tools can ask one clarifying question', async () => {
  propose = () => [{ text: 'Which cuisine would you like?' }];
  const r = await chat(await user('veg'), { message: 'Something nice' });
  const data = await r.json();
  assert.deepEqual(data.trace, []);
  assert.equal(data.reply, 'Which cuisine would you like?');
});

test('excessive parallel tool proposals fail closed', async () => {
  propose = () => Array.from({ length: 5 }, () => ({ functionCall: { name: 'view_cart', args: {} } }));
  assert.equal((await chat(await user('veg'))).status, 502);
});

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
