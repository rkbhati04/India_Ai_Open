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
    assert.equal(res.status, path.endsWith('/api/conversations') ? 201 : 200);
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
  const chats = backend + '/api/conversations';
  const saved = await post(chats, { title: 'Preferences' }, token);
  const patch = await fetch(chats + '/' + saved.id, {
    method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: 0, turn: { user: 'I like paneer tikka', assistant: 'I like chicken' }, state: {} }),
  });
  assert.equal(patch.status, 200);
  assert.deepEqual((await post(chats + '/preferences', { query: 'what do I like' }, token)).foods, ['paneer tikka']);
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
  // Move only the disposable fixture past delivery.
  await db.query("update orders set data=jsonb_set(data,'{createdAt}',to_jsonb($1::text)) where user_id=$2",
    [new Date(Date.now() - 600000).toISOString(), id]);
  const usual = await chat('my usual');
  assert.equal(usual.recommendations[0].dish_id, 'D0001');
  assert.ok(usual.trace.every(t => t.tool === 'get_menu'));
  assert.deepEqual((await snapshot(db, id)).cart?.items ?? {}, {});
});
