// Run from genie with node --conditions=react-server --import tsx evals/history.mjs
// Local only. Visibility measures available text, not model comprehension.
import assert from 'node:assert/strict';
import refs from '../server/conversation/references.ts';
import memory from '../server/conversation/state.ts';

const earlier = { dish_id: 'D2', restaurant_id: 'R002', restaurant: 'Sweet Corner 85',
  name: 'Masala Dosa', price: 95 };
const current = { dish_id: 'D1', restaurant_id: 'R001', restaurant: 'Desi Cafe 55',
  name: 'Jeera Rice', price: 110 };
const cart = { restaurant_id: null, items: [] };
const bytes = value => Buffer.byteLength(JSON.stringify(value));
// Rough English-text estimate only. Keep a contiguous suffix of complete pairs.
function budgeted(turns) {
  let start = turns.length;
  while (start && bytes(turns.slice(start - 1)) <= 2048 * 4) start--;
  return turns.slice(start);
}
const policies = {
  three: t => t.slice(-3), six: t => t.slice(-6), twelve: t => t.slice(-12), budgeted,
};
const report = [];
for (const size of [1, 24]) {
  const turns = Array.from({ length: 12 }, (_, i) => ({
    user: i === 0 ? 'Vegetarian, no peanuts, under 300' : 'Show me more options',
    assistant: Array.from({ length: size }, (_, j) =>
      (j + 1) + '. ' + (i ? 'Jeera Rice at Desi Cafe 55' : 'Masala Dosa at Sweet Corner 85') +
      ' | INR ' + (i ? 110 : 95) + ' | 30 minutes').join('\n'),
  }));
  for (const [policy, select] of Object.entries(policies)) {
    const state = { constraints: {}, recommendations: [current], previousLists: [[earlier]] };
    for (const turn of turns) memory.rememberRestrictions(turn.user, state, {});
    memory.tighten(state.constraints, { diet: 'nonveg', max_total: 900 });
    assert.deepEqual(state.constraints, { diet: 'veg', exclude_allergens: ['peanuts'], max_total: 300 });
    const recent = select(turns);
    const message = 'add option 1 from Sweet Corner 85';
    const prompt = () => JSON.stringify({ recent: select(turns), preferences: [],
      constraints: state.constraints, recommendations: state.recommendations, message });
    // Structured references are independent of the selected prose window.
    for (const text of [message, 'add 1st item (Masala Dosa)', 'add D2']) {
      const action = refs.resolveAction(text, cart, state.recommendations, undefined, undefined, state.previousLists);
      assert.equal(action.kind, 'edit');
      assert.equal(action.args.dish_id, earlier.dish_id);
    }
    const start = performance.now();
    for (let i = 0; i < 500; i++) prompt();
    const localMs = (performance.now() - start) / 500;
    report.push({ size, policy, pairs: recent.length, oldestVisible: recent.includes(turns[0]),
      estimatedHistoryTokens: Math.ceil(bytes(recent) / 4), promptBytes: Buffer.byteLength(prompt()),
      localMs: localMs.toFixed(3) });
  }
}
console.table(report);
