import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';
import { loadCatalog } from '../src/data/loader.js';
import { DbAuthService, hashApiToken } from '../src/db/auth.js';
import type { PoolClientLike, PoolLike } from '../src/db/pool.js';
import { withUser } from '../src/db/store.js';
import type { UserProfile } from '../src/domain/types.js';
import { CommerceService } from '../src/services/commerce.js';

/**
 * Minimal in-memory Postgres simulator supporting transactions and `FOR UPDATE` row locks
 * so we can test DbAuthService and concurrent withUser serialization in unit tests.
 */
class FakePgPool implements PoolLike {
  readonly users = new Map<string, { id: string; email: string | null; passwordHash: string | null; profile: UserProfile }>();
  readonly tokens = new Map<string, { tokenHash: string; userId: string; expiresAtMs: number }>();
  readonly carts = new Map<string, unknown>();
  readonly confirmations = new Map<string, { id: string; userId: string; data: unknown }>();
  readonly orders = new Map<string, { id: string; userId: string; data: unknown }>();

  private readonly rowLocks = new Map<string, Promise<void>>();
  private readonly lockResolvers = new Map<string, () => void>();

  async acquireUserLock(userId: string): Promise<void> {
    while (this.rowLocks.has(userId)) {
      await this.rowLocks.get(userId);
    }
    let resolve!: () => void;
    const p = new Promise<void>((r) => {
      resolve = r;
    });
    this.rowLocks.set(userId, p);
    this.lockResolvers.set(userId, resolve);
  }

