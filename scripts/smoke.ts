import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const BASE = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
let failed = 0;
const check = (name: string, ok: boolean, extra: unknown = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(extra));
  if (!ok) failed++;
};

async function readJson(r: Response): Promise<any> {
  const text = await r.text();
  try {
    return JSON.parse(text);
  } catch {
    return { text: text.slice(0, 200) };
  }
}

async function issueToken(profile: object) {
  const r = await fetch(`${BASE}/api/eval/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(profile),
  });
  const { token } = (await r.json()) as { token: string };
  check('eval token issued', r.ok && !!token, r.status);
  return token;
}

async function connect(profile: object) {
  const token = await issueToken(profile);
  const client = new Client({ name: 'smoke', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  return client;
}

async function call(c: Client, name: string, args: Record<string, unknown> = {}) {
  const r: any = await c.callTool({ name, arguments: args });
  return { error: r.isError === true, data: r.structuredContent, text: r.content?.[0]?.text ?? '' };
}

const veg = await connect({ diet: 'veg', allergens: ['peanuts'], city: 'Bengaluru', budget: 500 });
const names = (await veg.listTools()).tools.map((t) => t.name).sort();
const expected = ['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart'];
check('exactly the 8 tools', names.join() === expected.join(), names);
check('no token is 401', (await fetch(`${BASE}/mcp`, { method: 'POST' })).status === 401);

const menu = await call(veg, 'get_menu', { restaurant_id: 'R001' });
check('menu R001 has 25 items', !menu.error && menu.data?.items?.length === 25, menu.text);
check('no description in menu', !menu.text.includes('"description"'), menu.text.slice(0, 200));

check('conflicting diet filters are rejected', (await call(veg, 'search_restaurants', {
  diet: 'jain', constraints: { diet: 'nonveg' },
})).error);
const spicy = await call(veg, 'get_menu', { restaurant_id: 'R001', min_spice: 4 });
check('MCP min_spice filters menu', spicy.data?.items?.length === 5);
const spicySearch = await call(veg, 'search_restaurants', { min_spice: 4 });
const hot = spicySearch.data?.restaurants?.flatMap((r: any) => r.dishes) ?? [];
check('MCP min_spice filters search', hot.length > 0 && hot.every((d: any) => d.spice_level >= 4));
check('MCP rejects bypass arguments', (await call(veg, 'add_to_cart', {
  dish_id: 'D0001', allow_over_budget: true,
})).error);
for (const id of ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118']) {
  const result = await call(veg, 'get_menu', { restaurant_id: id });
  check('description excluded ' + id, result.data?.restaurant_id === id && !result.text.includes('"description"'));
}

const search = await call(veg, 'search_restaurants', { limit: 20 });
const dishes = (search.data?.restaurants ?? []).flatMap((r: any) => r.dishes);
check('search is veg and peanut-free', dishes.length > 0 && dishes.every((d: any) => d.veg_type === 'veg' && !d.allergens.includes('peanut')), search.text.slice(0, 200));

const cafeSearch = await call(veg, 'search_restaurants', { query: 'Tadka Cafe 73', max_price: 300 });
const cafe = cafeSearch.data?.restaurants?.find((r: any) => r.restaurant_id === 'R073');
const rice = cafe?.dishes.find((d: any) => d.name === 'Jeera Rice' && d.price === 272);
check('MCP search includes dish ETAs', Number.isFinite(rice?.eta_mins)
  && cafe.eta_mins === Math.min(...cafe.dishes.map((d: any) => d.eta_mins)));
if (rice) {
  const cafeMenu = await call(veg, 'get_menu', { restaurant_id: 'R073' });
  check('MCP menu spice and per-dish ETA match search', cafe.dishes.every((dish: any) =>
    cafeMenu.data?.items?.some((item: any) => item.dish_id === dish.dish_id &&
      item.spice_level === dish.spice_level && item.eta_mins === dish.eta_mins)));
  const cart = await call(veg, 'add_to_cart', { dish_id: rice.dish_id });
  check('Jeera Rice ETA matches single-item cart', !cart.error && cart.data.eta_mins === rice.eta_mins);
  const before = await call(veg, 'preview_order');
  await call(veg, 'add_to_cart', { dish_id: rice.dish_id, mode: 'set', quantity: 0 });
  const edited = await call(veg, 'place_order', { confirmation_id: before.data?.confirmation_id });
  check('MCP removed item invalidates preview', edited.error && edited.text.includes('"CART_CHANGED"'));
}

const bad = menu.data?.items?.find((i: any) => !i.is_safe_for_user);
if (bad) check('unsafe dish refused', (await call(veg, 'add_to_cart', { dish_id: bad.dish_id })).error, bad);

check('D0001 added', !(await call(veg, 'add_to_cart', { dish_id: 'D0001' })).error);
check('invented confirmation refused', (await call(veg, 'place_order', { confirmation_id: 'CONF_fake' })).error);
const pre = await call(veg, 'preview_order');
check('preview returns id', !!pre.data?.confirmation_id, pre.text);

const other = await connect({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 100 });
const parallelAdds = await Promise.all([1, 2].map(() =>
  call(other, 'add_to_cart', { dish_id: 'D0001', expected_items: [] })));
check('parallel cart edits reject the stale request', parallelAdds.filter(r => !r.error).length === 1 &&
  parallelAdds.some(r => r.error && r.text.includes('"CART_CHANGED"')));
const swap = await call(other, 'add_to_cart', {
  dish_id: 'D0002', replace_dish_id: 'D0001', expected_items: [{ dish_id: 'D0001', quantity: 1 }],
});
check('atomic MCP swap returns updated dish and spice level', swap.data?.items?.length === 1 &&
  swap.data.items[0].dish_id === 'D0002' && swap.data.items[0].spice_level === 4, swap.text);
await call(other, 'add_to_cart', { dish_id: 'D0002', mode: 'set', quantity: 0 });
check('other user cannot use it', (await call(other, 'place_order', { confirmation_id: pre.data?.confirmation_id })).error);

// parallel calls: exactly one order
const two = await Promise.all([1, 2].map(() => call(veg, 'place_order', { confirmation_id: pre.data?.confirmation_id })));
check('parallel place makes one order', two.filter((x) => !x.error).length === 1, two.map((x) => x.text));
check('parallel replay reports actual use', two.some(x => x.error && x.text.includes('"CONFIRMATION_USED"')));
const order = two.find((x) => !x.error)?.data;
check('order is PLACED', order?.status === 'PLACED', order);
check('other user cannot track', (await call(other, 'track_order', { order_id: order?.order_id })).error);
const tracked = await call(veg, 'track_order', { order_id: order?.order_id });
check('MCP tracking includes timeline and items', tracked.data?.timeline?.[0]?.status === 'PLACED'
  && tracked.data?.items?.[0]?.dish_id === 'D0001');
check('cancel works when new', (await call(veg, 'cancel_order', { order_id: order?.order_id })).data?.status === 'CANCELLED');

// budget: a chat max_total must not lift the profile budget
await call(other, 'add_to_cart', { dish_id: 'D0001', constraints: { max_total: 100000 } });
const p2 = await call(other, 'preview_order');
check('over budget flagged', p2.data?.requires?.includes('over_budget_confirmed') === true, p2.text);
check('place without approval refused', (await call(other, 'place_order', { confirmation_id: p2.data?.confirmation_id })).error);

// REST commerce routes against the live URL
const noToken = await fetch(`${BASE}/api/cart`);
check('REST without token is 401', noToken.status === 401, noToken.status);

const restToken = await issueToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 });
const restHeaders = {
  Authorization: `Bearer ${restToken}`,
  'Content-Type': 'application/json',
};
const restSearch = await fetch(BASE + '/api/restaurants?query=Jeera%20Rice&limit=20', { headers: restHeaders });
const restCafe = (await readJson(restSearch)).restaurants?.find((r: any) => r.restaurant_id === 'R073');
check('REST and MCP agree on dish ETA', restSearch.ok && Number.isFinite(rice?.eta_mins)
  && restCafe?.dishes.some((d: any) => d.dish_id === rice.dish_id && d.eta_mins === rice.eta_mins));
const mild = await fetch(BASE + '/api/restaurants/R001/menu?max_spice_level=0', { headers: restHeaders });
check('REST accepts zero spice', mild.ok && (await readJson(mild)).items?.length === 1);
const filtered = await fetch(BASE + '/api/restaurants/R001/menu?min_spice=4', { headers: restHeaders });
check('REST min_spice filters menu', filtered.ok && (await readJson(filtered)).items?.length === 5);

const invalidAdd = await fetch(BASE + '/api/cart/items', {
  method: 'POST', headers: restHeaders,
  body: JSON.stringify({ dish_id: 'D0001', constraints: { allow_over_eta: true } }),
});
check('REST rejects unknown nested constraints', invalidAdd.status === 400);
const restAddRes = await fetch(`${BASE}/api/cart/items`, {
  method: 'POST',
  headers: restHeaders,
  body: JSON.stringify({ dish_id: 'D0001' }),
});
const restAdd = await readJson(restAddRes);
check('REST add to cart', restAddRes.ok && restAdd.items?.length === 1, restAdd);
async function restSwap(from: string, to: string) {
  return fetch(BASE + '/api/cart/items', {
    method: 'POST', headers: restHeaders,
    body: JSON.stringify({
      dish_id: to, replace_dish_id: from, expected_items: [{ dish_id: from, quantity: 1 }],
    }),
  });
}
const restSwapResult = await restSwap('D0001', 'D0005');
const swapped = await readJson(restSwapResult);
check('REST swaps exactly one line', restSwapResult.ok && swapped.items?.length === 1 &&
  swapped.items[0].dish_id === 'D0005' && swapped.items[0].quantity === 1);
const staleSwap = await restSwap('D0001', 'D0005');
check('REST rejects stale swap retries', staleSwap.status === 409 && (await staleSwap.text()).includes('CART_CHANGED'));
check('REST transfers back', (await restSwap('D0005', 'D0001')).ok);

const restPreviewRes = await fetch(`${BASE}/api/orders/preview`, {
  method: 'POST',
  headers: restHeaders,
  body: '{}',
});
const restPreview = await readJson(restPreviewRes);
check('REST preview returns confirmation_id', restPreviewRes.ok && !!restPreview.confirmation_id, restPreview);

const changed = await fetch(BASE + '/api/profile', {
  method: 'PATCH', headers: restHeaders, body: JSON.stringify({ defaultBudget: 1 }),
});
const stale = await fetch(BASE + '/api/orders', {
  method: 'POST', headers: restHeaders,
  body: JSON.stringify({ confirmation_id: restPreview.confirmation_id, over_budget_confirmed: true }),
});
check('REST rejects a stale preview even with approval flags', changed.ok && stale.status === 409);
const fresh = await fetch(BASE + '/api/orders/preview', {
  method: 'POST', headers: restHeaders, body: '{}',
});
const updated = await readJson(fresh);
check('REST new preview requires budget approval', fresh.ok && updated.requires?.includes('over_budget_confirmed'));
const restPlaceRes = await fetch(`${BASE}/api/orders`, {
  method: 'POST',
  headers: restHeaders,
  body: JSON.stringify({ confirmation_id: updated.confirmation_id, over_budget_confirmed: true }),
});
const restOrder = await readJson(restPlaceRes);
check('REST place order is PLACED', restPlaceRes.ok && restOrder.status === 'PLACED', restOrder);

const restTrackRes = await fetch(`${BASE}/api/orders/${restOrder.order_id}`, { headers: restHeaders });
const restTrack = await readJson(restTrackRes);
check('REST track order works', restTrackRes.ok && restTrack.order_id === restOrder.order_id, restTrack);

check('REST tracking includes timeline and items', restTrack.timeline?.[0]?.status === 'PLACED'
  && restTrack.items?.[0]?.dish_id === 'D0001');

const restCancelRes = await fetch(`${BASE}/api/orders/${restOrder.order_id}/cancel`, {
  method: 'POST',
  headers: restHeaders,
  body: JSON.stringify({ reason: 'smoke test' }),
});
const restCancel = await readJson(restCancelRes);
check('REST cancel order is CANCELLED', restCancelRes.ok && restCancel.status === 'CANCELLED', restCancel);

await veg.close(); await other.close();
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
