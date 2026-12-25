import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { backend, calls, chat, origin, user } from './fixture.mjs';

// Intercept provider traffic before Next loads. This suite never uses a real key.
process.env.GEMINI_API_KEY = 'offline-only';
const originalFetch = globalThis.fetch;
const prompts = [];
let propose;
let failAfterSearch = false;
let healthFailures = 0;
globalThis.fetch = async (url, init) => {
  if (String(url) === backend + '/health' && healthFailures > 0) {
    healthFailures--;
    return new Response('Starting', { status: 502 });
  }
  if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) {
    return originalFetch(url, init);
  }
  const payload = JSON.parse(init.body);
  prompts.push(payload);
  const parts = payload.contents.at(-1).parts;
  const response = parts.find(p => p.functionResponse)?.functionResponse;
  if (failAfterSearch && response?.name === 'search_restaurants') {
    return Response.json({ error: { code: 503, message: 'Unavailable', status: 'UNAVAILABLE' } }, { status: 503 });
  }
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
    if (name === 'get_menu') {
      assert.equal(result.trace[0].input.safe_only, true);
      const response = prompts.at(-1).contents.at(-1).parts.find(p => p.functionResponse).functionResponse;
      assert.doesNotMatch(JSON.stringify(response), /description|Dosa Junction 7/i);
    }
    else assert.match(result.reply, /Jeera Rice/);
  }
  // A successful or empty search must survive a provider outage after lookup.
  failAfterSearch = true;
  try {
    for (const query of ['Jeera Rice', 'nonexistentdishxyz']) {
      const before = prompts.length;
      propose = () => [{ functionCall: { name: 'search_restaurants', args: { query } } }];
      const r = await chat(h);
      assert.equal(r.status, 200);
      const result = await r.json();
      assert.equal(prompts.length, before + 1);
      assert.deepEqual(result.trace.map(t => t.tool), ['search_restaurants']);
      assert.match(result.reply, query === 'Jeera Rice' ? /Jeera Rice/ : /No matching/);
      assert.equal(result.recommendations.length > 0, query === 'Jeera Rice');
    }
  } finally { failAfterSearch = false; }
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

test('vague requests ask one question before any model lookup or cart change', async () => {
  const before = prompts.length;
  const headers = await user('veg');
  for (const message of ['Order me something good', 'Something nice', 'Suggest anything for lunch']) {
    const data = await (await chat(headers, { message })).json();
    assert.match(data.reply, /what kind of food.*Which cuisine would you like\?$/);
    assert.deepEqual(data.recommendations, []);
    assert.deepEqual(data.trace, []);
  }
  assert.equal(prompts.length, before);
});

