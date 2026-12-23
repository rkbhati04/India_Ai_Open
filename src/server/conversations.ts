import { Router, type ErrorRequestHandler } from 'express';
import * as z from 'zod/v4';
import type { ConversationStore } from '../db/conversations.js';

const create = z.strictObject({ title: z.string().trim().min(1).max(120).optional() });
const append = z.strictObject({
  version: z.number().int().min(0).max(2_147_483_646),
  turn: z.strictObject({
    user: z.string().trim().min(1).max(1500),
    assistant: z.string().trim().min(1).max(12000),
  }),
  state: z.record(z.string(), z.unknown()),
});
const missing = { error: 'Conversation not found' };

export function conversationRouter(
  lookupToken: (token: string | undefined) => Promise<{ id: string } | null>,
  store: ConversationStore,
) {
  const router = Router();
  router.use(async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
    const user = token && await lookupToken(token);
    if (!user) {
      res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'Unauthorized' });
      return;
    }
    res.locals.userId = user.id;
    next();
  });
  router.param('id', (_req, res, next, id) => {
    if (!z.uuid().safeParse(id).success) {
      res.status(404).json(missing);
      return;
    }
    next();
  });

  router.post('/preferences', async (req, res) => {
    const input = z.strictObject({ query: z.string().trim().min(1).max(1500) }).safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ error: 'Invalid preference query' });
      return;
    }
    res.json({ foods: await store.preferences(res.locals.userId, input.data.query) });
  });
  router.get('/', async (_req, res) => {
    res.json({ conversations: await store.list(res.locals.userId) });
  });
  router.post('/', async (req, res) => {
    const parsed = create.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid conversation' });
      return;
    }
    res.status(201).json(await store.create(res.locals.userId, parsed.data.title));
  });
  router.get('/:id', async (req, res) => {
    const chat = await store.get(res.locals.userId, req.params.id);
    if (!chat) res.status(404).json(missing);
    else res.json(chat);
  });
  router.patch('/:id', async (req, res) => {
    const parsed = append.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid turn' });
      return;
    }
    const chat = await store.append(res.locals.userId, req.params.id, parsed.data);
    if (!chat) res.status(404).json(missing);
    else if (chat === 'stale') res.status(409).json({ error: 'Conversation changed. Reload and try again.' });
    else res.json(chat);
  });
  const failed: ErrorRequestHandler = (_error, _req, res, _next) => {
    res.status(500).json({ error: 'Conversation unavailable' });
  };
  router.use(failed);
  return router;
}
