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
    assert.equal(res.status, 200);
    return res.json();
  }
  const { token } = await post(backend + '/api/eval/token',
    { diet: 'veg', city: 'Bengaluru', budget: 5000, allergens: [] });
  const { id } = await (await fetch(backend + '/api/profile', {
    headers: { Authorization: 'Bearer ' + token },
  })).json();
  const add = () => post(backend + '/api/cart/items', { dish_id: 'D0001', quantity: 1 }, token);
  const chat = (message, prior) => post(origin + '/api/chat', {
    message, version: prior?.version, conversation_id: prior?.conversation_id,
  }, token);
  const cart = await add();
  const placed = await chat('yes', await chat('checkout'));
  await add();
  const prompt = await chat('checkout');
  assert.equal(prompt.checkout.stage, 'choice');
  const preview = await chat('update existing order', prompt);
  assert.equal(preview.checkout.preview.total, 2 * cart.total);
  assert.equal((await snapshot(db, id)).orders[0].totalAmount, cart.total);
  const result = await chat('yes', preview);
  assert.equal(result.checkout.order_id, placed.checkout.order_id);
  const data = await snapshot(db, id);
  assert.equal(data.orders.length, 1);
  assert.equal(data.orders[0].items[0].quantity, 2);
  assert.equal(data.orders[0].totalAmount, 2 * cart.total);
  assert.deepEqual(data.cart?.items ?? {}, {});
});