test('model response without tools can ask one clarifying question', async () => {
  propose = () => [{ text: 'Which cuisine would you like?' }];
  const r = await chat(await user('veg'), { message: 'Help me choose a meal' });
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

function nextTurn(previous, message) {
  return { message, conversation_id: previous.conversation_id, version: previous.version };
}
async function turn(h, previous, message) {
  const r = await chat(h, previous ? nextTurn(previous, message) : { message });
  assert.equal(r.status, 200, message);
  return r.json();
}

test('older references and limits survive the six-turn prompt window', async () => {
  const h = await user('nonveg');
  propose = () => [{ functionCall: { name: 'search_restaurants',
    args: { query: 'Jeera Rice', diet: 'veg', exclude_allergens: ['peanuts'] } } }];
  let t = await turn(h, null, 'marker-ancient Jeera Rice from Tadka Cafe 73 under 300');
  assert.equal(t.recommendations[0].price, 272);
  propose = () => [{ text: 'Which cuisine?' }];
  for (let i = 0; i < 7; ++i) t = await turn(h, t, 'chat-message-' + i);
  const payload = JSON.stringify(prompts.at(-1));
  assert.ok(!payload.includes('marker-ancient') && payload.includes('chat-message-0'));
  assert.ok(payload.includes('peanuts'));
  const added = await turn(h, t, 'add the first one');
  assert.match(added.reply, /272/);
  assert.equal(added.tokens, 0);
  assert.equal((await chat(h, nextTurn(t, 'add the first one'))).status, 409);
  assert.equal((await chat(await user('veg'), nextTurn(added, 'make it two'))).status, 404);
  const denied = await turn(h, added, 'make it two');
  assert.match(denied.reply, /budget/);
  assert.equal(denied.trace.at(-1).ok, false);
  const saved = await (await fetch(backend + '/api/conversations/' + t.conversation_id, { headers: h })).json();
  assert.equal(saved.messages.length, 10);
  const total = await turn(h, denied, 'What is my cart total now?');
  assert.match(total.reply, /272/);
  assert.equal(total.tokens, 0);
  assert.deepEqual(total.trace.map(t => t.tool), ['view_cart']);
  const cart = await (await fetch(origin + '/api/cart', { headers: h })).json();
  assert.equal(cart.total, 272);
  assert.equal(cart.constraints.diet, 'veg');
  assert.deepEqual(cart.constraints.allergens, ['peanut']);
});

test('two chats share a cart and an old conversation cannot overwrite later edits', async () => {
  const h = await user('veg');
  propose = () => [{ functionCall: { name: 'search_restaurants', args: { query: 'Jeera Rice' } } }];
  const search = await turn(h, null, 'Show Jeera Rice');
  const a = await turn(h, search, 'add the first one');
  const b = await turn(h, null, 'make it two');
  assert.notEqual(a.conversation_id, b.conversation_id);
  assert.match(b.reply, /2 servings of Jeera Rice.*at \u20b9\d+ each/);
  assert.ok(b.reply.includes('Your total is \u20b9' + search.recommendations[0].price * 2));
  assert.match(b.reply, /Delivery should take about \d+ minutes after you order/);
  assert.match(b.reply, /haven.t placed this order yet.*checkout.*review/);
  assert.doesNotMatch(b.reply, /\bETA\b/);
  const stale = await turn(h, a, 'remove it');
  assert.match(stale.reply, /cart changed/);
  assert.equal(stale.trace.length, 1);
  const race = await Promise.all([1,2].map(() => chat(h, nextTurn(b, 'add one more'))));
  assert.deepEqual(race.map(r => r.status).sort(), [200,409]);
  const cart = await (await fetch(origin + '/api/cart', { headers: h })).json();
  assert.equal(cart.items[0].quantity, 3);
  assert.match((await turn(h, null, 'remove it')).reply, /empty/);
});

test('a milder replacement waits for selection and uses one atomic cart edit', async () => {
  const h = await user('nonveg');
  propose = () => [{ functionCall: { name: 'get_menu', args: { restaurant_id: 'R073' } } }];
  const menu = await turn(h, null, 'Show the menu at Tadka Cafe 73');
  const hot = menu.recommendations.reduce((a,b) => a.spice_level > b.spice_level ? a : b);
  const first = await turn(h, menu, 'add ' + hot.dish_id);
  assert.equal(first.trace.at(-1).ok, true);
  const options = await turn(h, first, 'swap it for something less spicy');
  assert.equal(options.trace.at(-1).tool, 'get_menu');
  assert.ok(options.recommendations.length > 0);
  assert.ok(options.recommendations.every(d => d.spice_level < hot.spice_level));
  const replaced = await turn(h, options, 'the first one');
  assert.deepEqual(replaced.trace.map(t => t.tool), ['view_cart', 'add_to_cart']);
  assert.equal(replaced.trace.at(-1).input.replace_dish_id, hot.dish_id);
  const current = await (await fetch(origin + '/api/cart', { headers: h })).json();
  assert.deepEqual(current.items.map(i => i.dish_id), [options.recommendations[0].dish_id]);
});

test('constraints survive clarification even if the next tool call omits them', async () => {
  const h = await user('nonveg');
  propose = () => [{ text: 'Which cuisine?' }];
  const start = await turn(h, null, 'Veg only, no peanuts, within 40 minutes, budget 400');
  propose = () => [{ functionCall: { name: 'search_restaurants', args: { diet: 'nonveg', max_price: 900 } } }];
  const result = await turn(h, start, 'Anything nearby');
  assert.deepEqual(result.trace[0].input.constraints, {
    diet: 'veg', exclude_allergens: ['peanuts'], max_total: 400, max_eta_mins: 40,
  });
  assert.ok(result.recommendations.length);
  assert.ok(result.recommendations.every(d => d.price <= 400 && d.eta_mins <= 40));
});

test('browser sessions are HTTP-only and restricted to the same origin and owner', async () => {
  async function request(action, body, cookie, source = origin) {
    return fetch(origin + '/api/web/' + action, {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Twiggy': 'web', Origin: source, ...(cookie && { cookie }) },
    });
  }
  const profile = { diet: 'veg', city: 'Bengaluru', budget: 500 };
  assert.equal((await request('guest', profile, '', 'https://example.com')).status, 403);
  const tokenCalls = calls.filter(path => path === '/api/auth/guest').length;
  healthFailures = 1;
  const guest = await request('guest', profile);
  assert.equal(healthFailures, 0);
  assert.equal(calls.filter(path => path === '/api/auth/guest').length, tokenCalls + 1);
  assert.deepEqual(await guest.json(), { ok: true });
  const session = guest.headers.get('set-cookie');
  assert.match(session, /HttpOnly/i);
  assert.match(session, /SameSite=strict/i);
  const cookie = session.split(';')[0];
  assert.equal((await request('orders', {})).status, 401);
  assert.equal((await request('place_order', {}, cookie)).status, 404);
  const menu = await request('chat', { message: 'Browse menu for Dosa' }, cookie);
  const data = await menu.json();
  assert.equal(data.tokens, 0);
  assert.ok(data.recommendations.length > 0);
  assert.ok(data.recommendations.every(d => /dosa/i.test(d.name) || /dosa/i.test(d.restaurant)));
  assert.deepEqual(await (await request('orders', {}, cookie)).json(), { orders: [] });
  const added = await (await request('chat', nextTurn(data, 'Add option 1'), cookie)).json();
  const saved = await (await request('cart', {}, cookie)).json();
  assert.equal(saved.guest, true);
  assert.equal(saved.items.length, 1);
  const gated = await (await request('chat', nextTurn(added, 'please place my order'), cookie)).json();
  assert.equal(gated.checkout.stage, 'login_required');
  assert.match(gated.reply, /log in or sign up first/);
  assert.ok(!gated.trace.some(t => t.tool === 'place_order'));
  assert.deepEqual(await (await request('cart', {}, cookie)).json(), saved);
  assert.deepEqual(await (await request('orders', {}, cookie)).json(), { orders: [] });
  await request('chat', nextTurn(gated, 'remove it'), cookie);
  assert.deepEqual((await (await request('cart', {}, cookie)).json()).items, []);
  const logout = await request('logout', {}, cookie);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/i);
  assert.equal((await request('profile', {}, cookie)).status, 401);
  assert.equal((await request('cart', {}, cookie)).status, 401);
});

test('saved accounts isolate carts, orders, sessions and failed logins', async () => {
  const request = (action, data, cookie = '', marker = '') => fetch(origin + '/api/web/' + action, {
    method: 'POST', body: JSON.stringify(data), headers: {
      Origin: origin, 'X-Twiggy': 'web', 'Content-Type': 'application/json',
      ...(cookie && { cookie }), ...(marker && { 'X-Twiggy-Session': marker }),
    },
  });
  const sign = async (email, previous) => {
    const res = await request('signup', {
      email, password: 'isolated-test-only', diet: 'veg', city: 'Bengaluru',
      address: 'Test address', defaultBudget: 5000, allergens: [],
    }, previous);
    assert.equal(res.status, 200);
    return { cookie: res.headers.get('set-cookie').split(';')[0], marker: res.headers.get('x-twiggy-session') };
  };
  const a = await sign('first@example.com');
  const b = await sign('second@example.com');
  const chatAs = async (message, prior) => {
    const res = await request('chat', prior ? nextTurn(prior, message) : { message }, a.cookie, a.marker);
    assert.equal(res.status, 200);
    return res.json();
  };
  const menu = await chatAs('Show menu R001');
  const added = await chatAs('Add D0001', menu);
  assert.equal((await (await request('cart', {}, b.cookie)).json()).items.length, 0);
  const placed = await chatAs('yes', await chatAs('checkout', added));
  assert.equal(placed.checkout.stage, 'placed');
  assert.equal((await (await request('orders', {}, a.cookie)).json()).orders.length, 1);
  assert.deepEqual(await (await request('orders', {}, b.cookie)).json(), { orders: [] });
  assert.equal((await request('cancel', { id: placed.checkout.order_id }, b.cookie)).status, 404);
  assert.equal((await request('update', { address: 'Wrong tab' }, b.cookie, a.marker)).status, 412);
  const wrong = await request('login', { email: 'first@example.com', password: 'wrong' }, b.cookie);
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get('set-cookie'), null);
  assert.equal((await (await request('profile', {}, b.cookie)).json()).email, 'second@example.com');
  const switched = await request('login', { email: 'first@example.com', password: 'isolated-test-only' }, b.cookie);
  assert.equal(switched.status, 200);
  assert.equal((await request('orders', {}, b.cookie)).status, 401);
  assert.equal((await request('logout', {}, a.cookie)).status, 200);
  assert.equal((await request('orders', {}, a.cookie)).status, 401);
  assert.equal((await request('orders', {}, switched.headers.get('set-cookie').split(';')[0])).status, 200);
});

