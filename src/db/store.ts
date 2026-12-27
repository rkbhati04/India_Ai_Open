import { CommerceError } from '../services/commerce.js';
import type { UserProfile } from '../domain/types.js';
import { AuthError, updatedDelivery } from '../services/auth.js';
import type {
  CommerceService,
  SerializedCart,
  SerializedConfirmation,
  SerializedOrder,
} from '../services/commerce.js';
import type { PoolLike } from './pool.js';

/**
 * Runs `op` for `userId` inside a PostgreSQL transaction with a `FOR UPDATE` row lock
 * on `users`. Hydrates CommerceService, executes `op` synchronously (no await in between),
 * exports and persists updated state, and evicts memory before releasing the lock.
 */
export async function withUser<T>(
  pool: PoolLike,
  commerce: CommerceService,
  userId: string,
  op: (user: UserProfile, svc: CommerceService, source: SerializedCart | null) => T,
  claim?: { guestId: string; delivery?: Pick<UserProfile, 'city' | 'address'> },
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const userRes = await client.query<{ profile: UserProfile }>(
      'select profile from users where id = $1 for update',
      [userId],
    );
    const user = userRes.rows[0]?.profile;
    if (!user) {
      throw new AuthError('User not found.', 404);
    }

    // Destination is always registered, source always guest. Lock in that order.
    const guestId = claim?.guestId;
    let source: SerializedCart | null = null;
    if (guestId) {
      await client.query('select id from users where id = $1 for update', [guestId]);
      const guestCart = await client.query<{ data: SerializedCart }>(
        'select data from carts where user_id = $1', [guestId]);
      source = guestCart.rows[0]?.data ?? null;
    }

    const cartRes = await client.query<{ data: SerializedCart }>(
      'select data from carts where user_id = $1',
      [userId],
    );
    const confRes = await client.query<{ data: SerializedConfirmation }>(
      'select data from order_confirmations where user_id = $1',
      [userId],
    );
    const orderRes = await client.query<{ data: SerializedOrder }>(
      'select data from orders where user_id = $1',
      [userId],
    );

    // Validate using the proposed destination. Persist it only with a successful transfer.
    const delivery = claim?.delivery;
    const owner = delivery ? { ...user, ...updatedDelivery(user, delivery) } : user;
    let result: T;
    let nextState;
    try {
      // Synchronous critical section: no `await` between hydrate and evict
      commerce.hydrate(userId, {
        cart: cartRes.rows[0]?.data ?? null,
        confirmations: confRes.rows.map((r) => r.data),
        orders: orderRes.rows.map((r) => r.data),
      });
      result = op(owner, commerce, source);
      nextState = commerce.exportState(userId);
    } finally {
      commerce.evict(userId);
    }

    // The catalog is loaded at startup. Recheck the live restaurant flag and
    // hold a shared row lock through commit for additions, previews and orders.
    // A closure must never block removing items, cancellation or tracking.
    const before = cartRes.rows[0]?.data;
    const after = nextState.cart;
    const added = after?.restaurantId && Object.entries(after.items)
      .some(([id, qty]) => qty > (before?.items[id] ?? 0));
    const existing = new Map(confRes.rows.map(r => [r.data.id, r.data]));
    const preview = nextState.confirmations.find(c => !existing.has(c.id) ||
      (c.used && !existing.get(c.id)?.used));
    const restaurantId = preview?.restaurantId ?? (added ? after?.restaurantId : undefined);
    if (restaurantId) {
      const live = await client.query<{ available: boolean; hours: string }>(
        "select data->'is_open' as available, data->>'open_hours' as hours from restaurants where id = $1 for share", [restaurantId],
      );
      if (live.rows[0]?.available !== true || !live.rows[0].hours || !commerce.canAcceptOrder(live.rows[0].hours)) {
        throw new CommerceError('RESTAURANT_CLOSED', 'This restaurant is closed.', 400);
      }
    }

    if (nextState.cart) {
      await client.query(
        `insert into carts (user_id, data) values ($1, $2::jsonb)
         on conflict (user_id) do update set data = excluded.data`,
        [userId, JSON.stringify(nextState.cart)],
      );
    } else {
      await client.query('delete from carts where user_id = $1', [userId]);
    }

    for (const conf of nextState.confirmations) {
      await client.query(
        `insert into order_confirmations (id, user_id, data) values ($1, $2, $3::jsonb)
         on conflict (id) do update set data = excluded.data`,
        [conf.id, userId, JSON.stringify(conf)],
      );
    }

    for (const order of nextState.orders) {
      await client.query(
        `insert into orders (id, user_id, data) values ($1, $2, $3::jsonb)
         on conflict (id) do update set data = excluded.data`,
        [order.id, userId, JSON.stringify(order)],
      );
    }

    if (guestId && source && result === true) {
      if (delivery) await client.query('update users set profile = $2::jsonb where id = $1',
        [userId, JSON.stringify(owner)]);
      await client.query('delete from carts where user_id = $1', [guestId]);
    }
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors if connection already closed
    }
    throw err;
  } finally {
    client.release();
  }
}