  releaseUserLock(userId: string): void {
    const resolve = this.lockResolvers.get(userId);
    this.rowLocks.delete(userId);
    this.lockResolvers.delete(userId);
    resolve?.();
  }

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    params: readonly unknown[] = [],
  ): Promise<QueryResult<R>> {
    const client = await this.connect();
    try {
      return await client.query<R>(text, params);
    } finally {
      client.release();
    }
  }

  async connect(): Promise<PoolClientLike> {
    let lockedUserId: string | null = null;
    let inTx = false;
    // Snapshot for rollback
    let stagedCart: unknown | undefined;
    let stagedCartDeleted = false;
    const stagedConfs = new Map<string, { id: string; userId: string; data: unknown }>();
    const stagedOrders = new Map<string, { id: string; userId: string; data: unknown }>();

    const pool = this;
    const ok = <R extends QueryResultRow>(rows: R[]): QueryResult<R> => ({
      rows,
      command: '',
      rowCount: rows.length,
      oid: 0,
      fields: [],
    });

    return {
      async query<R extends QueryResultRow = QueryResultRow>(
        text: string,
        params: readonly unknown[] = [],
      ): Promise<QueryResult<R>> {
        const sql = text.trim().toLowerCase();

        if (sql === 'begin') {
          inTx = true;
          return ok([]);
        }
        if (sql === 'commit') {
          if (lockedUserId) {
            if (stagedCartDeleted) pool.carts.delete(lockedUserId);
            else if (stagedCart !== undefined) pool.carts.set(lockedUserId, stagedCart);
            for (const [k, v] of stagedConfs.entries()) pool.confirmations.set(k, v);
            for (const [k, v] of stagedOrders.entries()) pool.orders.set(k, v);
            pool.releaseUserLock(lockedUserId);
            lockedUserId = null;
          }
          inTx = false;
          return ok([]);
        }
        if (sql === 'rollback') {
          if (lockedUserId) {
            pool.releaseUserLock(lockedUserId);
            lockedUserId = null;
          }
          inTx = false;
          return ok([]);
        }

        if (sql.startsWith('select id from users where email')) {
          const email = params[0] as string;
          for (const u of pool.users.values()) {
            if (u.email === email) return ok([{ id: u.id } as unknown as R]);
          }
          return ok([]);
        }

        if (sql.startsWith('select id, password_hash, profile from users where email')) {
          const email = params[0] as string;
          for (const u of pool.users.values()) {
            if (u.email === email) {
              return ok([{ id: u.id, password_hash: u.passwordHash, profile: u.profile } as unknown as R]);
            }
          }
          return ok([]);
        }

        if (sql.startsWith('insert into users')) {
          if (params.length === 2) {
            const [id, profileJson] = params as [string, string];
            pool.users.set(id, { id, email: null, passwordHash: null, profile: JSON.parse(profileJson) });
          } else {
            const [id, email, passwordHash, profileJson] = params as [string, string | null, string | null, string];
            pool.users.set(id, { id, email, passwordHash, profile: JSON.parse(profileJson) });
          }
          return ok([]);
        }

        if (sql.startsWith('update users set profile')) {
          const [id, profileJson] = params as [string, string];
          const u = pool.users.get(id);
          if (u) u.profile = JSON.parse(profileJson);
          return ok([]);
        }

        if (sql.startsWith('insert into api_tokens')) {
          const [tokenHash, userId, expiresAt] = params as [string, string, string];
          pool.tokens.set(tokenHash, { tokenHash, userId, expiresAtMs: Date.parse(expiresAt) });
          return ok([]);
        }

        if (sql.startsWith('delete from api_tokens')) {
          pool.tokens.delete(params[0] as string);
          return ok([]);
        }
        if (sql.includes('from api_tokens')) {
          const tokenHash = params[0] as string;
          const t = pool.tokens.get(tokenHash);
          if (!t || t.expiresAtMs <= Date.now()) return ok([]);
          const u = pool.users.get(t.userId);
          return u ? ok([{ profile: u.profile } as unknown as R]) : ok([]);
        }

        if (sql === 'select profile from users where id = $1 for update') {
          const userId = params[0] as string;
          if (inTx) {
            await pool.acquireUserLock(userId);
            lockedUserId = userId;
          }
          const u = pool.users.get(userId);
          return u ? ok([{ profile: u.profile } as unknown as R]) : ok([]);
        }

        if (sql === 'select profile from users where id = $1') {
          const userId = params[0] as string;
          const u = pool.users.get(userId);
          return u ? ok([{ profile: u.profile } as unknown as R]) : ok([]);
        }

        if (sql === "select data->'is_open' as available, data->>'open_hours' as hours from restaurants where id = $1 for share") {
          return ok([{ available: true, hours: '10:00-23:00' } as unknown as R]);
        }
        if (sql === 'select data from carts where user_id = $1') {
          const userId = params[0] as string;
          const c = pool.carts.get(userId);
          return c ? ok([{ data: c } as unknown as R]) : ok([]);
        }

        if (sql === 'select data from order_confirmations where user_id = $1') {
          const userId = params[0] as string;
          const rows = [...pool.confirmations.values()]
            .filter((c) => c.userId === userId)
            .map((c) => ({ data: c.data } as unknown as R));
          return ok(rows);
        }

        if (sql === 'select data from orders where user_id = $1') {
          const userId = params[0] as string;
          const rows = [...pool.orders.values()]
            .filter((o) => o.userId === userId)
            .map((o) => ({ data: o.data } as unknown as R));
          return ok(rows);
        }

        if (sql.startsWith('insert into carts')) {
          const [, dataJson] = params as [string, string];
          stagedCart = JSON.parse(dataJson);
          stagedCartDeleted = false;
          return ok([]);
        }

        if (sql.startsWith('delete from carts')) {
          stagedCartDeleted = true;
          return ok([]);
        }

        if (sql.startsWith('insert into order_confirmations')) {
          const [id, userId, dataJson] = params as [string, string, string];
          stagedConfs.set(id, { id, userId, data: JSON.parse(dataJson) });
          return ok([]);
        }

        if (sql.startsWith('insert into orders')) {
          const [id, userId, dataJson] = params as [string, string, string];
          stagedOrders.set(id, { id, userId, data: JSON.parse(dataJson) });
          return ok([]);
        }

        throw new Error(`Unhandled fake SQL: ${text}`);
      },
      release() {
        if (lockedUserId) {
          pool.releaseUserLock(lockedUserId);
          lockedUserId = null;
        }
      },
    };
  }

  async end(): Promise<void> {}
}

