import { randomBytes } from 'node:crypto';
import type { Catalog } from '../data/loader.js';
import { checkDishSafety } from '../domain/guardrails.js';
import type { UserProfile } from '../domain/types.js';
import { CommerceError } from '../services/commerce.js';
import type { PoolLike } from './pool.js';

export interface GroupCartItem {
  readonly dish_id: string;
  readonly name: string;
  readonly price: number;
  readonly quantity: number;
  readonly added_by: string;
}

export interface GroupCartRecord {
  readonly code: string;
  readonly hostUserId: string;
  readonly restaurantId: string | null;
  readonly items: GroupCartItem[];
  readonly closed: boolean;
  readonly expiresAt: string;
}

export interface GroupOrderStore {
  create(hostUserId: string, restaurantId?: string | null): Promise<GroupCartRecord>;
  get(code: string): Promise<GroupCartRecord | null>;
  addItem(
    code: string,
    dishId: string,
    quantity: number,
    addedBy: string,
    catalog: Catalog,
    getHostProfile: (hostUserId: string) => Promise<UserProfile | null>,
  ): Promise<GroupCartRecord>;
  close(code: string, hostUserId: string): Promise<GroupCartRecord>;
}

const GROUP_TTL_MS = 2 * 60 * 60 * 1000;

function makeCode(): string {
  return randomBytes(4).toString('hex');
}

function assertEditable(record: GroupCartRecord | null, nowMs: number): GroupCartRecord {
  if (!record) {
    throw new CommerceError('GROUP_NOT_FOUND', 'Group order link not found.', 404);
  }
  if (record.closed) {
    throw new CommerceError('GROUP_CLOSED', 'This group order is closed.', 409);
  }
  if (Date.parse(record.expiresAt) <= nowMs) {
    throw new CommerceError('GROUP_EXPIRED', 'This group order link has expired.', 410);
  }
  return record;
}

function applyAddItem(
  record: GroupCartRecord,
  dishId: string,
  quantity: number,
  addedBy: string,
  catalog: Catalog,
  host: UserProfile,
): GroupCartRecord {
  const dish = catalog.dishById.get(dishId);
  if (!dish) {
    throw new CommerceError('DISH_NOT_FOUND', `Dish "${dishId}" not found.`, 404);
  }
  const restaurant = catalog.restaurantById.get(dish.restaurant_id);
  if (!restaurant) {
    throw new CommerceError('RESTAURANT_NOT_FOUND', 'Restaurant not found.', 404);
  }
  if (record.restaurantId && record.restaurantId !== restaurant.id) {
    throw new CommerceError(
      'DIFFERENT_RESTAURANT',
      `This group order is for ${record.restaurantId}. All items must be from the same restaurant.`,
      409,
    );
  }
  const safety = checkDishSafety(dish, restaurant, {
    diet: host.diet,
    allergens: host.allergens,
  });
  if (!safety.safe) {
    throw new CommerceError(safety.code, safety.reason, 400);
  }

  const label = addedBy.trim().slice(0, 40) || 'Friend';
  const nextItems = [...record.items];
  const existingIdx = nextItems.findIndex(
    (item) => item.dish_id === dish.id && item.added_by.toLowerCase() === label.toLowerCase(),
  );
  if (existingIdx >= 0) {
    const prev = nextItems[existingIdx]!;
    nextItems[existingIdx] = {
      ...prev,
      quantity: prev.quantity + quantity,
    };
  } else {
    nextItems.push({
      dish_id: dish.id,
      name: dish.name,
      price: dish.price,
      quantity,
      added_by: label,
    });
  }

  return {
    ...record,
    restaurantId: restaurant.id,
    items: nextItems,
  };
}

export class MemoryGroupOrderStore implements GroupOrderStore {
  private readonly records = new Map<string, GroupCartRecord>();
  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  async create(hostUserId: string, restaurantId?: string | null): Promise<GroupCartRecord> {
    const code = makeCode();
    const record: GroupCartRecord = {
      code,
      hostUserId,
      restaurantId: restaurantId ?? null,
      items: [],
      closed: false,
      expiresAt: new Date(this.now() + GROUP_TTL_MS).toISOString(),
    };
    this.records.set(code, record);
    return record;
  }

  async get(code: string): Promise<GroupCartRecord | null> {
    const record = this.records.get(code);
    return record ? { ...record, items: [...record.items] } : null;
  }

  async addItem(
    code: string,
    dishId: string,
    quantity: number,
    addedBy: string,
    catalog: Catalog,
    getHostProfile: (hostUserId: string) => Promise<UserProfile | null>,
  ): Promise<GroupCartRecord> {
    const current = assertEditable(this.records.get(code) ?? null, this.now());
    const host = await getHostProfile(current.hostUserId);
    if (!host) {
      throw new CommerceError('HOST_NOT_FOUND', 'Group order host not found.', 404);
    }
    const updated = applyAddItem(current, dishId, quantity, addedBy, catalog, host);
    this.records.set(code, updated);
    return { ...updated, items: [...updated.items] };
  }

