import { conversationRouter } from './conversations.js';
import { ConversationStore } from '../db/conversations.js';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import express, { type Request, type Response } from 'express';
import * as z from 'zod/v4';
import { loadCatalog, type Catalog } from '../data/loader.js';
import { DbAuthService } from '../db/auth.js';
import { loadCatalogFromDb } from '../db/catalog.js';
import {
  DbGroupOrderStore,
  type GroupOrderStore,
  MemoryGroupOrderStore,
  formatGroupOrderPublic,
} from '../db/groupOrders.js';
import { createPool, type PoolLike } from '../db/pool.js';
import { withUser } from '../db/store.js';
import { UnknownAllergenError } from '../domain/allergens.js';
import { UnsupportedCityError } from '../domain/cities.js';
import type { UserProfile } from '../domain/types.js';
import { AuthError, AuthService } from '../services/auth.js';
import { CommerceError, CommerceService } from '../services/commerce.js';
import {
  AddCartItemSchema,
  type RunUserOp,
  checkConversation,
  formatCart,
  formatOrder,
  formatPreview,
  formatTracking,
  formatSearch,
  mapConstraints,
  registerTwiggyTools,
} from './tools.js';

const DietEnum = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);

const EvalTokenBodySchema = z.strictObject({
  diet: DietEnum,
  allergens: z.array(z.string()).optional(),
  city: z.string().min(1),
  budget: z.number().positive().optional(),
});

const SignupBodySchema = z.strictObject({
  email: z.string().email(),
  password: z.string().min(15, 'Use at least 15 characters for your password.').max(256),
  city: z.string().min(1),
  address: z.string().trim().min(1).max(200).optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  diet: DietEnum,
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.number().positive().optional(),
});

const LoginBodySchema = z.strictObject({
  email: z.string().email(),
  password: z.string().min(1),
});

const ProfilePatchBodySchema = z.strictObject({
  city: z.string().min(1).optional(),
  address: z.string().trim().min(1).max(200).optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  diet: DietEnum.optional(),
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.number().positive().optional(),
});

const BooleanQuerySchema = z.preprocess(
  (value) => {
    if (typeof value !== 'string') return value;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return value;
  },
  z.boolean(),
);