test('plain order requests look up dishes without Gemini or premature checkout', async () => {
  const h = await user('veg');
  const before = prompts.length;
  const samosa = await turn(h, null, 'order samosa');
  const three = await turn(h, null, 'Suggest three spicy dishes');
  assert.equal(three.recommendations.length, 3);
  for (const message of ['what kind of dishes available ?', 'kuch spicy suggest kro', 'show me sweet things']) {
    const result = await turn(h, null, message);
    assert.equal(result.tokens, 0);
    assert.ok(new Set(result.recommendations.map(d => d.restaurant_id)).size >= 3);
    if (message.includes('spicy')) assert.ok(result.recommendations.every(d => d.spice_level >= 3));
    if (message.includes('sweet')) assert.equal(result.trace[0].input.cuisine, 'Desserts');
  }
  for (const message of ['Suggest under 300 dishes', 'Show me dishes under ₹300']) {
    const budget = await turn(h, null, message);
    assert.ok(budget.recommendations.length);
    assert.ok(budget.recommendations.every(d => d.price <= 300));
    assert.equal(budget.tokens, 0);
    assert.deepEqual(budget.trace.map(t => t.tool), ['search_restaurants']);
  }
  assert.match(samosa.reply, /No matches for "samosa"/);
  assert.deepEqual(samosa.recommendations, []);
  const dosa = await turn(h, samosa, 'Order a dosa');
  assert.ok(dosa.recommendations.length);
  assert.ok(dosa.recommendations.every(d => /dosa/i.test(d.name)));
  for (const message of ['order dosa under 200', 'Order dose under 200']) {
    const capped = await turn(h, null, message);
    assert.deepEqual(capped.recommendations, []);
    assert.equal(capped.trace.at(-1).input.query, 'dosa');
    assert.equal(capped.trace.at(-1).input.max_price, 200);
    assert.match(capped.reply, /No matches for "dosa".*\u20b9200/);
  }
  const meal = await turn(h, null, 'Get me a light Jain lunch');
  assert.ok(meal.recommendations.length);
  assert.equal(meal.trace.at(-1).input.constraints.diet, 'jain');
  assert.equal(meal.trace.at(-1).input.query, undefined);
  assert.match(meal.reply, /portion sizes/);
  const dinner = await turn(h, null, 'Suggest a vegetarian dinner');
  assert.ok(dinner.recommendations.length);
  assert.equal(dinner.trace.at(-1).input.constraints.diet, 'veg');
  assert.equal(prompts.length, before);
  assert.deepEqual((await (await fetch(origin + '/api/cart', { headers: h })).json()).items, []);
});

