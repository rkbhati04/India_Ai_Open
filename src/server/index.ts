import { conversationRouter } from './conversations.js';
import { ConversationStore } from '../db/conversations.js';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import express, { type Request, type Response } from 'express';
import * as z from 'zod/v4';
import { loadCatalog } from '../data/loader.js';
import { DbAuthService } from '../db/auth.js';
import { loadCatalogFromDb } from '../db/catalog.js';
import { createPool, type PoolLike } from '../db/pool.js';
import { withUser } from '../db/store.js';
import { UnknownAllergenError } from '../domain/allergens.js';
import { CITIES, UnsupportedCityError } from '../domain/cities.js';
import { isGuest, type UserProfile } from '../domain/types.js';
import { AuthError, AuthService, updatedDelivery } from '../services/auth.js';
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

const ClaimBodySchema = z.strictObject({
  replace: z.boolean().optional(),
  delivery: z.strictObject({
    city: z.enum(CITIES),
    address: z.string().trim().min(1).max(200),
  }).optional(),
});
type Claim = z.infer<typeof ClaimBodySchema>;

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

export async function createApp(testPool?: PoolLike, hoursClock?: () => number) {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  let conversations = new ConversationStore();
  let revokeToken: (token: string) => Promise<void>;
  let lookupToken: (token: string | undefined) => Promise<UserProfile | null>;
  let signupFn: (body: z.infer<typeof SignupBodySchema>) => Promise<{ user: UserProfile; token: string }>;
  let loginFn: (body: z.infer<typeof LoginBodySchema>) => Promise<{ user: UserProfile; token: string }>;
  let evalUserFn: (body: z.infer<typeof EvalTokenBodySchema>, guest: boolean) => Promise<{ user: UserProfile; token: string }>;
  let updateProfileFn: (userId: string, patch: z.infer<typeof ProfilePatchBodySchema>) => Promise<UserProfile>;
  let runForUser: RunUserOp;
  let claim: (user: UserProfile, guest: UserProfile, input: Claim) => Promise<boolean>;

  if (testPool || databaseUrl) {
    const pool = testPool ?? createPool(databaseUrl);
    conversations = new ConversationStore(pool);
    const catalog = await loadCatalogFromDb(pool);
    const dbAuth = new DbAuthService(pool);
    const commerce = new CommerceService(catalog, { hoursClock });

    revokeToken = (t) => dbAuth.revokeToken(t);
    lookupToken = (t) => dbAuth.lookupToken(t);
    signupFn = (b) => dbAuth.signup(b);
    loginFn = (b) => dbAuth.login(b);
    evalUserFn = (b, guest) => dbAuth.createEvalUser(b, guest);
    claim = (user, guest, input) => withUser(pool, commerce, user.id,
      (owner, svc, source) => svc.restoreGuest(owner, guest, source, input.replace === true),
      { guestId: guest.id, delivery: input.delivery });
    updateProfileFn = (uid, p) => dbAuth.updateProfile(uid, p);
    runForUser = (uid, op) => withUser(pool, commerce, uid, op);
  } else {
    const catalog = loadCatalog();
    const memAuth = new AuthService();
    const commerce = new CommerceService(catalog, { hoursClock });

    revokeToken = async (t) => memAuth.revokeToken(t);
    lookupToken = async (t) => memAuth.authenticateToken(t);
    signupFn = async (b) => memAuth.signup(b);
    loginFn = async (b) => memAuth.login(b);
    evalUserFn = async (b, guest) => memAuth.createEvalUser(b, guest);
    claim = async (user, guest, { replace, delivery }) => {
      const owner = delivery ? { ...user, ...updatedDelivery(user, delivery) } : user;
      const moved = commerce.restoreGuest(owner, guest, commerce.exportState(guest.id).cart, replace === true);
      if (moved) {
        if (delivery) memAuth.updateProfile(user.id, delivery);
        commerce.evict(guest.id);
      }
      return moved;
    };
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

  const issueSession = (guest: boolean): express.RequestHandler => async (req, res) => {
    const parsed = EvalTokenBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    try {
      const { token } = await evalUserFn(parsed.data, guest);
      res.status(200).json({ token });
    } catch (err) {
      handleApiError(res, err);
    }
  };
  apiRouter.post('/eval/token', evalTokenRateLimit, issueSession(false));
  apiRouter.post('/auth/guest', evalTokenRateLimit, issueSession(true));

  apiRouter.post('/cart/claim', async (req, res) => {
    const user = await lookupToken(extractBearer(req));
    const guest = await lookupToken(req.get('X-Guest-Token'));
    if (!user?.email || !guest) return void res.status(401).json({ error: 'Sign in again to restore the cart.' });
    if (!isGuest(guest)) return void res.status(403).json({ error: 'Only guest carts can be restored.' });
    const input = ClaimBodySchema.safeParse(req.body);
    if (!input.success) return void res.status(400).json({ error: 'Invalid cart request.' });
    try {
      const restored = await claim(user, guest, input.data);
      res.json({ restored });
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
      const data = formatCart(cart);
      res.status(200).json(req.query.include_city === 'true'
        ? { ...data, restaurant_city: cart.restaurant?.city } : data);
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
    if (isGuest(currentUser)) {
      res.status(401).set('WWW-Authenticate', 'Bearer').json({ code: 'LOGIN_REQUIRED', error: 'Sign in to place an order.' });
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

  apiRouter.get('/chat-hint', async (req, res) => {
    const owner = await lookupToken(extractBearer(req));
    res.set('Cache-Control', 'private, no-store');
    if (!owner) return void res.status(401).json({ error: 'Unauthorized' });
    try {
      const hint = owner.email && !isGuest(owner)
        ? await runForUser(owner.id, (user, svc) => svc.chatHint(user))
        : null;
      res.json({ hint });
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

  app.use('/api', apiRouter);

  const handler = createMcpHandler((ctx) => {
    const userId = ctx.authInfo?.extra?.userId as string;
    const server = new McpServer({ name: 'twiggy', version: '0.1.0' });
    registerTwiggyTools(server, userId, runForUser, conversations);
    return server;
  });
  const node = toNodeHandler({
    async fetch(request, options) {
      // Return HTTP 401 before the SDK wraps tool failures in a 200 JSON-RPC response.
      if (options?.authInfo?.extra?.guest && request.method === 'POST') {
        const payload = await request.clone().json().catch(() => null);
        const calls = Array.isArray(payload) ? payload : [payload];
        if (calls.some(call => call?.method === 'tools/call' && call.params?.name === 'place_order')) {
          return Response.json({ code: 'LOGIN_REQUIRED', error: 'Sign in to place an order.' },
            { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } });
        }
      }
      return handler.fetch(request, options);
    },
  });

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
      extra: { userId: user.id, guest: isGuest(user) },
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
