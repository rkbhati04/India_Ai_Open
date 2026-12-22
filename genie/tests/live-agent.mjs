import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chat, origin, user } from './fixture.mjs';

// Opt-in only. The local backend uses a fresh in-memory evaluation profile.
test('live Gemini uses MCP for search and cart replies', async () => {
  const headers = await user('veg');
  const cart = async () => (await fetch(origin + '/api/cart', { headers })).json();
  const before = await cart();
  for (const [message, name, expected] of [
    ['Show me Jeera Rice from Tadka Cafe 73 for at most 300 rupees. Include the dish price and delivery minutes.',
      'search_restaurants', [/Jeera Rice/i, /272/, /37/]],
    ['Check my cart and tell me if it is empty.', 'view_cart', [/empty|no items|nothing/i]],
  ]) {
    const response = await chat(headers, { message });
    assert.equal(response.status, 200);
    const { reply, trace, tokens } = await response.json();
    console.log(name, 'calls', trace.length, 'tokens', tokens);
    assert.ok(trace.some(entry => entry.tool === name && entry.ok));
    for (const pattern of expected) assert.ok(pattern.test(reply), 'Missing expected fact ' + pattern);
  }
  assert.deepEqual(await cart(), before);
});
