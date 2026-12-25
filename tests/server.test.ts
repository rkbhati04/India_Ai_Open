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
