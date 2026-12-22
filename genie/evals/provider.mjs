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

export function instrument(live) {
  const original = globalThis.fetch;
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
    if (stopped) throw new Error('Provider stopped');
    current.requests++;
    const response = await original(url, init);
    if ([401,403,429].includes(response.status)) stopped = true;
    if (response.ok) {
      const { usageMetadata } = await response.clone().json();
      if (usageMetadata?.totalTokenCount == null) current.missingUsage = true;
      else current.tokens += usageMetadata.totalTokenCount;
    } else current.providerStatus = response.status;
    return response;
  };
  return { record(row) { current = row; }, stopped: () => stopped };
}