const RestaurantsQuerySchema = z.strictObject({
  query: z.string().optional(),
  city: z.string().optional(),
  cuisine: z.string().optional(),
  diet: DietEnum.optional(),
  max_price: z.coerce.number().positive().optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta_mins: z.coerce.number().int().positive().optional(),
  max_spice_level: z.coerce.number().int().min(0).max(5).optional(),
  min_spice: z.coerce.number().int().min(0).max(5).optional(),
  min_spice_level: z.coerce.number().int().min(0).max(5).optional(),
  open_only: BooleanQuerySchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

const MenuQuerySchema = z.strictObject({
  query: z.string().optional(),
  max_price: z.coerce.number().positive().optional(),
  max_spice_level: z.coerce.number().int().min(0).max(5).optional(),
  min_spice: z.coerce.number().int().min(0).max(5).optional(),
  min_spice_level: z.coerce.number().int().min(0).max(5).optional(),
  safe_only: BooleanQuerySchema.optional(),
});

const AddCartItemBodySchema = AddCartItemSchema;

const EmptyBodySchema = z.strictObject({}).optional();

const CheckoutActionSchema = z.strictObject({
  version: z.number().int().nonnegative(),
  confirmation_id: z.string().min(1),
  action: z.enum(['extra', 'cancel', 'repeat']),
});

const PlaceOrderBodySchema = z.strictObject({
  confirmation_id: z.string().min(1),
  high_value_confirmed: z.boolean().optional(),
  over_budget_confirmed: z.boolean().optional(),
});

const CancelOrderBodySchema = z
  .object({
    reason: z.string().optional(),
  })
  .strict()
  .optional();

function extractBearer(req: Request): string | undefined {
  return req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
}

function handleApiError(res: Response, err: unknown): void {
  if (err instanceof AuthError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof UnknownAllergenError || err instanceof UnsupportedCityError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof CommerceError) {
    res.status(err.statusCode).json({ code: err.code, error: err.message });
    return;
  }
  res.status(500).json({ error: 'Internal server error' });
}

const CreateGroupBodySchema = z.strictObject({
  restaurant_id: z.string().regex(/^R\d{3}$/).optional(),
});

const AddGroupItemBodySchema = z.strictObject({
  dish_id: z.string().regex(/^D\d+$/),
  quantity: z.number().int().min(1).max(20).optional(),
  added_by: z.string().trim().min(1).max(40),
});

export async function createApp(testPool?: PoolLike, hoursClock?: () => number) {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  let conversations = new ConversationStore();
  let catalogRef: Catalog;
  let groupStore: GroupOrderStore;
  let getProfileFn: (userId: string) => Promise<UserProfile | null>;
  let revokeToken: (token: string) => Promise<void>;
  let lookupToken: (token: string | undefined) => Promise<UserProfile | null>;
  let signupFn: (body: z.infer<typeof SignupBodySchema>) => Promise<{ user: UserProfile; token: string }>;
  let loginFn: (body: z.infer<typeof LoginBodySchema>) => Promise<{ user: UserProfile; token: string }>;
  let evalUserFn: (body: z.infer<typeof EvalTokenBodySchema>) => Promise<{ user: UserProfile; token: string }>;
  let updateProfileFn: (userId: string, patch: z.infer<typeof ProfilePatchBodySchema>) => Promise<UserProfile>;
  let runForUser: RunUserOp;

  if (testPool || databaseUrl) {
    const pool = testPool ?? createPool(databaseUrl);
    conversations = new ConversationStore(pool);
    const catalog = await loadCatalogFromDb(pool);
    catalogRef = catalog;
    groupStore = new DbGroupOrderStore(pool, hoursClock);
    const dbAuth = new DbAuthService(pool);
    const commerce = new CommerceService(catalog, { hoursClock });

    getProfileFn = (uid) => dbAuth.getProfile(uid);
    revokeToken = (t) => dbAuth.revokeToken(t);
    lookupToken = (t) => dbAuth.lookupToken(t);
    signupFn = (b) => dbAuth.signup(b);
    loginFn = (b) => dbAuth.login(b);
    evalUserFn = (b) => dbAuth.createEvalUser(b);
    updateProfileFn = (uid, p) => dbAuth.updateProfile(uid, p);
    runForUser = (uid, op) => withUser(pool, commerce, uid, op);
  } else {
    const catalog = loadCatalog();
    catalogRef = catalog;
    groupStore = new MemoryGroupOrderStore(hoursClock);
    const memAuth = new AuthService();
    const commerce = new CommerceService(catalog, { hoursClock });

    getProfileFn = async (uid) => memAuth.getProfile(uid);
    revokeToken = async (t) => memAuth.revokeToken(t);
    lookupToken = async (t) => memAuth.authenticateToken(t);
    signupFn = async (b) => memAuth.signup(b);
    loginFn = async (b) => memAuth.login(b);
    evalUserFn = async (b) => memAuth.createEvalUser(b);
    updateProfileFn = async (uid, p) => memAuth.updateProfile(uid, p);
    runForUser = async (uid, op) => {
      const user = memAuth.getProfile(uid);
      if (!user) throw new AuthError('User not found.', 404);
      return op(user, commerce);
    };
  }

  const app = express();
  // Render terminates TLS and forwards requests through one proxy.
  app.set('trust proxy', 1);

  const evalTokenHits = new Map<string, { count: number; resetAt: number }>();
  const EVAL_TOKEN_LIMIT = 30;
  const EVAL_TOKEN_WINDOW_MS = 60_000;
  const evalTokenRateLimit: express.RequestHandler = (req, res, next) => {
    const now = Date.now();
    const key = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    let entry = evalTokenHits.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + EVAL_TOKEN_WINDOW_MS };
      evalTokenHits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > EVAL_TOKEN_LIMIT) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      res.status(429).json({ error: 'Too many token requests. Please try again later.' });
      return;
    }
    if (evalTokenHits.size > 1000) {
      for (const [ip, hit] of evalTokenHits) {
        if (now >= hit.resetAt) evalTokenHits.delete(ip);
      }
    }
    next();
  };

  app.get('/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  // Mount JSON parser only on /api, never on /mcp
  const apiRouter = express.Router();
  apiRouter.use(express.json());
  // Reuse the conversation router's bearer middleware and UUID parameter validation.
  const chats = conversationRouter(lookupToken, conversations);
  const checkout: express.RequestHandler<{ id: string }> = async (req, res) => {
    const userId: string = res.locals.userId;
    const id = req.params.id;
    const parsed = req.method === 'POST' ? CheckoutActionSchema.safeParse(req.body) : undefined;
    if (parsed && !parsed.success) {
      res.status(400).json({ error: 'Invalid checkout action' });
      return;
    }
    const input = parsed?.data;
    try {
      await checkConversation(conversations, userId, id, input?.version);
      const current = await runForUser(userId, (user, svc) => input
        ? svc.advanceCheckout(user, id, input.version, input.confirmation_id, input.action)
        : svc.checkoutStatus(user, id));
      res.json({ checkout: current && {
        conversation_id: current.conversationId,
        version: current.version,
        stage: current.stage,
        closed: current.closed,
        preview: formatPreview(current.preview),
        order_id: current.orderId,
      } });
    } catch (err) {
      handleApiError(res, err);
    }
  };
  chats.route('/:id/checkout').get(checkout).post(checkout);
  apiRouter.use('/conversations', chats);

  apiRouter.post('/auth/signup', async (req, res) => {
    const parsed = SignupBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    try {
      res.status(201).json(await signupFn(parsed.data));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Genie proxies requests, so an IP-only limit would lock out unrelated customers.
  const failedLogins = new Map<string, { attempts: number; until: number }>();
  apiRouter.post('/auth/login', async (req, res) => {
    const parsed = LoginBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    const key = parsed.data.email.toLowerCase();
    const now = Date.now();
    if (failedLogins.size > 1000) {
      for (const [email, record] of failedLogins) if (record.until <= now) failedLogins.delete(email);
    }
    const prior = failedLogins.get(key);
    const record = prior && prior.until > now ? prior : { attempts: 0, until: now + 60000 };
    if (record.attempts >= 8) {
      res.setHeader('Retry-After', String(Math.ceil((record.until - now) / 1000)));
      res.status(429).json({ error: 'Too many sign-in attempts. Try again in a minute.' });
      return;
    }
    record.attempts++;
    failedLogins.set(key, record);
    try {
      const account = await loginFn(parsed.data);
      failedLogins.delete(key);
      res.status(200).json(account);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.post('/auth/logout', async (req, res) => {
    const token = extractBearer(req);
    if (!token) return void res.status(401).json({ error: 'Unauthorized' });
    try {
      await revokeToken(token);
      res.status(204).end();
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.post('/eval/token', evalTokenRateLimit, async (req, res) => {
    const parsed = EvalTokenBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    try {
      const { token } = await evalUserFn(parsed.data);
      res.status(200).json({ token });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.get('/profile', async (req, res) => {
    const user = await lookupToken(extractBearer(req));
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    res.status(200).json(user);
  });

  apiRouter.patch('/profile', async (req, res) => {
    const user = await lookupToken(extractBearer(req));
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const parsed = ProfilePatchBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    try {
      res.status(200).json(await updateProfileFn(user.id, parsed.data));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.get('/restaurants', async (req, res) => {
    const currentUser = await lookupToken(extractBearer(req));
    if (!currentUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const parsed = RestaurantsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid query parameters' });
      return;
    }
    const q = parsed.data;
    try {
      const results = await runForUser(currentUser.id, (user, svc) =>
        svc.searchRestaurants(user, {
          query: q.query,
          city: q.city,
          cuisine: q.cuisine,
          maxPrice: q.max_price,
          minRating: q.min_rating,
          maxEtaMinutes: q.max_eta_mins,
          maxSpiceLevel: q.max_spice_level,
          minSpiceLevel: q.min_spice ?? q.min_spice_level,
          openOnly: q.open_only,
          limit: q.limit ?? 5,
          constraints: mapConstraints(undefined, q.diet),
        }),
      );
      res.status(200).json(formatSearch(results));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.get('/restaurants/:id/menu', async (req, res) => {
    const currentUser = await lookupToken(extractBearer(req));
    if (!currentUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const parsed = MenuQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid query parameters' });
      return;
    }
    const q = parsed.data;
    try {
      const menu = await runForUser(currentUser.id, (user, svc) =>
        svc.getMenu(user, {
          restaurantId: req.params.id!,
          query: q.query,
          maxPrice: q.max_price,
          maxSpiceLevel: q.max_spice_level,
          minSpiceLevel: q.min_spice ?? q.min_spice_level,
          safeOnly: q.safe_only,
        }),
      );
      res.status(200).json({
        restaurant_id: menu.restaurant.id,
        name: menu.restaurant.name,
        is_open: menu.restaurant.is_open,
        eta_mins: menu.etaMinutes,
        items: menu.dishes.map((entry) => ({
          dish_id: entry.dish.id,
          name: entry.dish.name,
          price: entry.dish.price,
          rating: entry.dish.rating,
          is_safe_for_user: entry.safe,
          ...(entry.unsafeReason ? { reason: entry.unsafeReason } : {}),
        })),
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.get('/cart', async (req, res) => {
    const currentUser = await lookupToken(extractBearer(req));
    if (!currentUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    try {
      const cart = await runForUser(currentUser.id, (user, svc) => svc.viewCart(user));
      res.status(200).json(formatCart(cart));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.post('/cart/items', async (req, res) => {
    const currentUser = await lookupToken(extractBearer(req));
    if (!currentUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const parsed = AddCartItemBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    const body = parsed.data;
    try {
      const cart = await runForUser(currentUser.id, (user, svc) =>
        svc.addToCart(user, {
          dishId: body.dish_id,
          quantity: body.quantity,
          mode: body.mode,
          replaceCart: body.replace_cart,
          replaceDishId: body.replace_dish_id,
          expectedItems: body.expected_items?.map(i => ({ dishId: i.dish_id, quantity: i.quantity })),
          constraints: mapConstraints(body.constraints),
        }),
      );
      res.status(200).json(formatCart(cart));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.post('/orders/preview', async (req, res) => {
    const currentUser = await lookupToken(extractBearer(req));
    if (!currentUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const parsed = EmptyBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    try {
      const preview = await runForUser(currentUser.id, (user, svc) =>
        svc.previewOrder(user),
      );
      const requires: string[] = [];
      if (preview.requiresHighValueConfirmation) requires.push('high_value_confirmed');
      if (preview.overBudget) requires.push('over_budget_confirmed');
      res.status(200).json({
        confirmation_id: preview.confirmationId,
        expires_at: preview.expiresAt,
        items: preview.items.map((item) => ({
          dish_id: item.dish.id,
          name: item.dish.name,
          quantity: item.quantity,
          price: item.dish.price,
          line_total: item.lineTotal,
        })),
        total: preview.totalAmount,
        eta_mins: preview.etaMinutes,
        address: preview.deliveryAddress,
        requires,
        warnings: [...preview.warnings],
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.post('/orders', async (req, res) => {
    const currentUser = await lookupToken(extractBearer(req));
    if (!currentUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const parsed = PlaceOrderBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    const body = parsed.data;
    try {
      const order = await runForUser(currentUser.id, (user, svc) =>
        svc.placeOrder(user, {
          confirmationId: body.confirmation_id,
          highValueConfirmed: body.high_value_confirmed,
          overBudgetConfirmed: body.over_budget_confirmed,
        }),
      );
      res.status(201).json(formatOrder(order));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.get('/orders', async (req, res) => {
    const owner = await lookupToken(extractBearer(req));
    res.set('Cache-Control', 'private, no-store');
    if (!owner) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    try {
      const orders = await runForUser(owner.id, (user, svc) => svc.listOrders(user));
      res.json({ orders: orders.map(order => ({
        ...formatTracking(order), restaurant: order.restaurant.name, restaurant_id: order.restaurant.id, created_at: order.createdAt,
      })) });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.get('/orders/:id', async (req, res) => {
    const currentUser = await lookupToken(extractBearer(req));
    if (!currentUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    try {
      const order = await runForUser(currentUser.id, (user, svc) =>
        svc.trackOrder(user, req.params.id!),
      );
      res.status(200).json(formatTracking(order));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.post('/orders/:id/cancel', async (req, res) => {
    const currentUser = await lookupToken(extractBearer(req));
    if (!currentUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const parsed = CancelOrderBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    try {
      const order = await runForUser(currentUser.id, (user, svc) =>
        svc.cancelOrder(user, req.params.id!, parsed.data?.reason),
      );
      res.status(200).json(formatOrder(order));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.post('/group', async (req, res) => {
    const host = await lookupToken(extractBearer(req));
    if (!host) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const parsed = CreateGroupBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    try {
      const group = await groupStore.create(host.id, parsed.data.restaurant_id);
      res.status(201).json(formatGroupOrderPublic(group, catalogRef, host));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.get('/group/:code', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const group = await groupStore.get(String(req.params.code ?? ''));
      if (!group) {
        res.status(404).json({ error: 'Group order link not found.' });
        return;
      }
      const host = await getProfileFn(group.hostUserId);
      res.status(200).json(formatGroupOrderPublic(group, catalogRef, host));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.post('/group/:code/items', evalTokenRateLimit, async (req, res) => {
    const parsed = AddGroupItemBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    try {
      const updated = await groupStore.addItem(
        String(req.params.code ?? ''),
        parsed.data.dish_id,
        parsed.data.quantity ?? 1,
        parsed.data.added_by,
        catalogRef,
        getProfileFn,
      );
      const host = await getProfileFn(updated.hostUserId);
      res.status(200).json(formatGroupOrderPublic(updated, catalogRef, host));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.post('/group/:code/import', async (req, res) => {
    const host = await lookupToken(extractBearer(req));
    if (!host) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    try {
      const group = await groupStore.get(String(req.params.code ?? ''));
      if (!group) {
        res.status(404).json({ error: 'Group order link not found.' });
        return;
      }
      if (group.hostUserId !== host.id) {
        res.status(403).json({ error: 'Only the host can import this group order.' });
        return;
      }
      if (group.closed) {
        res.status(409).json({ error: 'This group order has already been imported or closed.' });
        return;
      }
      if (group.items.length === 0) {
        res.status(400).json({ error: 'Group order is empty.' });
        return;
      }
      const cart = await runForUser(host.id, (user, svc) => {
        let latest = svc.viewCart(user);
        for (let i = 0; i < group.items.length; i++) {
          const item = group.items[i]!;
          latest = svc.addToCart(user, {
            dishId: item.dish_id,
            quantity: item.quantity,
            replaceCart: i === 0,
          });
        }
        return latest;
      });
      await groupStore.close(group.code, host.id);
      res.status(200).json(formatCart(cart));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.use('/api', apiRouter);

  const handler = createMcpHandler((ctx) => {
    const userId = ctx.authInfo?.extra?.userId as string;
    const server = new McpServer({ name: 'twiggy', version: '0.1.0' });
    registerTwiggyTools(server, userId, runForUser, conversations);
    return server;
  });
  const node = toNodeHandler(handler);

  app.all('/mcp', async (req, res) => {
    const token = extractBearer(req);
    const user = token ? await lookupToken(token) : null;
    if (!token || !user) {
      res.status(401).set('WWW-Authenticate', 'Bearer').end();
      return;
    }
    (req as Request & { auth?: unknown }).auth = {
      token,
      clientId: user.id,
      scopes: [],
      extra: { userId: user.id },
    };
    await node(req, res);
  });

  return app;
}

async function main() {
  const app = await createApp();
  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Twiggy server listening on http://0.0.0.0:${port}`);
  });
}

const isEntrypoint =
  process.argv[1]?.endsWith('index.ts') || process.argv[1]?.endsWith('index.js');
if (isEntrypoint) {
  main().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