describe('DbAuthService & withUser', () => {
  const catalog = loadCatalog();

  it('stores only sha256(token) and supports signup/login/eval/lookup', async () => {
    const pool = new FakePgPool();
    const auth = new DbAuthService(pool);

    const { user, token } = await auth.createEvalUser({
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Bengaluru',
      budget: 500,
    });

    expect(pool.tokens.has(token)).toBe(false);
    expect(pool.tokens.has(hashApiToken(token))).toBe(true);
    expect((await auth.lookupToken(token))?.id).toBe(user.id);
    expect(await auth.lookupToken('bad-token')).toBeNull();

    const signed = await auth.signup({
      email: 'db@example.com',
      password: 'test passphrase 123',
      city: 'Mumbai',
      diet: 'jain',
    });
    const logged = await auth.login({
      email: 'db@example.com',
      password: 'test passphrase 123',
    });
    expect(logged.user.id).toBe(signed.user.id);
    await auth.revokeToken(signed.token);
    expect(await auth.lookupToken(signed.token)).toBeNull();
    expect((await auth.lookupToken(logged.token))?.id).toBe(signed.user.id);
  });

  it('recovers checkout stages and a single receipt across fresh service instances', async () => {
    const pool = new FakePgPool();
    const { user } = await new DbAuthService(pool).createEvalUser({
      diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500,
    });
    const run = <T>(op: (svc: CommerceService) => T) =>
      withUser(pool, new CommerceService(catalog, { hoursClock: () => Date.parse('2026-12-25T19:00:00+05:30') }), user.id, (_, svc) => op(svc));
    const conversationId = 'test-chat';
    await run(s => s.addToCart(user, { dishId: 'D0001', quantity: 50 }));
    const { confirmationId } = await run(s => s.previewOrder(user, { conversationId, version: 1 }));
    await run(s => s.advanceCheckout(user, conversationId, 1, confirmationId, 'extra'));
    expect(await run(s => s.checkoutStatus(user, conversationId))).toMatchObject({ stage: 'extra', version: 2 });
    const place = () => run(s => s.placeOrder(user, {
      confirmationId, checkout: { conversationId, version: 2 },
      highValueConfirmed: true, overBudgetConfirmed: true,
    }));
    const outcomes = await Promise.allSettled([place(), place()]);
    expect(outcomes.filter(o => o.status === 'fulfilled')).toHaveLength(1);
    expect(pool.orders.size).toBe(1);
    expect(await run(s => s.checkoutStatus(user, conversationId))).toMatchObject({
      stage: 'placed', orderId: [...pool.orders.keys()][0],
    });
  });

  it('serializes parallel place_order calls via row lock so only one order is created', async () => {
    const pool = new FakePgPool();
    const auth = new DbAuthService(pool);
    const commerce = new CommerceService(catalog, { hoursClock: () => Date.parse('2026-12-25T19:00:00+05:30'), stepMs: 60_000 });

    const { user } = await auth.createEvalUser({
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Bengaluru',
      budget: 500,
    });

    await withUser(pool, commerce, user.id, (u, svc) =>
      svc.addToCart(u, { dishId: 'D0001', quantity: 1 }),
    );
    const preview = await withUser(pool, commerce, user.id, (u, svc) =>
      svc.previewOrder(u),
    );

    const results = await Promise.allSettled([
      withUser(pool, commerce, user.id, (u, svc) =>
        svc.placeOrder(u, { confirmationId: preview.confirmationId }),
      ),
      withUser(pool, commerce, user.id, (u, svc) =>
        svc.placeOrder(u, { confirmationId: preview.confirmationId }),
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(pool.orders.size).toBe(1);
  });
});
