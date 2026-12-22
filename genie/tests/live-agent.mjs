import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chat, origin, user } from './fixture.mjs';

// Opt-in only. The local backend uses a fresh in-memory evaluation profile.
test('live Gemini uses MCP for search and cart replies', async () => {
  const headers = await user('veg');
  const cart = async () => (await fetch(origin + '/api/cart', { headers })).json();
  const before = await cart();
  let conversation_id, version;
  for (const [message, name, expected] of [
    ['Show me Jeera Rice from Tadka Cafe 73 for at most 300 rupees. Include the dish price and delivery minutes.',
      'search_restaurants', [/Jeera Rice/i, /272/, /37/]],
    ['Check my cart and tell me if it is empty.', 'view_cart', [/empty|no items|nothing/i]],
  ]) {
    const response = await chat(headers, { message, conversation_id, version });
    assert.equal(response.status, 200);
    const data = await response.json();
    ({ conversation_id, version } = data);
    const { reply, trace, tokens } = data;
    console.log(name, 'calls', trace.length, 'tokens', tokens);
    assert.ok(trace.some(entry => entry.tool === name && entry.ok));
    for (const pattern of expected) assert.ok(pattern.test(reply), 'Missing expected fact ' + pattern);
  }
  assert.deepEqual(await cart(), before);
  for (const [message, pattern] of [
    ['Add the first one', /272/], ['Make it two', /budget/i],
    ['What is my cart total now? Use view_cart.', /272/], ['Remove it', /empty/i],
  ]) {
    const response = await chat(headers, { message, conversation_id, version });
    assert.equal(response.status, 200);
    const data = await response.json();
    version = data.version;
    assert.match(data.reply, pattern);
    console.log('turn', version, 'tokens', data.tokens);
    assert.equal((await cart()).total, version === 6 ? 0 : 272);
  }
});
