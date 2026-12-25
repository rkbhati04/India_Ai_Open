import 'server-only';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { z } from 'zod';

export const cartSchema = z.object({
  guest: z.boolean().optional(),
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable().optional(),
  items: z.array(z.object({
    dish_id: z.string(),
    name: z.string(),
    quantity: z.number().int().positive(),
    price: z.number(),
    spice_level: z.number().optional(),
    line_total: z.number(),
  })),
  total: z.number(),
  eta_mins: z.number().nullable(),
  constraints: z.object({
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
    allergens: z.array(z.string()),
    max_total: z.number().optional(),
    max_eta_mins: z.number().optional(),
  }),
});

export function mcpEndpoint() {
  const base = new URL(process.env.TWIGGY_BASE_URL ?? 'http://127.0.0.1:3000');
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !(local && base.protocol === 'http:')) {
    throw new Error('Twiggy requires HTTPS outside local development');
  }
  return new URL('/mcp', base.origin);
}

export class InvalidToken extends Error {}

export async function withTwiggy<T>(
  token: string,
  signal: AbortSignal,
  run: (client: Client) => Promise<T>,
  progress?: (tool: string) => void,
) {
  // A transport holds the bearer header. Never reuse it across requests.
  const client = new Client({ name: 'genie', version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(mcpEndpoint(), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
    fetch: async (url, init) => {
      if (progress && typeof init?.body === 'string') {
        const payload = JSON.parse(init.body);
        if (payload.method === 'tools/call') progress(payload.params.name);
      }
      const signals = [signal, AbortSignal.timeout(60000)];
      if (init?.signal) signals.push(init.signal);
      const response = await fetch(url, {
        ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.any(signals),
      });
      if (response.status === 401) throw new InvalidToken();
      return response;
    },
  });
  try {
    await client.connect(transport);
    return await run(client);
  } finally {
    await client.close();
  }
}

export function viewCart(token: string, signal: AbortSignal) {
  return withTwiggy(token, signal, async client => {
    const result = await client.callTool({ name: 'view_cart', arguments: {} });
    if (result.isError) throw new Error('Cart unavailable');
    return cartSchema.parse(result.structuredContent);
  });
}