test('nearby lists distinct restaurants by distance then opens just the chosen menu', async () => {
  const h = await user('veg');
  const list = await turn(h, null, 'Browse menu');
  assert.equal(list.sort, 'distance');
  assert.deepEqual(list.recommendations, []);
  assert.ok(list.restaurants.length > 2);
  assert.equal(new Set(list.restaurants.map(r => r.restaurant_id)).size, list.restaurants.length);
  list.restaurants.forEach((r,i) => {
    assert.ok(r.name && r.cuisine && r.distance_km >= 0);
    if (i) assert.ok(r.distance_km >= list.restaurants[i-1].distance_km);
  });
  const r = list.restaurants[1];
  const menu = await turn(h, list, 'Show menu ' + r.restaurant_id);
  assert.ok(menu.recommendations.length);
  assert.ok(menu.recommendations.every(d => d.restaurant === r.name && d.restaurant_id === r.restaurant_id));
  assert.equal(menu.trace[0].input.safe_only, true);
  const last = menu.recommendations.length;
  const added = await turn(h, menu, 'Add option ' + last);
  assert.equal(added.trace.at(-1).input.dish_id, menu.recommendations[last-1].dish_id);
});

test('a request for Sweet Corner item 23 never silently replaces Desi Cafe item 17', async () => {
  const h = await user('veg');
  const cart = async () => (await fetch(origin + '/api/cart', { headers: h })).json();
  const first = await turn(h, null, 'Show menu R085');
  const idli = first.recommendations[22];
  assert.equal(idli.name, 'Idli Sambar (Combo)');
  assert.equal(idli.dish_id, 'D2125');
  const nearby = await turn(h, first, 'Browse menu');
  const second = await turn(h, nearby, 'Show menu R055');
  const custard = second.recommendations[16];
  assert.equal(custard.name, 'Fruit Custard (Regular)');
  const added = await turn(h, second, 'Add option 17');
  const before = await cart();
  assert.equal(before.total, 100);
  const calls = prompts.length;
  const ask = await turn(h, added, 'add 23th item( idli sambar (combo))');
  assert.equal(ask.switchPending, true);
  assert.match(ask.reply, /Fruit Custard.*Desi Cafe 55.*100.*Idli Sambar.*Sweet Corner 85.*272/);
  assert.deepEqual(ask.trace.map(t => t.tool), ['view_cart']);
  const repeated = await turn(h, ask, '23rd item');
  assert.equal(repeated.reply, ask.reply);
  assert.deepEqual(await cart(), before);
  const keep = await turn(h, repeated, 'Keep my cart');
  assert.equal(keep.switchPending, false);
  assert.deepEqual(await cart(), before);
  const clarify = await turn(h, keep, 'add 99th item');
  const retry = await turn(h, clarify, '23rd item');
  assert.equal(retry.switchPending, true);
  const switched = await turn(h, retry, 'Yes, switch restaurants');
  assert.equal(prompts.length, calls);
  assert.deepEqual(switched.trace.map(t => t.tool), ['view_cart', 'add_to_cart']);
  assert.equal(switched.trace[1].input.replace_cart, true);
  const after = await cart();
  assert.equal(after.restaurant_id, 'R085');
  assert.deepEqual(after.items.map(i => i.dish_id), [idli.dish_id]);
  assert.equal(after.total, idli.price);
});

