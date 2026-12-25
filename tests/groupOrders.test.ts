import { describe, expect, it } from 'vitest';
import { loadCatalog } from '../src/data/loader.js';
import {
  MemoryGroupOrderStore,
  formatGroupOrderPublic,
} from '../src/db/groupOrders.js';
import { AuthService } from '../src/services/auth.js';
import { CommerceError } from '../src/services/commerce.js';

describe('GroupOrderStore', () => {
  const catalog = loadCatalog();

  function setup() {
    const auth = new AuthService();
    const { user: host } = auth.createEvalUser({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 1000,
    });
    const { user: other } = auth.createEvalUser({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });
    const store = new MemoryGroupOrderStore();
    const getHost = async (id: string) => auth.getProfile(id);
    return { host, other, store, getHost };
  }

  it('creates a shared cart, lets friends add safe dishes, and hides host PII', async () => {
    const { host, store, getHost } = setup();
    const safeDish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'veg' && !d.allergens.includes('peanut');
    })!;

    const group = await store.create(host.id, safeDish.restaurant_id);
    const updated = await store.addItem(group.code, safeDish.id, 2, 'Asha', catalog, getHost);
    expect(updated.items).toHaveLength(1);
    expect(updated.items[0]).toMatchObject({ dish_id: safeDish.id, quantity: 2, added_by: 'Asha' });

    const pub = formatGroupOrderPublic(updated, catalog, host);
    expect(pub.total).toBe(safeDish.price * 2);
    expect('hostUserId' in pub).toBe(false);
    expect(pub.menu.length).toBeGreaterThan(0);
  });

  it('enforces host diet, allergen, closed-restaurant, and single-restaurant rules', async () => {
    const { host, store, getHost } = setup();
    const closedDish = catalog.dishes.find(
      (d) => !catalog.restaurantById.get(d.restaurant_id)!.is_open,
    )!;
    const peanutDish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'veg' && d.allergens.includes('peanut');
    })!;
    const nonvegDish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'nonveg';
    })!;
    const safeDish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'veg' && !d.allergens.includes('peanut');
    })!;
    const otherRestDish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return (
        r.is_open &&
        d.restaurant_id !== safeDish.restaurant_id &&
        d.veg_type === 'veg' &&
        !d.allergens.includes('peanut')
      );
    })!;

    const group = await store.create(host.id);
    await expect(
      store.addItem(group.code, closedDish.id, 1, 'Sam', catalog, getHost),
    ).rejects.toThrow(CommerceError);
    await expect(
      store.addItem(group.code, peanutDish.id, 1, 'Sam', catalog, getHost),
    ).rejects.toThrow(/allergen/i);
    await expect(
      store.addItem(group.code, nonvegDish.id, 1, 'Sam', catalog, getHost),
    ).rejects.toThrow(/not compatible/i);

    await store.addItem(group.code, safeDish.id, 1, 'Sam', catalog, getHost);
    await expect(
      store.addItem(group.code, otherRestDish.id, 1, 'Raj', catalog, getHost),
    ).rejects.toThrow(/same restaurant/i);
  });

  it('prevents non-hosts from closing and rejects additions after close', async () => {
    const { host, other, store, getHost } = setup();
    const safeDish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'veg' && !d.allergens.includes('peanut');
    })!;

    const group = await store.create(host.id, safeDish.restaurant_id);
    await expect(store.close(group.code, other.id)).rejects.toThrow(/Only the host/i);

    await store.close(group.code, host.id);
    await expect(
      store.addItem(group.code, safeDish.id, 1, 'Late', catalog, getHost),
    ).rejects.toThrow(/closed/i);
  });
});
