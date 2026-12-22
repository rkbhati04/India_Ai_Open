import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { generateText, tool } from 'ai';
import { z } from 'zod';
import gemini from '../server/gemini.ts';

const { genieModel, MODEL_ID } = gemini;
beforeEach(t => {
  // This test file runs in a separate Node process without dotenv.
  process.env.GEMINI_API_KEY = 'offline-test-only';
  delete process.env.GEMINI_MODEL;
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Network access is disabled in offline tests');
  });
});

test('missing or blank keys fail before sending anything', () => {
  delete process.env.GEMINI_API_KEY;
  assert.throws(genieModel, /GEMINI_API_KEY is missing/);
  process.env.GEMINI_API_KEY = '  ';
  assert.throws(genieModel, /GEMINI_API_KEY is missing/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('an unexpected model never silently replaces Flash-Lite', () => {
  process.env.GEMINI_MODEL = 'another-model';
  assert.throws(genieModel, /Unsupported GEMINI_MODEL/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('SDK uses Google directly and parses a cart tool proposal without executing it', async () => {
  fetch.mock.mockImplementation(async () => Response.json({
    candidates: [{
      content: { role: 'model', parts: [{ functionCall: { name: 'view_cart', args: {} } }] },
      finishReason: 'STOP',
    }],
    usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 5, totalTokenCount: 25 },
  }));
  const result = await generateText({
    model: genieModel(),
    prompt: 'Check my cart',
    tools: { view_cart: tool({ inputSchema: z.strictObject({}) }) },
    maxRetries: 0,
  });
  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(String(url), 'https://generativelanguage.googleapis.com/v1beta/models/' + MODEL_ID + ':generateContent');
  assert.equal(new Headers(init.headers).get('x-goog-api-key'), 'offline-test-only');
  assert.equal(init.redirect, 'error');
  assert.equal(init.cache, 'no-store');
  assert.equal(result.toolCalls[0].toolName, 'view_cart');
  assert.deepEqual(result.toolCalls[0].input, {});
  assert.equal(result.totalUsage.totalTokens, 25);
});