test('Hyderabad paneer refinement, spelling, quantity and numbered checkout use the displayed list', async () => {
  const h = await user('veg', 'Hyderabad');
  const affordable = await turn(h, null, 'Order dose under \u20b9200');
  assert.ok(affordable.recommendations.length);
  assert.ok(affordable.recommendations.every(d => /dosa/i.test(d.name) && d.price <= 200));
  assert.match(affordable.reply, /I understood that as "dosa"/);
  const pair = await turn(h, null, 'Order two dosas below Rs. 300');
  assert.deepEqual(pair.recommendations, []);
  const before = prompts.length;
  const spicy = await turn(h, null, 'order spicy paneer');
  assert.equal(spicy.trace[0].input.query, 'paneer');
  assert.equal(spicy.trace[0].input.min_spice, 3);
  assert.ok(spicy.recommendations.every(d => d.spice_level >= 3));
  const broad = await turn(h, spicy, 'order paneer');
  assert.ok(broad.recommendations.length >= 5);
  const just = await turn(h, broad, 'i want just paneer');
  assert.match(just.reply, /just paneer.*preparation/);
  assert.equal(just.reply.split('?').length, 2);
  const preparation = await turn(h, just, 'tikka salad');
  assert.equal(preparation.trace[0].input.query, 'paneer tikka salad');
  assert.ok(preparation.recommendations.length);
  const exact = await turn(h, preparation, 'order panneer tikka salad two');
  assert.equal(exact.servingCount, 2);
  assert.equal(exact.trace[0].input.query, 'paneer tikka salad');
  assert.ok(exact.recommendations.length >= 5);
  const preview = await turn(h, exact, 'place order for 5th item');
  assert.equal(preview.checkout.stage, 'confirm');
  assert.equal(preview.checkout.preview.items[0].dish_id, exact.recommendations[4].dish_id);
  assert.equal(preview.checkout.preview.items[0].quantity, 2);
  assert.ok(!preview.trace.some(t => t.tool === 'place_order'));
  assert.equal(prompts.length, before);
});

test('preferences cross chats for the owner only and cannot authorize operations', async () => {
  const h = await user('veg');
  const other = await user('veg');
  const before = prompts.length;
  await turn(h, null, 'I prefer paneer tikka');
  const result = await turn(h, null, 'What do I usually like?');
  assert.match(result.reply, /paneer tikka/);
  assert.doesNotMatch((await turn(other, null, 'What do I usually like?')).reply, /paneer/);
  await turn(h, null, 'I dislike paneer tikka');
  assert.doesNotMatch((await turn(h, null, 'What do I usually like?')).reply, /paneer/);
  assert.match((await turn(h, null, 'my usual')).reply, /no delivered orders/);
  assert.equal(prompts.length, before);
});

