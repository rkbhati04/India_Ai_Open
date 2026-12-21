import { toNodeHandler } from '@modelcontextprotocol/node';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import express, { type Request, type Response } from 'express';
import * as z from 'zod/v4';
import { loadCatalog } from '../data/loader.js';
import { DbAuthService } from '../db/auth.js';
import { loadCatalogFromDb } from '../db/catalog.js';
import { createPool } from '../db/pool.js';
import { withUser } from '../db/store.js';
import { UnknownAllergenError } from '../domain/allergens.js';
import { UnsupportedCityError } from '../domain/cities.js';
import type { UserProfile } from '../domain/types.js';
import { AuthError, AuthService } from '../services/auth.js';
import { CommerceError, CommerceService } from '../services/commerce.js';
import { type RunUserOp, registerTwiggyTools } from './tools.js';

const DietEnum = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);

const EvalTokenBodySchema = z.object({
  diet: DietEnum,
  allergens: z.array(z.string()).optional(),
  city: z.string().min(1),
  budget: z.number().positive().optional(),
});

const SignupBodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  city: z.string().min(1),
  address: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  diet: DietEnum,
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.number().positive().optional(),
});

const LoginBodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const ProfilePatchBodySchema = z.object({
  city: z.string().min(1).optional(),
  address: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  diet: DietEnum.optional(),
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.number().positive().optional(),
});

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

export async function createApp() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  let lookupToken: (token: string | undefined) => Promise<UserProfile | null>;
  let signupFn: (body: z.infer<typeof SignupBodySchema>) => Promise<{ user: UserProfile; token: string }>;
  let loginFn: (body: z.infer<typeof LoginBodySchema>) => Promise<{ user: UserProfile; token: string }>;
  let evalUserFn: (body: z.infer<typeof EvalTokenBodySchema>) => Promise<{ user: UserProfile; token: string }>;
  let updateProfileFn: (userId: string, patch: z.infer<typeof ProfilePatchBodySchema>) => Promise<UserProfile>;
  let runForUser: RunUserOp;

  if (databaseUrl) {
    const pool = createPool(databaseUrl);
    const catalog = await loadCatalogFromDb(pool);
    const dbAuth = new DbAuthService(pool);
    const commerce = new CommerceService(catalog);

    lookupToken = (t) => dbAuth.lookupToken(t);
    signupFn = (b) => dbAuth.signup(b);
    loginFn = (b) => dbAuth.login(b);
    evalUserFn = (b) => dbAuth.createEvalUser(b);
    updateProfileFn = (uid, p) => dbAuth.updateProfile(uid, p);
    runForUser = (uid, op) => withUser(pool, commerce, uid, op);
  } else {
    const catalog = loadCatalog();
    const memAuth = new AuthService();
    const commerce = new CommerceService(catalog);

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

  app.get('/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  // Mount JSON parser only on /api, never on /mcp
  const apiRouter = express.Router();
  apiRouter.use(express.json());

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

  apiRouter.post('/auth/login', async (req, res) => {
    const parsed = LoginBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    try {
      res.status(200).json(await loginFn(parsed.data));
    } catch (err) {
      handleApiError(res, err);
    }
  });

  apiRouter.post('/eval/token', async (req, res) => {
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

  app.use('/api', apiRouter);

  const handler = createMcpHandler((ctx) => {
    const userId = ctx.authInfo?.extra?.userId as string;
    const server = new McpServer({ name: 'twiggy', version: '0.1.0' });
    registerTwiggyTools(server, userId, runForUser);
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
