import test from 'node:test';
import assert from 'node:assert/strict';
import { start, snapshot } from '../evals/local.mjs';
import { instrument } from '../evals/provider.mjs';

test('a confirmed change persists one order in isolated PostgreSQL', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  instrument(false);
  const { db, backend, origin, close } = await start();
  t.after(close);
  async function post(path, body, token) {
    const res = await fetch(path, { method: 'POST', headers: {
      'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }),
    }, body: JSON.stringify(body) });
    assert.equal(res.status, path.endsWith('/api/conversations') || path.endsWith('/auth/signup') ? 201 : 200);
    return res.json();
  }
  // The guest and saved cart must move together or both survive a DB rejection.
  const profile = { city: 'Bengaluru', diet: 'veg', allergens: [] };
  const guest = await post(backend + '/api/auth/guest', profile);
  const owner = await post(backend + '/api/auth/signup', {
    ...profile, email: 'cart@example.com', password: 'cart fixture only',
  });
  const guestCart = await post(backend + '/api/cart/items', { dish_id: 'D0001', quantity: 2 }, guest.token);
  await post(backend + '/api/cart/items', { dish_id: 'D0001', quantity: 1 }, owner.token);
  const claim = () => fetch(backend + '/api/cart/claim', {
    method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json',
      Authorization: 'Bearer ' + owner.token, 'X-Guest-Token': guest.token },
  });
  const readCart = async token => (await fetch(backend + '/api/cart?include_city=true', {
    headers: { Authorization: 'Bearer ' + token },
  })).json();
  const available = open => db.query(
    "update restaurants set data=jsonb_set(data,'{is_open}',to_jsonb($1::boolean)) where id=$2",
    [open, guestCart.restaurant_id]);
  await available(false);
  assert.equal((await (await claim()).json()).code, 'RESTAURANT_CLOSED');
  assert.equal((await readCart(guest.token)).items[0].quantity, 2);
  assert.equal((await readCart(owner.token)).items[0].quantity, 1);
  await available(true);
  assert.equal((await (await claim()).json()).restored, true);
  assert.equal((await (await claim()).json()).restored, false);
  assert.deepEqual((await readCart(guest.token)).items, []);
  assert.equal((await readCart(owner.token)).items[0].quantity, 3);

  // A cross-city restore must change the address and replace the cart together.
  const chennai = await post(backend + '/api/auth/guest', { ...profile, city: 'Chennai' });
  await post(backend + '/api/cart/items', { dish_id: 'D0126', quantity: 1 }, chennai.token);
  const move = async body => (await fetch(backend + '/api/cart/claim', {
    method: 'POST', headers: { 'Content-Type': 'application/json',
      Authorization: 'Bearer ' + owner.token, 'X-Guest-Token': chennai.token },
    body: JSON.stringify(body),
  })).json();
  const accountProfile = async () => (await fetch(backend + '/api/profile', {
    headers: { Authorization: 'Bearer ' + owner.token },
  })).json();
  const originalProfile = await accountProfile();
  const delivery = { city: 'Chennai', address: '42 Beach Road, Chennai' };
  assert.equal((await move({ replace: true })).code, 'CITY_MISMATCH');
  assert.equal((await move({ replace: true, delivery: { ...delivery, city: 'Delhi' } })).code, 'CITY_MISMATCH');
  assert.equal((await move({ delivery })).code, 'DIFFERENT_RESTAURANT');
  assert.deepEqual(await accountProfile(), originalProfile);
  assert.equal((await readCart(owner.token)).items[0].quantity, 3);
  assert.equal((await readCart(chennai.token)).restaurant_city, 'Chennai');
  const moves = await Promise.all([1,2].map(() => move({ delivery, replace: true })));
  assert.deepEqual(moves.map(r => r.restored).sort(), [false, true]);
  assert.equal((await move({ delivery: { ...delivery, city: 'Delhi' } })).restored, false);
  assert.deepEqual(await accountProfile(), { ...originalProfile, ...delivery });
  assert.deepEqual((await readCart(chennai.token)).items, []);
  assert.equal((await readCart(owner.token)).items[0].dish_id, 'D0126');
  const { token } = await post(backend + '/api/eval/token',
    { diet: 'veg', city: 'Bengaluru', budget: 5000, allergens: [] });
  const { id } = await (await fetch(backend + '/api/profile', {
    headers: { Authorization: 'Bearer ' + token },
  })).json();
  const add = () => post(backend + '/api/cart/items', { dish_id: 'D0001', quantity: 1 }, token);
  const chat = (message, prior) => post(origin + '/api/chat', {
    message, version: prior?.version, conversation_id: prior?.conversation_id,
  }, token);
  const chats = backend + '/api/conversations';
  const saved = await post(chats, { title: 'Preferences' }, token);
  const patch = await fetch(chats + '/' + saved.id, {
    method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: 0, turn: { user: 'I like paneer tikka', assistant: 'I like chicken' }, state: {} }),
  });
  assert.equal(patch.status, 200);
  assert.deepEqual((await post(chats + '/preferences', { query: 'what do I like' }, token)).foods, ['paneer tikka']);
  const cart = await add();
  const stale = await chat('checkout');
  const setOpen = open => db.query(
    "update restaurants set data=jsonb_set(data,'{is_open}',to_jsonb($1::boolean)) where id=$2",
    [open, cart.restaurant_id]);
  await setOpen(false);
  const rejected = await chat('yes', stale);
  assert.equal(rejected.checkout.stage, 'invalid');
  assert.match(rejected.reply, /closed.*another open restaurant/i);
  const stillPending = await snapshot(db, id);
  assert.equal(stillPending.orders.length, 0);
  assert.equal(stillPending.cart.items.D0001, 1);
  assert.equal(stillPending.confirmations[0].used, false);
  await setOpen(true);
  const shift = hours => db.query(
    "update restaurants set data=jsonb_set(data,'{open_hours}',to_jsonb($1::text)) where id=$2",
    [hours, cart.restaurant_id]);
  const pending = await chat('checkout');
  await shift('10:00-19:00');
  const afterHours = [await chat('yes', pending), await chat('checkout')];
  for (const result of afterHours) assert.match(result.reply, /closed.*another open restaurant/i);
  assert.equal((await snapshot(db, id)).orders.length, 0);
  await shift('10:00-23:00');
  const placed = await chat('yes', await chat('checkout'));
  await add();
  const prompt = await chat('checkout');
  assert.equal(prompt.checkout.stage, 'choice');
  const preview = await chat('update existing order', prompt);
  assert.equal(preview.checkout.preview.total, 2 * cart.total);
  assert.equal((await snapshot(db, id)).orders[0].totalAmount, cart.total);
  await setOpen(false);
  const refusedChange = await chat('yes', preview);
  assert.equal(refusedChange.checkout.stage, 'invalid');
  const originalOrder = await snapshot(db, id);
  assert.equal(originalOrder.orders[0].totalAmount, cart.total);
  assert.equal(originalOrder.cart.items.D0001, 1);
  const refusedPreview = await chat('checkout');
  assert.equal(refusedPreview.checkout.stage, 'invalid');
  const refusedAdd = await fetch(backend + '/api/cart/items', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ dish_id: 'D0001', quantity: 1 }),
  });
  assert.equal(refusedAdd.status, 400);
  assert.equal((await refusedAdd.json()).code, 'RESTAURANT_CLOSED');
  await setOpen(true);
  const fresh = await chat('update existing order', await chat('checkout'));
  const result = await chat('yes', fresh);
  assert.equal(result.checkout.order_id, placed.checkout.order_id);
  const data = await snapshot(db, id);
  assert.equal(data.orders.length, 1);
  assert.equal(data.orders[0].items[0].quantity, 2);
  assert.equal(data.orders[0].totalAmount, 2 * cart.total);
  assert.deepEqual(data.cart?.items ?? {}, {});
  const beforeDelivery = await chat('kuch spicy suggest kro');
  assert.doesNotMatch(beforeDelivery.reply, /pichhle orders/);
  // Move only the disposable fixture past delivery.
  await db.query("update orders set data=jsonb_set(data,'{createdAt}',to_jsonb($1::text)) where user_id=$2",
    [new Date(Date.now() - 600000).toISOString(), id]);
  const usual = await chat('my usual');
  assert.equal(usual.recommendations[0].dish_id, 'D0001');
  assert.ok(usual.trace.every(t => t.tool === 'get_menu'));
  const spicy = await chat('kuch spicy milega kya ??');
  assert.equal(spicy.recommendations[0].dish_id, 'D0001');
  assert.match(spicy.reply, /pichhle orders/);
  assert.ok(spicy.recommendations.every(d => d.spice_level >= 3));
  assert.ok(new Set(spicy.recommendations.map(d => d.restaurant_id)).size > 1);
  const dessert = await chat('show me sweet things, because I want to eat sweet today.');
  assert.equal(dessert.trace[0].input.cuisine, 'Desserts');
  assert.ok(dessert.recommendations.length && dessert.recommendations.every(d => d.dish_id !== 'D0001'));
  assert.doesNotMatch(dessert.reply, /delivered orders/);
  const cheaper = await chat('suggest something spicy under 300');
  assert.ok(cheaper.recommendations.length && cheaper.recommendations.every(d => d.price <= 300 && d.spice_level >= 3));
  const other = await post(backend + '/api/eval/token',
    { diet: 'veg', city: 'Bengaluru', budget: 5000, allergens: [] });
  const independent = await post(origin + '/api/chat', { message: 'kuch spicy suggest kro' }, other.token);
  assert.deepEqual(independent.recommendations, beforeDelivery.recommendations);
  assert.doesNotMatch(independent.reply, /pichhle orders/);
  assert.deepEqual((await snapshot(db, id)).cart?.items ?? {}, {});
});
