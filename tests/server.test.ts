import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index.js';

describe('Account and guest request limits', () => {
  let server: Server;
  let base: string;
  let previousDatabaseUrl: string | undefined;

  beforeAll(async () => {
    previousDatabaseUrl = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    const app = await createApp(undefined, () => Date.parse('2026-12-25T19:00:00+05:30'));
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    if (previousDatabaseUrl !== undefined) {
      process.env.DATABASE_URL = previousDatabaseUrl;
    }
  });

  it('blocks guest placement and transfers a guest cart only once under concurrent claims', async () => {
    const post = (path: string, body: object, token?: string, guest?: string) => fetch(base + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        ...(token && { Authorization: 'Bearer ' + token }), ...(guest && { 'X-Guest-Token': guest }) },
      body: JSON.stringify(body),
    });
    const profile = { city: 'Bengaluru', diet: 'veg', allergens: [] };
    const guest = (await (await post('/api/auth/guest', profile)).json()).token;
    const account = async (email: string) => (await (await post('/api/auth/signup',
      { ...profile, email, password: 'test-only-passphrase' })).json()).token;
    const a = await account('claim-a@example.com'), b = await account('claim-b@example.com');
    const cart = async (token: string) => (await fetch(base + '/api/cart',
      { headers: { Authorization: 'Bearer ' + token } })).json();
    const add = (token: string, quantity: number) => post('/api/cart/items', { dish_id: 'D0001', quantity }, token);
    expect((await add(guest, 2)).status).toBe(200);
    expect((await cart(guest)).guest).toBe(true);
    const preview = await (await post('/api/orders/preview', {}, guest)).json();
    expect(preview.confirmation_id).toBeTruthy();
    const args = { confirmation_id: preview.confirmation_id, high_value_confirmed: true, over_budget_confirmed: true };
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'place_order', arguments: args } };
    for (const token of [undefined, 'invalid', guest]) {
      const attempts = await Promise.all([post('/api/orders', args, token), post('/mcp', call, token), post('/mcp', [call], token)]);
      expect(attempts.map(r => r.status)).toEqual([401, 401, 401]);
    }
    expect((await post('/api/orders', args, a)).ok).toBe(false);
    expect((await post('/api/cart/claim', {}, guest, a)).ok).toBe(false);
    expect((await post('/api/cart/claim', {}, a, b)).status).toBe(403);
    expect((await post('/api/cart/claim', { items: [] }, a, guest)).status).toBe(400);
    await add(a, 1);
    await add(b, 1);
    const claims = await Promise.all([a,b].map(async token => (await post('/api/cart/claim', {}, token, guest)).json()));
    expect(claims.map(r => r.restored).sort()).toEqual([false, true]);
    expect((await cart(guest)).items).toEqual([]);
    expect([(await cart(a)).items[0].quantity, (await cart(b)).items[0].quantity].sort()).toEqual([1,3]);
    const orders = await fetch(base + '/api/orders', { headers: { Authorization: 'Bearer ' + guest } });
    expect((await orders.json()).orders).toEqual([]);
  });

  it('limits parallel sign-in failures for one email without blocking other accounts', async () => {
    const login = (email: string) => fetch(base + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'incorrect fixture' }),
    });
    const attempts = await Promise.all(Array.from({ length: 9 }, (_, i) =>
      login(i % 2 ? 'Fixture@example.com' : 'fixture@example.com')));
    expect(attempts.filter(r => r.status === 401)).toHaveLength(8);
    expect(attempts.filter(r => r.status === 429 && r.headers.has('retry-after'))).toHaveLength(1);
    expect((await login('unrelated@example.com')).status).toBe(401);
  });

  it('allows 30 requests per minute per IP, then returns 429 and resets for another IP', async () => {
    const body = JSON.stringify({
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Bengaluru',
    });
    const post = (ip: string) =>
      fetch(`${base}/api/eval/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': ip,
        },
        body,
      });

    for (let i = 0; i < 30; i++) {
      const r = await post('203.0.113.10');
      expect(r.status).toBe(200);
    }

    const blocked = await post('203.0.113.10');
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();

    const otherIp = await post('203.0.113.11');
    expect(otherIp.status).toBe(200);
  });
});
