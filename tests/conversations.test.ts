import type { Server } from 'node:http';
import { once } from 'node:events';
import express from 'express';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { conversationRouter } from '../src/server/conversations.js';
import { ConversationStore } from '../src/db/conversations.js';

let server: Server;
let url: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/conversations', conversationRouter(async token => {
    if (token === 'a' || token === 'b') return { id: 'user-' + token };
    return null;
  }, new ConversationStore()));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP listener');
  url = 'http://127.0.0.1:' + address.port + '/api/conversations';
});

afterAll(async () => {
  server.close();
  await once(server, 'close');
});

function request(token: string, method = 'GET', id = '', body?: unknown) {
  return fetch(url + '/' + id, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body),
  });
}

const update = (version: number) => ({
  version,
  turn: { user: 'Request ' + version, assistant: 'Reply ' + version },
  state: { recommendations: ['D' + version] },
});

it('requires a valid bearer and hides conversations from other users', async () => {
  expect((await request('')).status).toBe(401);
  expect((await request('invalid', 'POST')).status).toBe(401);
  const created = await request('a', 'POST', '', { title: 'Breakfast' });
  expect(created.status).toBe(201);
  expect(created.headers.get('cache-control')).toContain('no-store');
  const chat = await created.json();
  expect(chat).toMatchObject({ title: 'Breakfast', version: 0, messages: [], state: {} });
  expect(await (await request('b')).json()).toEqual({ conversations: [] });
  expect((await request('b', 'GET', chat.id)).status).toBe(404);
  expect((await request('b', 'PATCH', chat.id, update(0))).status).toBe(404);
  expect(await (await request('a', 'GET', chat.id)).json()).toEqual(chat);
});

it('retains more than six turns and keeps separate histories for one account', async () => {
  const first = await (await request('a', 'POST')).json();
  const second = await (await request('a', 'POST')).json();
  for (let i = 0; i < 8; i++) {
    expect((await request('a', 'PATCH', first.id, update(i))).status).toBe(200);
  }
  const stored = await (await request('a', 'GET', first.id)).json();
  expect(stored.messages).toEqual(Array.from({ length: 8 }, (_, i) => update(i).turn));
  expect(stored.state).toEqual(update(7).state);
  expect(await (await request('a', 'GET', second.id)).json()).toEqual(second);
  const { conversations } = await (await request('a')).json();
  expect(conversations).toContainEqual({
    id: first.id, title: first.title, version: 8, updatedAt: stored.updatedAt,
  });
});

it('appends one winning turn and matching state when concurrent tabs share a version', async () => {
  const { id } = await (await request('a', 'POST')).json();
  const inputs = [update(0), { ...update(1), version: 0 }];
  const responses = await Promise.all(inputs.map(body => request('a', 'PATCH', id, body)));
  expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
  const winner = inputs[responses.findIndex(r => r.ok)]!;
  expect(await (await request('a', 'GET', id)).json()).toMatchObject({
    version: 1, messages: [winner.turn], state: winner.state,
  });
});

it('rejects malformed ids, owner overrides and invalid turns without changing history', async () => {
  expect((await request('a', 'GET', 'bad-id')).status).toBe(404);
  expect((await request('a', 'POST', '', { userId: 'user-b' })).status).toBe(400);
  const chat = await (await request('a', 'POST')).json();
  for (const bad of [{ version: '0' }, { state: [] }, { userId: 'user-b' }, { turn: { user: ' ', assistant: 'ok' } }]) {
    expect((await request('a', 'PATCH', chat.id, { ...update(0), ...bad })).status).toBe(400);
  }
  expect(await (await request('a', 'GET', chat.id)).json()).toEqual(chat);
});
