import { describe, expect, it } from 'vitest';
import { loadCatalog } from '../src/data/loader.js';
import { resolveCoordinates } from '../src/domain/cities.js';
import { AuthService } from '../src/services/auth.js';
import { CommerceError, CommerceService } from '../src/services/commerce.js';
import { calculateEtaMinutes } from '../src/services/eta.js';

describe('CommerceService', () => {
  const catalog = loadCatalog();

  function setup(nowFn = () => Date.now()) {
    const auth = new AuthService();
    const commerce = new CommerceService(catalog, {
      stepMs: 60_000,
      now: nowFn,
      hoursClock: () => Date.parse('2026-12-25T19:00:00+05:30'),
    });
    const { user: vegUser } = auth.createEvalUser({
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Bengaluru',
      budget: 500,
    });
    const { user: otherUser } = auth.createEvalUser({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 5000,
    });
    return { auth, commerce, vegUser, otherUser };
  }

  it('suggests a current, eligible dish only after two personal deliveries', () => {
    let now = Date.now();
    const { commerce, otherUser: user, vegUser } = setup(() => now);
    function place(dishId: string, quantity = 1) {
      commerce.addToCart(user, { dishId, quantity });
      const { confirmationId } = commerce.previewOrder(user);
      return commerce.placeOrder(user, { confirmationId, highValueConfirmed: true, overBudgetConfirmed: true });
    }
    expect(commerce.chatHint(user)).toBeNull();
    place('D0001', 3);
    now += 600_000;
    expect(commerce.chatHint(user)).toBeNull();
    commerce.cancelOrder(user, place('D0001').id);
    now += 600_000;
    place('D0002');
    expect(commerce.chatHint(user)).toBeNull();
    now += 600_000;
    expect(commerce.chatHint(user)?.dish).toBe(catalog.dishById.get('D0002')!.name);
    place('D0001');
    now += 600_000;
    place('D0002');
    now += 600_000;
    place('D0001');
    now += 600_000;
    expect(commerce.chatHint(user)?.dish).toBe(catalog.dishById.get('D0001')!.name);
    expect(commerce.chatHint(vegUser)).toBeNull();
    expect(commerce.chatHint({ ...user, defaultBudget: 1 })).toBeNull();
    expect(commerce.chatHint({ ...user, city: 'Delhi' })).toBeNull();
  });

  it('binds extra approval to one user, conversation and version and retains the receipt', () => {
    let now = Date.now();
    const { commerce, vegUser: user, otherUser } = setup(() => now);
    commerce.addToCart(user, { dishId: 'D0001', quantity: 10 });
    const checkout = { conversationId: 'chat', version: 2 };
    const { confirmationId } = commerce.previewOrder(user, checkout);
    const flags = { highValueConfirmed: true, overBudgetConfirmed: true };
    const input = { confirmationId, checkout, ...flags };
    expect(commerce.checkoutStatus(otherUser, 'chat')).toBeNull();
    expect(() => commerce.advanceCheckout(otherUser, 'chat', 2, confirmationId, 'extra')).toThrow();
    for (const binding of [undefined, { ...checkout, version: 1 }, { ...checkout, conversationId: 'other' }]) {
      expect(() => commerce.placeOrder(user, { ...input, checkout: binding })).toThrowError(
        expect.objectContaining({ code: 'CHECKOUT_CHANGED' }));
    }
    expect(() => commerce.placeOrder(user, input)).toThrowError(
      expect.objectContaining({ code: 'EXTRA_CONFIRMATION_REQUIRED' }));
    expect(commerce.advanceCheckout(user, 'chat', 2, confirmationId, 'repeat')).toMatchObject({
      stage: 'confirm', version: 3,
    });
    expect(() => commerce.advanceCheckout(user, 'chat', 2, confirmationId, 'extra')).toThrow();
    expect(commerce.advanceCheckout(user, 'chat', 3, confirmationId, 'extra')).toMatchObject({
      stage: 'extra', version: 4,
    });
    expect(() => commerce.advanceCheckout(user, 'chat', 4, confirmationId, 'extra')).toThrow();
    const next = commerce.advanceCheckout(user, 'chat', 4, confirmationId, 'repeat');
    expect(next).toMatchObject({ stage: 'extra', version: 5 });
    const final = { ...input, checkout: { ...checkout, version: next.version } };
    expect(() => commerce.placeOrder(user, input)).toThrow();
    expect(() => commerce.placeOrder(user, { ...final, highValueConfirmed: false })).toThrow();
    expect(() => commerce.placeOrder(user, { ...final, overBudgetConfirmed: false })).toThrow();
    const order = commerce.placeOrder(user, final);
    now += 600_000;
    commerce.hydrate(user.id, JSON.parse(JSON.stringify(commerce.exportState(user.id))));
    expect(commerce.checkoutStatus(user, 'chat')).toMatchObject({ stage: 'placed', orderId: order.id });
    expect(() => commerce.placeOrder(user, final)).toThrowError(
      expect.objectContaining({ code: 'CONFIRMATION_USED' }));
    expect(commerce.listOrders(user)).toHaveLength(1);
  });

  it('ignores storage order, rejects superseded previews and invalidates competing checkouts', () => {
    const { commerce, otherUser: user } = setup();
    commerce.addToCart(user, { dishId: 'D0001' });
    const first = { conversationId: 'a', version: 1 };
    const second = { ...first, version: 2 };
    const old = commerce.previewOrder(user, first);
    const fresh = commerce.previewOrder(user, second);
    const external = commerce.previewOrder(user);
    commerce.previewOrder(user, { conversationId: 'b', version: 1 });
    const state = commerce.exportState(user.id);
    commerce.hydrate(user.id, { ...state, confirmations: [...state.confirmations].reverse() });
    expect(() => commerce.previewOrder(user, first)).toThrow();
    expect(() => commerce.placeOrder(user, { confirmationId: old.confirmationId, checkout: first })).toThrow();
    expect(() => commerce.placeOrder(user, { confirmationId: external.confirmationId, checkout: second })).toThrow();
    expect(() => commerce.advanceCheckout(user, 'a', 2, fresh.confirmationId, 'extra')).toThrow();
    expect(commerce.checkoutStatus(user, 'a')).toMatchObject({ stage: 'confirm', preview: fresh });
    commerce.placeOrder(user, { confirmationId: fresh.confirmationId, checkout: second });
    expect(commerce.checkoutStatus(user, 'b')?.stage).toBe('invalid');
    expect(() => commerce.placeOrder(user, { confirmationId: external.confirmationId })).toThrowError(
      expect.objectContaining({ code: 'CART_CHANGED' }));
  });

  it.each(['cancel', 'expire', 'edit', 'profile'])('invalidates checkout upon %s', reason => {
    let now = Date.now();
    const { commerce, otherUser: user } = setup(() => now);
    commerce.addToCart(user, { dishId: 'D0001' });
    const checkout = { conversationId: 'a', version: 1 };
    const { confirmationId } = commerce.previewOrder(user, checkout);
    if (reason === 'cancel') commerce.advanceCheckout(user, 'a', 1, confirmationId, 'cancel');
    if (reason === 'expire') now += 300_000;
    if (reason === 'edit') commerce.addToCart(user, { dishId: 'D0001' });
    const profile = reason === 'profile' ? { ...user, address: 'New address' } : user;
    expect(commerce.checkoutStatus(profile, 'a')?.stage).toBe('invalid');
    expect(() => commerce.placeOrder(user, { confirmationId, checkout })).toThrow();
    expect(commerce.listOrders(user)).toHaveLength(0);
  });

  it('tightens bound preview filters without persisting them on the shared cart', () => {
    const { commerce, otherUser: user } = setup();
    commerce.addToCart(user, { dishId: 'D0002' });
    const before = commerce.addToCart(user, { dishId: 'D0003' });
    const checkout = { conversationId: 'chat', version: 2 };
    for (const [code, constraints] of [
      ['ALLERGEN_VIOLATION', { allergens: ['gluten'] }],
      ['DIET_VIOLATION', { diet: 'veg' }],
      ['OVER_BUDGET', { maxTotal: 1 }],
      ['ETA_EXCEEDED', { maxEtaMinutes: 1 }],
    ] as const) {
      expect(() => commerce.previewOrder(user, checkout, constraints)).toThrowError(expect.objectContaining({ code }));
    }
    expect(commerce.checkoutStatus(user, 'chat')).toBeNull();
    const preview = commerce.previewOrder(user, checkout, { maxTotal: before.totalAmount });
    expect(commerce.viewCart(user)).toEqual(before);
    expect(commerce.checkoutStatus(user, 'chat')?.stage).toBe('confirm');
    commerce.viewCart(user, { maxTotal: 1 });
    expect(() => commerce.previewOrder(user, { ...checkout, version: 3 }, { maxTotal: 9999 })).toThrowError(
      expect.objectContaining({ code: 'OVER_BUDGET' }));
    expect(commerce.checkoutStatus(user, 'chat')?.stage).toBe('invalid');
    expect(commerce.previewOrder(user).overBudget).toBe(true);
    expect(() => commerce.placeOrder(user, { confirmationId: preview.confirmationId, checkout })).toThrow();
  });

  it('atomically transfers quantities, merges a destination and rejects stale retries', () => {
    const { commerce, otherUser: user, vegUser } = setup();
    commerce.addToCart(user, { dishId: 'D0001', quantity: 2, expectedItems: [] });
    commerce.addToCart(user, { dishId: 'D0003' });
    const { confirmationId } = commerce.previewOrder(user);
    const edit = {
      dishId: 'D0003', replaceDishId: 'D0001',
      expectedItems: [{ dishId: 'D0003', quantity: 1 }, { dishId: 'D0001', quantity: 2 }],
    };
    expect(() => commerce.addToCart(vegUser, edit)).toThrowError(
      expect.objectContaining({ code: 'CART_CHANGED' }));
    const after = commerce.addToCart(user, edit);
    expect(after.items.map(i => [i.dish.id, i.quantity])).toEqual([['D0003', 3]]);
    expect(() => commerce.addToCart(user, edit)).toThrowError(
      expect.objectContaining({ code: 'CART_CHANGED' }));
    expect(() => commerce.placeOrder(user, { confirmationId })).toThrowError(
      expect.objectContaining({ code: 'CART_CHANGED' }));
    expect(commerce.viewCart(user)).toEqual(after);
    expect(commerce.viewCart(vegUser).items).toEqual([]);
  });

  it('preserves all lines, constraints and preview when any part of a swap fails', () => {
    const { commerce, vegUser: user } = setup();
    commerce.addToCart(user, { dishId: 'D0001' });
    const before = commerce.addToCart(user, { dishId: 'D0003' });
    const { confirmationId } = commerce.previewOrder(user);
    const same = { dishId: 'D0001', quantity: 1 };
    for (const [code, overrides] of [
      ['CART_CHANGED', { expectedItems: [same, same] }],
      ['CART_CHANGED', { expectedItems: [same, { dishId: 'D0003', quantity: 2 }] }],
      ['INVALID_REPLACEMENT', { replaceDishId: 'D0006' }],
      ['INVALID_REPLACEMENT', { dishId: 'D0001' }],
      ['INVALID_REPLACEMENT', { dishId: 'D0026', replaceCart: true }],
      ['INVALID_REPLACEMENT', { dishId: 'D0026' }],
      ['INVALID_QUANTITY', { mode: 'set', quantity: 0 }],
      ['DIET_VIOLATION', { dishId: 'D0002' }],
      ['ALLERGEN_VIOLATION', { dishId: 'D0010' }],
      ['ALLERGEN_VIOLATION', { extraAllergens: ['gluten'] }],
      ['OVER_BUDGET', { maxTotal: 1 }],
      ['ETA_EXCEEDED', { maxEtaMinutes: 1 }],
    ] as const) {
      expect(() => commerce.addToCart(user, {
        dishId: 'D0005', replaceDishId: 'D0001', ...overrides,
      })).toThrowError(expect.objectContaining({ code }));
      expect(commerce.viewCart(user)).toEqual(before);
    }
    expect(commerce.placeOrder(user, { confirmationId, overBudgetConfirmed: true }).status).toBe('PLACED');
  });

  it('returns the single-dish cart ETA for each displayed match including R073 Jeera Rice', () => {
    const { commerce, vegUser } = setup();
    const results = commerce.searchRestaurants(vegUser, { maxPrice: 300, limit: 20 });
    const cafe = results.find(r => r.restaurant.id === 'R073')!;
    const rice = cafe.matchingDishes.find(d => d.name === 'Jeera Rice' && d.price === 272)!;
    expect(rice.etaMinutes).toBe(37);
    for (const result of results) {
      expect(result.etaMinutes).toBe(Math.min(...result.matchingDishes.map(d => d.etaMinutes)));
      for (const dish of result.matchingDishes) {
        const cart = commerce.addToCart(vegUser, { dishId: dish.id, mode: 'set', quantity: 1 });
        expect(dish.etaMinutes).toBe(cart.etaMinutes);
        commerce.addToCart(vegUser, { dishId: dish.id, mode: 'set', quantity: 0 });
      }
    }
  });

  it('distinguishes invalidation from use even after restoring quantities and reloading state', () => {
    const { commerce, vegUser: user, otherUser } = setup();
    const set = (quantity: number) => commerce.addToCart(user, { dishId: 'D0001', mode: 'set', quantity });
    set(8);
    const old = commerce.previewOrder(user);
    set(1);
    const removed = commerce.previewOrder(user);
    set(0);
    set(8);
    commerce.hydrate(user.id, JSON.parse(JSON.stringify(commerce.exportState(user.id))));
    const approvals = { highValueConfirmed: true, overBudgetConfirmed: true };
    for (const { confirmationId } of [old, removed]) {
      expect(() => commerce.placeOrder(otherUser, { confirmationId })).toThrowError(
        expect.objectContaining({ code: 'INVALID_CONFIRMATION' }));
      expect(() => commerce.placeOrder(user, { confirmationId, ...approvals })).toThrowError(
        expect.objectContaining({ code: 'CART_CHANGED', statusCode: 409 }));
    }
    expect(commerce.listOrders(user)).toHaveLength(0);
    const fresh = commerce.previewOrder(user);
    commerce.placeOrder(user, { confirmationId: fresh.confirmationId, ...approvals });
    set(1);
    expect(() => commerce.placeOrder(user, { confirmationId: fresh.confirmationId })).toThrowError(
      expect.objectContaining({ code: 'CONFIRMATION_USED' }));
  });

  it('temporary search and menu filters protect the profile and leave the cart and preview unchanged', () => {
    const { commerce, otherUser: user, vegUser } = setup();
    const before = commerce.addToCart(user, { dishId: 'D0001', constraints: { maxTotal: 500 } });
    const { confirmationId } = commerce.previewOrder(user);
    const options = { temporaryFilters: true, constraints: { diet: 'veg', allergens: ['peanuts'] } } as const;
    const results = commerce.searchRestaurants(user, options);
    const menu = commerce.getMenu(user, { ...options, restaurantId: 'R001', safeOnly: true });
    const dishes = [...results.flatMap(r => r.matchingDishes), ...menu.dishes.map(i => i.dish)];
    expect(dishes.length).toBeGreaterThan(0);
    expect(dishes.every(d => d.veg_type === 'veg' && !d.allergens.includes('peanut'))).toBe(true);
    expect(commerce.viewCart(user)).toEqual(before);
    expect(commerce.placeOrder(user, { confirmationId }).status).toBe('PLACED');
    const relaxed = commerce.searchRestaurants(vegUser, { temporaryFilters: true, constraints: { diet: 'nonveg' } });
    expect(relaxed.flatMap(r => r.matchingDishes).every(d =>
      d.veg_type === 'veg' && !d.allergens.includes('peanut'))).toBe(true);
  });

  it('searches open restaurants in user city without leaking descriptions', () => {
    const { commerce, vegUser } = setup();
    const results = commerce.searchRestaurants(vegUser, {
      maxPrice: 350,
      minRating: 4.0,
    });

    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.restaurant.city).toBe('Bengaluru');
      expect(r.restaurant.is_open).toBe(true);
      expect('description' in r.restaurant).toBe(false);
      for (const d of r.matchingDishes) {
        expect(d.veg_type).toBe('veg');
        expect(d.allergens).not.toContain('peanut');
        expect(d.price).toBeLessThanOrEqual(350);
      }
    }
  });

  it('getMenu ETA uses max dish prep_minutes (per spec)', () => {
    const { commerce, vegUser } = setup();
    const restaurant = catalog.restaurantById.get('R001')!;
    const dishes = catalog.dishesByRestaurantId.get(restaurant.id)!;
    const maxPrep = Math.max(...dishes.map((d) => d.prep_minutes));
    const minPrep = Math.min(...dishes.map((d) => d.prep_minutes));
    expect(maxPrep).toBeGreaterThan(minPrep);

    const expected = calculateEtaMinutes(
      maxPrep,
      resolveCoordinates(vegUser.city, vegUser.lat, vegUser.lng),
      { lat: restaurant.lat, lng: restaurant.lng },
    );
    const menu = commerce.getMenu(vegUser, { restaurantId: restaurant.id });
    expect(menu.etaMinutes).toBe(expected.etaMinutes);
  });

  it('supports cart add, set, removal, and single-restaurant check', () => {
    const { commerce, vegUser } = setup();
    const safeVegDish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'veg' && !d.allergens.includes('peanut');
    })!;

    const cart1 = commerce.addToCart(vegUser, { dishId: safeVegDish.id, quantity: 2 });
    expect(cart1.items).toHaveLength(1);
    expect(cart1.items[0]?.quantity).toBe(2);
    expect(cart1.totalAmount).toBe(safeVegDish.price * 2);

    const cart2 = commerce.addToCart(vegUser, {
      dishId: safeVegDish.id,
      quantity: 3,
      mode: 'set',
    });
    expect(cart2.items[0]?.quantity).toBe(3);

    const cart3 = commerce.addToCart(vegUser, {
      dishId: safeVegDish.id,
      quantity: 0,
      mode: 'set',
    });
    expect(cart3.items).toHaveLength(0);
    expect(cart3.restaurant).toBeNull();
  });

  it('blocks closed restaurants, diet violations, allergen conflicts, and budget traps', () => {
    const { commerce, vegUser } = setup();

    const closedDish = catalog.dishes.find(
      (d) => !catalog.restaurantById.get(d.restaurant_id)!.is_open,
    )!;
    expect(() =>
      commerce.addToCart(vegUser, { dishId: closedDish.id, quantity: 1 }),
    ).toThrow(CommerceError);

    const nonvegDish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'nonveg';
    })!;
    expect(() =>
      commerce.addToCart(vegUser, { dishId: nonvegDish.id, quantity: 1 }),
    ).toThrow(/not compatible/i);

    const peanutDish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'veg' && d.allergens.includes('peanut');
    })!;
    expect(() =>
      commerce.addToCart(vegUser, { dishId: peanutDish.id, quantity: 1 }),
    ).toThrow(/allergen/i);

    const safeDish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'veg' && !d.allergens.includes('peanut');
    })!;
    expect(() =>
      commerce.addToCart(vegUser, {
        dishId: safeDish.id,
        quantity: 1,
        maxTotal: safeDish.price - 1,
      }),
    ).toThrow(/exceeding/i);
  });

  it('enforces preview -> place confirmationId, expiry, cart-hash, and >2000 gate', () => {
    let fakeNow = 1_000_000;
    const { commerce, otherUser, vegUser } = setup(() => fakeNow);

    const expensiveDish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.price >= 250;
    })!;

    const qty = Math.ceil(2100 / expensiveDish.price);
    commerce.addToCart(otherUser, { dishId: expensiveDish.id, quantity: qty });
    const preview = commerce.previewOrder(otherUser);

    expect(preview.totalAmount).toBeGreaterThan(2000);
    expect(preview.requiresHighValueConfirmation).toBe(true);

    // Wrong user cannot use otherUser's confirmationId
    expect(() =>
      commerce.placeOrder(vegUser, {
        confirmationId: preview.confirmationId,
        highValueConfirmed: true,
      }),
    ).toThrow(CommerceError);

    // Cannot place >2000 order without highValueConfirmed=true
    expect(() =>
      commerce.placeOrder(otherUser, { confirmationId: preview.confirmationId }),
    ).toThrow(/2,000/);

    // Expired confirmation fails
    fakeNow += 10 * 60 * 1000;
    expect(() =>
      commerce.placeOrder(otherUser, {
        confirmationId: preview.confirmationId,
        highValueConfirmed: true,
      }),
    ).toThrow(/expired/i);

    // Fresh preview succeeds and cannot be reused
    const fresh = commerce.previewOrder(otherUser);
    const order = commerce.placeOrder(otherUser, {
      confirmationId: fresh.confirmationId,
      highValueConfirmed: true,
    });
    expect(order.status).toBe('PLACED');

    expect(() =>
      commerce.placeOrder(otherUser, {
        confirmationId: fresh.confirmationId,
        highValueConfirmed: true,
      }),
    ).toThrow(/already been used/i);
  });

  it('tracks lifecycle transitions from elapsed time, enforces cancellation rules, and isolates users', () => {
    let fakeNow = 1_000_000;
    const { commerce, vegUser, otherUser } = setup(() => fakeNow);
    const dish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'veg' && !d.allergens.includes('peanut');
    })!;

    commerce.addToCart(vegUser, { dishId: dish.id, quantity: 1 });
    const preview = commerce.previewOrder(vegUser);
    const order = commerce.placeOrder(vegUser, {
      confirmationId: preview.confirmationId,
    });
    expect(order.status).toBe('PLACED');

    // Other user cannot track or cancel
    expect(() => commerce.trackOrder(otherUser, order.id)).toThrow(CommerceError);
    expect(() => commerce.cancelOrder(otherUser, order.id)).toThrow(CommerceError);

    // Advance elapsed time: +60s -> ACCEPTED, +120s -> PREPARING
    fakeNow += 60_000;
    expect(commerce.trackOrder(vegUser, order.id).status).toBe('ACCEPTED');
    fakeNow += 60_000;
    expect(commerce.trackOrder(vegUser, order.id).status).toBe('PREPARING');

    // Cannot cancel once PREPARING
    expect(() => commerce.cancelOrder(vegUser, order.id)).toThrow(
      /cannot be cancelled/i,
    );

    // Advance to OUT_FOR_DELIVERY and DELIVERED
    fakeNow += 60_000;
    expect(commerce.trackOrder(vegUser, order.id).status).toBe('OUT_FOR_DELIVERY');
    fakeNow += 60_000;
    const delivered = commerce.trackOrder(vegUser, order.id);
    expect(delivered.status).toBe('DELIVERED');
    expect(delivered.history).toHaveLength(5);
  });

  it('REVIEW #1: requires overBudgetConfirmed when order exceeds user budget', () => {
    const { auth, commerce } = setup();
    const { user: lowBudgetUser } = auth.createEvalUser({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 100,
    });
    const dish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && r.city === 'Bengaluru' && d.price > 100 && d.price <= 2000;
    })!;

    commerce.addToCart(lowBudgetUser, { dishId: dish.id, quantity: 1 });
    const preview = commerce.previewOrder(lowBudgetUser);
    expect(preview.overBudget).toBe(true);

    expect(() =>
      commerce.placeOrder(lowBudgetUser, { confirmationId: preview.confirmationId }),
    ).toThrow(/budget/i);

    const order = commerce.placeOrder(lowBudgetUser, {
      confirmationId: preview.confirmationId,
      overBudgetConfirmed: true,
    });
    expect(order.status).toBe('PLACED');
  });

  it('REVIEW #2 & #3: enforces chat limits strictly and preserves old cart when replaceCart fails', () => {
    const { commerce, vegUser } = setup();
    const dishes = catalog.dishes.filter((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'veg' && !d.allergens.includes('peanut');
    });
    const firstDish = dishes[0]!;
    const otherRestDish = dishes.find((d) => d.restaurant_id !== firstDish.restaurant_id)!;

    commerce.addToCart(vegUser, { dishId: firstDish.id, quantity: 1 });

    // Adding from another restaurant with replaceCart=true but failing maxTotal must NOT destroy old cart
    expect(() =>
      commerce.addToCart(vegUser, {
        dishId: otherRestDish.id,
        quantity: 1,
        replaceCart: true,
        maxTotal: 1,
      }),
    ).toThrow(CommerceError);

    const cartAfter = commerce.viewCart(vegUser);
    expect(cartAfter.items).toHaveLength(1);
    expect(cartAfter.items[0]?.dish.id).toBe(firstDish.id);
  });

  it('REVIEW #4: resets cart constraints after placing an order', () => {
    const { commerce, otherUser } = setup();
    const dish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'veg' && d.price <= 500;
    })!;

    commerce.addToCart(otherUser, {
      dishId: dish.id,
      quantity: 1,
      dietOverride: 'veg',
      extraAllergens: ['dairy'],
      maxTotal: 500,
    });

    const preview = commerce.previewOrder(otherUser);
    commerce.placeOrder(otherUser, { confirmationId: preview.confirmationId });

    const nextCart = commerce.viewCart(otherUser);
    expect(nextCart.constraints.diet).toBe('nonveg');
    expect(nextCart.constraints.allergens).toEqual([]);
    expect(nextCart.constraints.maxTotal).toBeUndefined();
  });

  it('REVIEW #5 & #6: applies chat constraints and per-dish ETA in searchRestaurants and previewOrder', () => {
    const { commerce, otherUser } = setup();

    // Set dietOverride='veg' via viewCart constraints
    commerce.viewCart(otherUser, { diet: 'veg' });
    const results = commerce.searchRestaurants(otherUser, {
      maxEtaMinutes: 30,
      limit: 20,
    });

    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.etaMinutes).toBeLessThanOrEqual(30);
      for (const d of r.matchingDishes) {
        expect(d.veg_type).toBe('veg');
      }
    }

    // Also verify previewOrder rechecks maxEtaMinutes
    const slowDish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && r.city === 'Bengaluru' && d.veg_type === 'veg' && d.prep_minutes >= 25;
    })!;
    commerce.addToCart(otherUser, { dishId: slowDish.id, quantity: 1 });
    commerce.viewCart(otherUser, { maxEtaMinutes: 5 });
    expect(() => commerce.previewOrder(otherUser)).toThrow(/exceeds the 5-minute limit/i);
  });

  it('REVIEW #7: stores delivery address/coords on preview & order and rejects if address changes before placeOrder', () => {
    const { auth, commerce, vegUser } = setup();
    const dish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && d.veg_type === 'veg' && !d.allergens.includes('peanut');
    })!;

    commerce.addToCart(vegUser, { dishId: dish.id, quantity: 1 });
    const preview = commerce.previewOrder(vegUser);
    expect(preview.deliveryAddress).toBe(vegUser.address);

    const updatedUser = auth.updateProfile(vegUser.id, {
      address: 'New Indiranagar Address',
    });

    expect(() =>
      commerce.placeOrder(updatedUser, { confirmationId: preview.confirmationId }),
    ).toThrow(/modified/i);

    const freshPreview = commerce.previewOrder(updatedUser);
    const order = commerce.placeOrder(updatedUser, {
      confirmationId: freshPreview.confirmationId,
    });
    expect(order.deliveryAddress).toBe('New Indiranagar Address');
  });

  it('PHASE3 Task 0: chat maxTotal cannot raise profile defaultBudget', () => {
    const { auth, commerce } = setup();
    const { user } = auth.createEvalUser({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 100,
    });
    const dish = catalog.dishes.find((d) => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && r.city === 'Bengaluru' && d.price > 100 && d.price <= 2000;
    })!;

    commerce.addToCart(user, {
      dishId: dish.id,
      quantity: 1,
      maxTotal: 100_000,
    });

    const preview = commerce.previewOrder(user);
    expect(preview.overBudget).toBe(true);
    expect(() =>
      commerce.placeOrder(user, { confirmationId: preview.confirmationId }),
    ).toThrow(/budget/i);
  });

  it.each([{ maxTotal: 1 }, { maxEtaMinutes: 1 }])('rejects stale previews after tightening %o', (limits) => {
    const { commerce, vegUser: user } = setup();
    commerce.addToCart(user, { dishId: 'D0001' });
    const { confirmationId } = commerce.previewOrder(user);
    commerce.viewCart(user, limits);
    expect(() => commerce.placeOrder(user, { confirmationId, overBudgetConfirmed: true })).toThrow(/preview/i);
  });

  it('requires a new preview after a profile budget change and expires exactly at five minutes', () => {
    let now = 0;
    const { commerce, vegUser: user } = setup(() => now);
    commerce.addToCart(user, { dishId: 'D0001' });
    const { confirmationId } = commerce.previewOrder(user);
    expect(() => commerce.placeOrder({ ...user, defaultBudget: 1 }, { confirmationId })).toThrow(/preview/i);
    now = 300000;
    expect(() => commerce.placeOrder(user, { confirmationId })).toThrow(/expired/i);
  });

  it('clears chat constraints on last removal and invalidates a preview on quantity edits', () => {
    const { commerce, otherUser: user } = setup();
    commerce.addToCart(user, { dishId: 'D0001', constraints: { diet: 'veg' } });
    const { confirmationId } = commerce.previewOrder(user);
    commerce.addToCart(user, { dishId: 'D0001' });
    expect(() => commerce.placeOrder(user, { confirmationId })).toThrowError(
      expect.objectContaining({ code: 'CART_CHANGED' }));
    const cart = commerce.addToCart(user, { dishId: 'D0001', mode: 'set', quantity: 0 });
    expect(cart.constraints.diet).toBe('nonveg');
  });

  it('never authorizes guest or legacy browser placement, including with a valid preview', () => {
    const { commerce, vegUser } = setup();
    const guest = { ...vegUser, isGuest: true, isEval: false };
    commerce.addToCart(guest, { dishId: 'D0001' });
    const { confirmationId } = commerce.previewOrder(guest);
    for (const user of [guest, { ...vegUser, isGuest: undefined }]) {
      expect(() => commerce.placeOrder(user, { confirmationId, overBudgetConfirmed: true, highValueConfirmed: true }))
        .toThrow(/sign in/i);
      expect(commerce.listOrders(user)).toEqual([]);
    }
  });

  it('rejects late acceptance and closed placement even with both approval flags', () => {
    let now = Date.parse('2026-12-22T22:58:00+05:30');
    const user = setup().otherUser;
    const dish = catalog.dishes.find(d => {
      const r = catalog.restaurantById.get(d.restaurant_id)!;
      return r.is_open && r.open_hours === '10:00-23:00';
    })!;
    const strict = new CommerceService(catalog, { now: () => now });
    strict.addToCart(user, { dishId: dish.id });
    const { confirmationId } = strict.previewOrder(user);
    now += 60000;
    expect(() => strict.placeOrder(user, { confirmationId, highValueConfirmed: true, overBudgetConfirmed: true })).toThrow(/closed/i);
    now += 60000;
    expect(() => strict.placeOrder(user, { confirmationId, highValueConfirmed: true, overBudgetConfirmed: true })).toThrow(/closed/i);
    expect(() => strict.previewOrder(user)).toThrow(/closed/i);
    expect(() => strict.addToCart(user, { dishId: dish.id })).toThrow(/closed/i);
    expect(strict.listOrders(user)).toHaveLength(0);
  });

  it('handles overnight menus in IST and excludes closed restaurants from default search', () => {
    const r = catalog.restaurants.find(r => r.is_open && r.open_hours === '18:00-02:00')!;
    const user = { ...setup().otherUser, city: r.city };
    let now = Date.parse('2026-12-22T01:59:00+05:30');
    const svc = new CommerceService(catalog, { now: () => now, stepMs: 1000 });
    expect(svc.getMenu(user, { restaurantId: r.id }).restaurant.is_open).toBe(true);
    now += 60000;
    expect(svc.getMenu(user, { restaurantId: r.id }).restaurant.is_open).toBe(false);
    expect(svc.searchRestaurants(user, { query: r.name })).toHaveLength(0);
    now = Date.parse('2026-12-22T12:21:00+05:30');
    const dish = catalog.dishesByRestaurantId.get(r.id)![0]!;
    expect(() => svc.addToCart(user, { dishId: dish.id })).toThrow(/closed/i);
    now = Date.parse('2026-12-22T18:00:00+05:30');
    expect(svc.getMenu(user, { restaurantId: r.id }).restaurant.is_open).toBe(true);
  });
});
