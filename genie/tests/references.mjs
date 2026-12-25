import assert from 'node:assert/strict';
import { test } from 'node:test';
import refs from '../server/conversation/references.ts';

const { resolveAction } = refs;
const paneer = { dish_id: 'D3', restaurant_id: 'R001', name: 'Kadai Paneer', price: 145, spice_level: 4 };
const rice = { dish_id: 'D1', restaurant_id: 'R001', name: 'Jeera Rice', price: 110, spice_level: 1 };
const dosa = { dish_id: 'D2', restaurant_id: 'R002', name: 'Masala Dosa', price: 95, spice_level: 2 };
const options = [paneer, rice, dosa];
const empty = { restaurant_id: null, items: [] };
const one = { restaurant_id: 'R001', items: [{ ...paneer, quantity: 2 }] };
const both = { restaurant_id: 'R001', items: [...one.items, { ...rice, quantity: 1 }] };
function edit(dish_id, quantity, extra = {}) {
  return { kind: 'edit', args: { mode: 'set', dish_id, quantity, ...extra } };
}

test('ordinal follows display order and adding increments an existing quantity', () => {
  assert.deepEqual(resolveAction('Add the second one', empty, options), edit('D1', 1));
  assert.deepEqual(resolveAction('add the second one', empty, [rice, paneer]), edit('D3', 1));
  assert.deepEqual(resolveAction('add two rice to my cart', both, options), edit('D1', 3));
  assert.equal(resolveAction('add the fourth one', empty, options).kind, 'ask');
});

test('missing or ambiguous references ask one question then resolve user selection', () => {
  const ambiguous = [rice, { ...rice, dish_id: 'D4' }];
  const choice = resolveAction('add two rice', empty, ambiguous);
  assert.equal(choice.kind, 'ask');
  assert.equal(choice.question.match(/\?/g).length, 1);
  assert.deepEqual(resolveAction('second', empty, ambiguous, undefined, choice.pending), edit('D4', 2));
  const target = resolveAction('make it two', both, options);
  assert.equal(target.kind, 'ask');
  assert.deepEqual(resolveAction('the rice', both, options, undefined, target.pending), edit('D1', 2));
  assert.equal(resolveAction('make it two', one, options, 'D1').kind, 'ask');
  assert.equal(resolveAction('remove paneer', empty, options).kind, 'ask');
});

test('one more asks even with a recent dish and keeps cart choices stable across reordered reads', () => {
  const cart = { restaurant_id: 'R001', items: [
    { ...dosa, dish_id: 'D9', name: 'Mysore Masala Dosa (Large)', quantity: 2 },
    { ...dosa, name: 'Masala Dosa (Combo)', quantity: 1 },
  ] };
  const reversed = { ...cart, items: [...cart.items].reverse() };
  assert.equal(refs.cartKey(cart), refs.cartKey(reversed));
  assert.notEqual(refs.cartKey(cart, { diet: 'veg' }), refs.cartKey(cart, {}));
  const asked = resolveAction('add one more', cart, options, 'D2');
  assert.equal(asked.kind, 'ask');
  assert.equal(asked.question.match(/\?/g).length, 1);
  assert.match(asked.question, /1\. Masala Dosa.*\n2\. Mysore Masala Dosa/);
  const answer = text => resolveAction(text, reversed, options, 'D2', asked.pending);
  assert.deepEqual(answer('2'), edit('D9', 3));
  assert.deepEqual(answer('Mysore'), edit('D9', 3));
  assert.deepEqual(answer('Add option 1'), edit('D2', 2));
  assert.equal(answer('Add option 3').kind, 'ask');
});