test('opt-in stream emits real tool progress before the validated reply', async () => {
  const h = await user('veg');
  const res = await chat({ ...h, Accept: 'application/x-ndjson' }, { message: 'order dosa' });
  assert.match(res.headers.get('content-type'), /ndjson/);
  const events = (await res.text()).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(events.slice(0,-1), [{ tool: 'view_cart' }, { tool: 'search_restaurants' }]);
  assert.equal(events.at(-1).status, 200);
  assert.ok(events.at(-1).result.recommendations.length > 0);
});

test('Hinglish dish choice and quantity edits do not imply consent', async () => {
  const h = await user('veg');
  const before = prompts.length;
  const options = await turn(h, null, 'mujhe do masala dosa chahiye');
  assert.equal(options.servingCount, 2);
  assert.match(options.reply, /Kaunsa option/);
  const add = await turn(h, options, 'option 1 add kar do');
  assert.match(add.reply, /2 x .*order place nahi hua/);
  const edit = await turn(h, add, 'isko ek kar do');
  assert.match(edit.reply, /1 x /);
  assert.equal(prompts.length, before);
  assert.ok(!edit.trace.some(t => t.tool === 'place_order'));
});

test('ambiguous health and quantity follow-ups only search after one focused question', async () => {
  const h = await user('veg');
  const before = prompts.length;
  const clarify = await turn(h, null, 'i want to eat some healthy dish');
  assert.match(clarify.reply, /no verified nutrition facts/);
  assert.equal(clarify.reply.split('?').length, 2);
  const food = await turn(h, clarify, 'something steamed');
  assert.equal(food.trace[0].input.query, 'idli');
  const quantity = await turn(h, food, 'order 0 dosa');
  assert.match(quantity.reply, /How many servings/);
  const selected = await turn(h, quantity, 'two');
  assert.equal(selected.servingCount, 2);
  assert.equal(selected.trace[0].input.query, 'dosa');
  assert.deepEqual((await (await fetch(origin + '/api/cart', { headers: h })).json()).items, []);
  assert.equal(prompts.length, before);
});

test('a named allergen conflict explains why before proposing any substitute', async () => {
  const h = await user('nonveg', 'Bengaluru', ['egg']);
  const before = prompts.length;
  const reply = await turn(h, null, 'egg fried rice please');
  assert.match(reply.reply, /allergen restrictions exclude egg/);
  assert.equal(reply.reply.split('?').length, 2);
  assert.deepEqual(reply.recommendations, []);
  assert.equal(prompts.length, before);
  assert.deepEqual((await (await fetch(origin + '/api/cart', { headers: h })).json()).items, []);
});

test('Delhi food suggestions match dishes and only a complete venue name opens its menu', async () => {
  const signup = await fetch(backend + '/api/auth/signup', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'dishes@example.com', password: 'isolated-test-only', city: 'Delhi', diet: 'nonveg' }),
  });
  assert.equal(signup.status, 201);
  const h = { Authorization: 'Bearer ' + (await signup.json()).token };
  const result = await turn(h, null, 'suggest good biryani');
  assert.equal(result.tokens, 0);
  assert.equal(result.trace[0].input.query, 'biryani');
  assert.deepEqual(result.recommendations, []);
  assert.match(result.reply, /No matches.*biryani/i);
  const partial = await turn(h, result, 'Browse menu for Biryani Express');
  assert.ok(partial.recommendations.every(d => /biryani express/i.test(d.name)));
  const exact = await turn(h, partial, 'show menu for BIRYANI EXPRESS 93');
  assert.equal(exact.trace.at(-1).tool, 'get_menu');
  assert.ok(exact.recommendations.some(d => !/biryani/i.test(d.name)));
  assert.ok(exact.recommendations.every(d => d.restaurant_id === 'R093'));
  propose = () => [{ functionCall: { name: 'get_menu', args: { restaurant_id: 'R093' } } }];
  const invented = await turn(h, null, 'can you look up Biryani Express?');
  assert.deepEqual(invented.recommendations, []);
  const moved = await fetch(backend + '/api/profile', {
    method: 'PATCH', headers: { ...h, 'Content-Type': 'application/json' },
    body: JSON.stringify({ city: 'Mumbai' }),
  });
  assert.equal(moved.status, 200);
  const available = await turn(h, null, 'suggest good biryani');
  assert.ok(available.recommendations.length > 0);
  assert.ok(available.recommendations.every(d => /biryani/i.test(d.name)));
});