  async close(code: string, hostUserId: string): Promise<GroupCartRecord> {
    const current = this.records.get(code);
    if (!current) {
      throw new CommerceError('GROUP_NOT_FOUND', 'Group order link not found.', 404);
    }
    if (current.hostUserId !== hostUserId) {
      throw new CommerceError('FORBIDDEN', 'Only the host can close or import this group order.', 403);
    }
    const updated: GroupCartRecord = { ...current, closed: true };
    this.records.set(code, updated);
    return { ...updated, items: [...updated.items] };
  }
}

export class DbGroupOrderStore implements GroupOrderStore {
  private readonly pool: PoolLike;
  private readonly now: () => number;

  constructor(pool: PoolLike, now: () => number = () => Date.now()) {
    this.pool = pool;
    this.now = now;
  }

  async create(hostUserId: string, restaurantId?: string | null): Promise<GroupCartRecord> {
    const code = makeCode();
    const expiresAt = new Date(this.now() + GROUP_TTL_MS).toISOString();
    await this.pool.query(
      `insert into group_carts (code, host_user_id, restaurant_id, items, closed, expires_at)
       values ($1, $2, $3, '[]'::jsonb, false, $4::timestamptz)`,
      [code, hostUserId, restaurantId ?? null, expiresAt],
    );
    return {
      code,
      hostUserId,
      restaurantId: restaurantId ?? null,
      items: [],
      closed: false,
      expiresAt,
    };
  }

  async get(code: string): Promise<GroupCartRecord | null> {
    const res = await this.pool.query<{
      code: string;
      host_user_id: string;
      restaurant_id: string | null;
      items: GroupCartItem[];
      closed: boolean;
      expires_at: Date | string;
    }>(
      `select code, host_user_id, restaurant_id, items, closed, expires_at
       from group_carts where code = $1`,
      [code],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      code: row.code,
      hostUserId: row.host_user_id,
      restaurantId: row.restaurant_id,
      items: row.items ?? [],
      closed: row.closed,
      expiresAt: row.expires_at instanceof Date ? row.expires_at.toISOString() : row.expires_at,
    };
  }

  async addItem(
    code: string,
    dishId: string,
    quantity: number,
    addedBy: string,
    catalog: Catalog,
    getHostProfile: (hostUserId: string) => Promise<UserProfile | null>,
  ): Promise<GroupCartRecord> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query<{
        code: string;
        host_user_id: string;
        restaurant_id: string | null;
        items: GroupCartItem[];
        closed: boolean;
        expires_at: Date | string;
      }>(
        `select code, host_user_id, restaurant_id, items, closed, expires_at
         from group_carts where code = $1 for update`,
        [code],
      );
      const row = res.rows[0];
      const current: GroupCartRecord | null = row
        ? {
            code: row.code,
            hostUserId: row.host_user_id,
            restaurantId: row.restaurant_id,
            items: row.items ?? [],
            closed: row.closed,
            expiresAt:
              row.expires_at instanceof Date ? row.expires_at.toISOString() : row.expires_at,
          }
        : null;
      assertEditable(current, this.now());

      const host = await getHostProfile(current!.hostUserId);
      if (!host) {
        throw new CommerceError('HOST_NOT_FOUND', 'Group order host not found.', 404);
      }
      const updated = applyAddItem(current!, dishId, quantity, addedBy, catalog, host);
      await client.query(
        `update group_carts set restaurant_id = $2, items = $3::jsonb where code = $1`,
        [code, updated.restaurantId, JSON.stringify(updated.items)],
      );
      await client.query('COMMIT');
      return updated;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async close(code: string, hostUserId: string): Promise<GroupCartRecord> {
    const current = await this.get(code);
    if (!current) {
      throw new CommerceError('GROUP_NOT_FOUND', 'Group order link not found.', 404);
    }
    if (current.hostUserId !== hostUserId) {
      throw new CommerceError('FORBIDDEN', 'Only the host can close or import this group order.', 403);
    }
    await this.pool.query('update group_carts set closed = true where code = $1', [code]);
    return { ...current, closed: true };
  }
}

/**
 * Public group-cart payload returned to friends.
 * Intentionally omits host email, address, and internal user ID.
 */
export function formatGroupOrderPublic(
  record: GroupCartRecord,
  catalog: Catalog,
  host: UserProfile | null,
) {
  const restaurant = record.restaurantId
    ? catalog.restaurantById.get(record.restaurantId) ?? null
    : null;
  const total = record.items.reduce((sum, item) => sum + item.price * item.quantity, 0);

  const menu =
    restaurant && host
      ? (catalog.dishesByRestaurantId.get(restaurant.id) ?? [])
          .filter((d) =>
            checkDishSafety(d, restaurant, { diet: host.diet, allergens: host.allergens }).safe,
          )
          .map((d) => ({
            dish_id: d.id,
            name: d.name,
            price: d.price,
            rating: d.rating,
          }))
      : [];

  return {
    code: record.code,
    restaurant_id: record.restaurantId,
    restaurant_name: restaurant?.name ?? null,
    is_open: restaurant?.is_open ?? true,
    items: record.items,
    total,
    closed: record.closed,
    expires_at: record.expiresAt,
    menu,
  };
}
