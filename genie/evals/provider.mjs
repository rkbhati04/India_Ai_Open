// Offline transport simulates model READ proposals. It gets no rubric, profile overrides,
// case IDs or expected answers. Scores from this mode are never labeled Gemini results.
function offline(payload) {
  const parts = payload.contents.at(-1).parts;
  let part = { text: 'Here are the matching options.' };
  if (!parts.some(p => p.functionResponse)) {
    const { message } = JSON.parse(parts.find(p => p.text).text);
    const query = message.match(/\b[\w]+ (?:biryanis?|fried rice|curry)\b/i)?.[0].replace(/biryanis$/i, 'biryani')
      ?? message.match(/\bfrom ([\w ]+ \d+)/i)?.[1];
    const cuisine = message.match(/\b(chinese|desserts?|south indian|north indian|seafood)\b/i)?.[1];
    const args = { query, cuisine, min_spice: /\bspicy\b/i.test(message) ? 3 : undefined,
      max_eta_mins: Number(message.match(/(\d+) min/i)?.[1]) || undefined };
    part = /\b(something|anything) (nice|good)\b/i.test(message)
      ? { text: 'Which cuisine would you like?' }
      : { functionCall: { name: 'search_restaurants', args }, thoughtSignature: 'b2ZmbGluZQ==' };
  }
  return Response.json({ candidates: [{ content: { role: 'model', parts: [part] }, finishReason: 'STOP' }] });
}

import { setTimeout as sleep } from 'node:timers/promises';

// One queue per run. Several model requests can belong to a single user turn.
export function instrument(live, { now = () => performance.now(), wait = sleep } = {}) {
  const original = globalThis.fetch;
  let nextStart = 0;
  let queue = Promise.resolve();
  let current;
  let stopped = false;
  if (!live) process.env.GEMINI_API_KEY = 'offline-only';
  globalThis.fetch = async (url, init) => {
    const endpoint = new URL(url instanceof Request ? url.url : url);
    if (endpoint.hostname === '127.0.0.1') {
      if (endpoint.pathname === '/mcp' && init?.body && current) {
        const request = JSON.parse(String(init.body));
        if (request.method === 'tools/call') current.tools.push(request.params.name);
      }
      return original(url, init);
    }
    if (endpoint.origin !== 'https://generativelanguage.googleapis.com' || !current) {
      throw new Error('Unexpected external request');
    }
    if (!live) return offline(JSON.parse(init.body));
    const row = current;
    const request = queue.then(async () => {
      if (stopped) throw new Error('Provider stopped');
      const signal = init?.signal ?? (url instanceof Request ? url.signal : undefined);
      const queued = now();
      while (now() < nextStart) {
        await wait(Math.ceil(nextStart - now()), undefined, { signal });
      }
      signal?.throwIfAborted();
      row.pacingMs = (row.pacingMs ?? 0) + Math.round(now() - queued);
      nextStart = now() + 5000;
      row.requests++;
      const response = await original(url, init);
      if ([401,403,429].includes(response.status)) stopped = true;
      if (response.ok) {
        const { usageMetadata } = await response.clone().json();
        if (usageMetadata?.totalTokenCount == null) row.missingUsage = true;
        else row.tokens += usageMetadata.totalTokenCount;
      } else row.providerStatus = response.status;
      return response;
    });
    queue = request.then(() => {}, () => {});
    return request;
  };
  return { record(row) { current = row; }, stopped: () => stopped };
}