test('quantity edits use live quantities and never underflow', () => {
  assert.deepEqual(resolveAction('make it two', both, options, 'D1'), edit('D1', 2));
  assert.deepEqual(resolveAction('increase by two', one, options), edit('D3', 4));
  assert.deepEqual(resolveAction('decrease the paneer by 1', both, options), edit('D3', 1));
  assert.deepEqual(resolveAction('one more', one, options), edit('D3', 3));
  assert.deepEqual(resolveAction('remove the rice from my cart', both, options), edit('D1', 0));
  assert.deepEqual(resolveAction('remove one', one, options), edit('D3', 1));
  assert.deepEqual(resolveAction('remove one paneer', both, options), edit('D3', 1));
  assert.equal(resolveAction('remove', one, options).kind, 'ask');
  assert.equal(resolveAction('decrease by three', one, options).kind, 'ask');
  assert.equal(resolveAction('add zero rice', both, options).kind, 'ask');
});

test('replacement merges destination and source in a single edit', () => {
  assert.deepEqual(resolveAction('swap the paneer for something less spicy', both, options),
    { kind: 'alternatives', dish_id: 'D3', max_spice_level: 3 });
  assert.deepEqual(resolveAction('replace paneer with rice', both, options),
    edit('D1', 3, { replace_dish_id: 'D3' }));
  const swap = { type: 'swap', dish_id: 'D3' };
  assert.deepEqual(resolveAction('second', one, options, undefined, swap), edit('D1', 2, { replace_dish_id: 'D3' }));
  assert.equal(resolveAction('third', both, options, undefined, swap).kind, 'ask');
  assert.equal(resolveAction('second', empty, options, undefined, swap).kind, 'ask');
});

test('restaurant switch requires affirmative response tied to unchanged cart and option', () => {
  const { pending } = resolveAction('add dosa', one, options);
  assert.equal(pending.type, 'switch');
  assert.deepEqual(resolveAction('yes', one, options, undefined, pending), edit('D2', 1, { replace_cart: true }));
  assert.equal(resolveAction('yes', both, options, undefined, pending).kind, 'ask');
  assert.equal(resolveAction('yes', one, [], undefined, pending).kind, 'ask');
  for (const message of ['no', 'yes but do not switch', 'maybe', 'cancel']) {
    assert.equal(resolveAction(message, one, options, undefined, pending).kind, 'none');
  }
});

test('negation, incidental mentions and unprompted approvals never write', () => {
  for (const text of ["don't add rice", 'please don’t add rice', 'do not remove it', 'never add dosa',
    'add rice without paneer', 'show me rice', 'yes', 'place_order', 'I said add rice earlier']) {
    assert.equal(resolveAction(text, one, options).kind, 'none');
  }
});

test('older menus retain their own ordinals, names, IDs and ambiguity boundaries', () => {
  const a = { ...dosa, restaurant: 'Sweet Corner 85' };
  const b = { ...rice, restaurant: 'Desi Cafe 55' };
  const select = text => resolveAction(text, empty, [b], undefined, undefined, [[a]]);
  assert.deepEqual(select('add option 1'), edit(b.dish_id, 1));
  assert.deepEqual(select('add 1st item (Masala Dosa)'), edit(a.dish_id, 1));
  assert.deepEqual(select('add option 1 from Sweet Corner 85'), edit(a.dish_id, 1));
  assert.deepEqual(select('add D2'), edit(a.dish_id, 1));
  assert.equal(select('add 1st item (Samosa)').kind, 'ask');
  assert.equal(resolveAction('add 2nd item', empty, [b], undefined, undefined,
    [[b, a], [b, paneer]]).kind, 'ask');
});

test('servings persist across numbered choices but explicit counts take priority', () => {
  assert.equal(refs.portions('Order chicken biryani for two'), 2);
  assert.equal(refs.portions('Chicken biryani for two'), 2);
  assert.equal(refs.portions('Order 10 portions for the office'), 10);
  for (const msg of ['Show 3 options', 'Under 300', 'Dinner for 300', 'within 30 minutes']) {
    assert.equal(refs.portions(msg), 1);
  }
  const pending = { type: 'choice', quantity: 2 };
  assert.deepEqual(resolveAction('Add option 1', empty, options, undefined, pending), edit('D3', 2));
  assert.deepEqual(resolveAction('Add one option 1', empty, options, undefined, pending), edit('D3', 1));
});