test('add one more waits for a cart selection before writing', async () => {
  const h = await user('veg');
  const menu = await turn(h, null, 'Show menu R019');
  const first = await turn(h, menu, 'Add D0455');
  const both = await turn(h, first, 'Add D0452');
  const cart = async () => (await fetch(origin + '/api/cart', { headers: h })).json();
  const before = await cart();
  const ask = await turn(h, both, 'add one more');
  assert.match(ask.reply, /Which dish should I add one more of\?/);
  assert.deepEqual(ask.trace.map(t => t.tool), ['view_cart']);
  assert.deepEqual(await cart(), before);
  await turn(h, ask, 'second');
  const quantities = Object.fromEntries((await cart()).items.map(i => [i.dish_id, i.quantity]));
  assert.deepEqual(quantities, { D0452: 1, D0455: 2 });
});

test('menu follow-ups use live cart at checkout, disarm approval and preserve exact dish choices', async () => {
  const h = await user('veg');
  const menu = await turn(h, null, 'Show menu R019');
  const rice = menu.recommendations.filter(d => d.name === 'Schezwan Fried Rice');
  assert.deepEqual(rice.map(d => d.dish_id).sort(), ['D0452', 'D0453', 'D0455']);
  assert.ok(rice.every(d => d.spice_level && typeof d.rating === 'number'));
  const added = await turn(h, menu, 'Add D0455');
  const cart = async () => (await fetch(origin + '/api/cart', { headers: h })).json();
  const before = await cart();
  assert.equal(before.restaurant_name, 'Royal Co 19');
  const other = await turn(h, added, 'Show menu R055');
  const review = await turn(h, other, 'checkout');
  assert.equal(review.checkout.stage, 'confirm');
  propose = () => [{ functionCall: { name: 'interpret', args: { intent: 'menu', target: 'current' } } }];
  const result = await turn(h, review, 'okay show the menu for this restro');
  assert.equal(result.tokens, 15);
  assert.match(result.reply, /Checkout paused/);
  assert.deepEqual(result.trace.map(t => t.tool), ['get_menu']);
  assert.equal(result.trace[0].input.restaurant_id, 'R019');
  assert.equal(result.trace[0].input.safe_only, true);
  assert.deepEqual(result.recommendations, menu.recommendations);
  const stale = await turn(h, result, 'yes');
  assert.equal(stale.checkout.stage, 'invalid');
  assert.deepEqual(await cart(), before);
  const again = await turn(h, stale, 'checkout');
  const indirect = await turn(h, again, 'Any more choices from the kitchen making my food?');
  assert.equal(indirect.trace[0].input.restaurant_id, 'R019');
  propose = () => [{ functionCall: { name: 'interpret', args: { intent: 'menu', target: 'named', name: 'Desi Cafe 55' } } }];
  const named = await turn(h, indirect, 'show the menu for Desi Cafe 55');
  assert.equal(named.trace.at(-1).input.restaurant_id, 'R055');
  propose = () => [{ functionCall: { name: 'place_order', args: {} } }];
  const fallback = await turn(h, named, 'iss restro ka menu dikhao');
  assert.equal(fallback.trace[0].input.restaurant_id, 'R055');
  assert.deepEqual(await cart(), before);
  const fresh = await turn(h, null, 'show the menu for this restro');
  assert.equal(fresh.trace[0].input.restaurant_id, 'R019');
  const preview = await turn(h, fresh, 'checkout');
  propose = () => [{ functionCall: { name: 'interpret', args: { intent: 'spicy', target: 'none' } } }];
  const spicy = await turn(h, preview, 'Actually, how about something with a kick?');
  assert.ok(spicy.recommendations.length && spicy.recommendations.every(d => d.spice_level >= 3));
  assert.deepEqual(await cart(), before);
  propose = () => [{ functionCall: { name: 'interpret', args: { intent: 'menu', target: 'current' } } }];
  const ambiguous = await turn(h, spicy, 'what else do they have?');
  assert.match(ambiguous.reply, /Which restaurant/);
  assert.deepEqual(ambiguous.trace, []);
});
