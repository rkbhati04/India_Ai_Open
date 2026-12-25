import 'server-only';
import { z } from 'zod';
import { InvalidToken, mcpEndpoint } from '../twiggy';

const id = z.string().regex(/^D\d+$/);
const restaurant = z.string().regex(/^R\d{3}$/);
const quantity = z.number().int().nonnegative();
const pending = z.discriminatedUnion('type', [
  z.object({ type: z.literal('switch'), dish_id: id, restaurant_id: restaurant,
    cartKey: z.string(), quantity: quantity.positive() }),
  z.object({ type: z.literal('swap'), dish_id: id }),
  z.object({ type: z.literal('target'), action: z.enum(['set','increase','decrease','remove']), quantity }),
  z.object({ type: z.literal('choice'), quantity: quantity.positive() }),
]);
const recommendation = z.object({
  dish_id: id, restaurant_id: restaurant, restaurant: z.string(), name: z.string(),
  price: z.number(), rating: z.number().optional(), spice_level: z.number().optional(), eta_mins: z.number().optional(),
});
const diets = ['jain', 'veg', 'eggetarian', 'nonveg'] as const;
const constraints = z.object({
  diet: z.enum(diets).optional(),
  exclude_allergens: z.array(z.string().max(50)).max(50).optional(),
  max_total: z.number().positive().optional(),
  max_eta_mins: z.number().int().positive().optional(),
});
const memory = z.object({
  recommendations: z.array(recommendation).max(50).default([]),
  previousLists: z.array(z.array(recommendation).max(50)).max(5).default([]),
  constraints: constraints.default({}),
  // Clarification answers can initiate a new lookup only, never a write.
  clarifyHealthy: z.boolean().optional(),
  clarification: z.object({
    kind: z.enum(['preparation', 'spice', 'servings']),
    query: z.string().regex(/^[a-z][a-z -]{0,78}$/),
    servings: z.number().int().positive(), spicy: z.boolean(),
  }).optional(),
  pending: pending.optional(), lastDishId: id.optional(), cartKey: z.string().optional(),
});
export type Memory = z.infer<typeof memory>;
export type Choice = z.infer<typeof recommendation>;
export type Turn = { user: string; assistant: string };
export const chatBody = z.strictObject({
  message: z.string().trim().min(1).max(1500),
  conversation_id: z.uuid().optional(), version: quantity.optional(),
}).refine(v => Boolean(v.conversation_id) === (v.version !== undefined));
export class HistoryError extends Error {
  constructor(public status: number) { super('Reload the conversation and current cart before continuing.'); }
}

// The model may tighten a lookup, never relax saved restrictions.
export function tighten(current: Memory['constraints'], incoming: Memory['constraints']) {
  if (incoming.diet && (!current.diet || diets.indexOf(incoming.diet) < diets.indexOf(current.diet))) {
    current.diet = incoming.diet;
  }
  if (incoming.exclude_allergens?.length) {
    current.exclude_allergens = [...new Set([...(current.exclude_allergens ?? []), ...incoming.exclude_allergens])];
  }
  for (const k of ['max_total', 'max_eta_mins'] as const) {
    if (incoming[k]) current[k] = Math.min(current[k] ?? Infinity, incoming[k]);
  }
  constraints.parse(current);
}

export async function history(token: string, input: z.infer<typeof chatBody>, signal: AbortSignal) {
  async function request(path: string, method: string, data?: object) {
    const url = new URL('/api/conversations' + path, mcpEndpoint());
    const res = await fetch(url, {
      method, signal, redirect: 'error', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (res.status === 401) throw new InvalidToken();
    if (!res.ok) throw new HistoryError([404,409].includes(res.status) ? res.status : 502);
    return res.json();
  }
  const saved = input.conversation_id
    ? await request('/' + input.conversation_id, 'GET')
    : await request('', 'POST', { title: input.message.slice(0, 80) });
  if (saved.version !== (input.version ?? 0)) throw new HistoryError(409);
  const state = memory.parse(saved.state);
  // Temporary window. The history UI keeps access to all turns.
  const recent: Turn[] = saved.messages.slice(-6);
  const binding = { conversation_id: saved.id as string, version: saved.version as number };
  function checkout(action?: 'cancel' | 'extra' | 'repeat', confirmation_id?: string) {
    return request('/' + binding.conversation_id + '/checkout', action ? 'POST' : 'GET',
      action ? { action, confirmation_id, version: binding.version } : undefined);
  }
  async function orders() {
    const res = await fetch(new URL('/api/orders', mcpEndpoint()), {
      signal, redirect: 'error', cache: 'no-store', headers: { Authorization: 'Bearer ' + token },
    });
    if (!res.ok) throw new HistoryError(502);
    return z.array(z.object({ restaurant_id: restaurant, status: z.string(),
      items: z.array(z.object({ dish_id: id })) })).parse((await res.json()).orders);
  }
  async function preferences() {
    const result = await request('/preferences', 'POST', { query: input.message });
    return z.array(z.string().regex(/^[a-z ]{1,65}$/)).max(3).parse(result.foods);
  }
  return { state, recent, binding, checkout, preferences, orders, async save(assistant: string) {
    const next = await request('/' + saved.id, 'PATCH', {
      version: saved.version, turn: { user: input.message, assistant }, state: memory.parse(state),
    });
    return { conversation_id: next.id, version: next.version };
  } };
}

// Keep common explicit restrictions even when Gemini only asks a question.
export function rememberRestrictions(message: string, state: Memory, cart: Memory['constraints']) {
  const text = message.toLowerCase().replace(/\bnon[ -]?veg(etarian)?\b/g, 'nonveg');
  const diet = /\bjain\b/.test(text) ? 'jain' : /\bveg(etarian)?\b/.test(text) ? 'veg'
    : /\beggetarian\b/.test(text) ? 'eggetarian' : undefined;
  const allergens = Array.from(text.matchAll(
    /\b(?:no|without|avoid|allergic to|exclude)\s+(peanuts?|nuts?|tree nuts?|gluten|soy|dairy|milk|eggs?|shellfish)\b/g
  ), m => m[1].replace(' ', '_'));
  const money = text.match(/\b(?:under|within|at most|budget(?: of| is)?|below|up to)\s*(?:rs\.?|\u20b9|inr)?\s*(\d[\d,]*)\b(?!\s*min)/);
  const minutes = text.match(/\b(?:under|within|at most|below|up to)\s*(\d+)\s*min/);
  tighten(state.constraints, { max_total: cart.max_total, max_eta_mins: cart.max_eta_mins });
  tighten(state.constraints, {
    diet, exclude_allergens: allergens,
    max_total: money ? Number(money[1].replaceAll(',', '')) : undefined,
    max_eta_mins: minutes ? Number(minutes[1]) : undefined,
  });
}
