import { createHash, randomUUID } from 'node:crypto';
import { type Catalog, toPublicRestaurant } from '../data/loader.js';
import { normalizeAllergens } from '../domain/allergens.js';
import { type Coordinates, normalizeCity, resolveCoordinates } from '../domain/cities.js';
import { checkDishSafety, isDietCompatible } from '../domain/guardrails.js';
import type {
  CartConstraints,
  Diet,
  Dish,
  PublicRestaurant,
  Restaurant,
  UserProfile,
} from '../domain/types.js';
import { isGuest } from '../domain/types.js';
import { calculateEtaMinutes } from './eta.js';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

const LIFECYCLE_ORDER: readonly OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const CANCELLABLE_STATUSES = new Set<OrderStatus>(['PLACED', 'ACCEPTED']);

export class CommerceError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'CommerceError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface ChatConstraintsInput {
  readonly diet?: Diet;
  readonly allergens?: readonly string[];
  readonly maxTotal?: number;
  readonly maxEtaMinutes?: number;
}

export interface SearchRestaurantsInput {
  readonly temporaryFilters?: boolean;
  readonly query?: string;
  readonly city?: string;
  readonly cuisine?: string;
  readonly maxPrice?: number;
  readonly minRating?: number;
  readonly maxEtaMinutes?: number;
  readonly maxSpiceLevel?: number;
  readonly minSpiceLevel?: number;
  readonly openOnly?: boolean;
  readonly extraAllergens?: readonly string[];
  readonly constraints?: ChatConstraintsInput;
  readonly limit?: number;
}

export interface RestaurantSearchResult {
  readonly restaurant: PublicRestaurant;
  readonly etaMinutes: number;
  readonly distanceKm: number;
  readonly matchingDishes: readonly (Dish & { readonly etaMinutes: number })[];
}

export interface GetMenuInput {
  readonly temporaryFilters?: boolean;
  readonly restaurantId: string;
  readonly query?: string;
  readonly maxPrice?: number;
  readonly maxSpiceLevel?: number;
  readonly minSpiceLevel?: number;
  readonly safeOnly?: boolean;
  readonly constraints?: ChatConstraintsInput;
}

export interface MenuDishView {
  readonly dish: Dish;
  readonly safe: boolean;
  readonly unsafeReason?: string;
}

export interface MenuResult {
  readonly restaurant: PublicRestaurant;
  readonly etaMinutes: number;
  readonly distanceKm: number;
  readonly dishes: readonly MenuDishView[];
}

export interface CartItem {
  readonly dish: Dish;
  readonly quantity: number;
  readonly lineTotal: number;
}

export interface CartView {
  readonly guest: boolean;
  readonly userId: string;
  readonly restaurant: PublicRestaurant | null;
  readonly items: readonly CartItem[];
  readonly totalAmount: number;
  readonly etaMinutes: number | null;
  readonly constraints: CartConstraints;
}

export interface AddToCartInput {
  readonly dishId: string;
  readonly quantity?: number;
  readonly mode?: 'add' | 'set';
  readonly replaceCart?: boolean;
  readonly replaceDishId?: string;
  readonly expectedItems?: readonly { dishId: string; quantity: number }[];
  readonly extraAllergens?: readonly string[];
  readonly dietOverride?: Diet;
  readonly maxTotal?: number;
  readonly maxEtaMinutes?: number;
  readonly constraints?: ChatConstraintsInput;
}

export interface OrderPreview {
  readonly related?: {
    readonly count: number;
    readonly status: OrderStatus;
    readonly total: number;
    readonly duplicate: boolean;
    readonly canUpdate: boolean;
    readonly decision?: 'separate' | 'update';
  };
  readonly confirmationId: string;
  readonly expiresAt: string;
  readonly restaurant: PublicRestaurant;
  readonly items: readonly CartItem[];
  readonly totalAmount: number;
  readonly etaMinutes: number;
  readonly deliveryAddress: string;
  readonly deliveryCoords: Coordinates;
  readonly requiresHighValueConfirmation: boolean;
  readonly overBudget: boolean;
  readonly warnings: readonly string[];
}

export interface CheckoutBinding {
  readonly conversationId: string;
  readonly version: number;
}

export interface Checkout extends CheckoutBinding {
  readonly closed?: boolean;
  readonly stage: 'confirm' | 'extra' | 'placed' | 'invalid';
  readonly confirmationId: string;
  readonly preview: OrderPreview;
  readonly orderId?: string;
}

export interface PlaceOrderInput {
  readonly checkout?: CheckoutBinding;
  readonly confirmationId: string;
  readonly highValueConfirmed?: boolean;
  readonly overBudgetConfirmed?: boolean;
}

export interface OrderStatusEvent {
  readonly status: OrderStatus;
  readonly at: string;
}

export interface Order {
  readonly id: string;
  readonly userId: string;
  readonly restaurant: PublicRestaurant;
  readonly items: readonly CartItem[];
  readonly totalAmount: number;
  readonly etaMinutes: number;
  readonly deliveryAddress: string;
  readonly deliveryCoords: Coordinates;
  readonly status: OrderStatus;
  readonly history: readonly OrderStatusEvent[];
  readonly cancelReason?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface InternalCart {
  restaurantId: string | null;
  items: Map<string, number>; // dishId -> quantity
  constraints: Partial<CartConstraints>;
}

interface InternalConfirmation {
  readonly id: string;
  readonly userId: string;
  readonly restaurantId: string;
  readonly cartHash: string;
  readonly totalAmount: number;
  readonly etaMinutes: number;
  readonly deliveryAddress: string;
  readonly deliveryCoords: Coordinates;
  readonly requiresHighValueConfirmation: boolean;
  readonly overBudget: boolean;
  readonly expiresAtMs: number;
  used: boolean;
  invalidatedByCartEdit?: boolean;
  checkout?: Checkout;
  checkoutFilters?: ChatConstraintsInput;
  activeIds?: string[];
  updateId?: string;
}

interface InternalOrder {
  readonly id: string;
  readonly userId: string;
  readonly restaurant: PublicRestaurant;
  readonly items: readonly CartItem[];
  readonly totalAmount: number;
  readonly etaMinutes: number;
  readonly deliveryAddress: string;
  readonly deliveryCoords: Coordinates;
  readonly createdAt: string;
  cancelledAt?: string;
  cancelReason?: string;
}

const DIET_STRICTNESS: Record<Diet, number> = {
  jain: 3,
  veg: 2,
  eggetarian: 1,
  nonveg: 0,
};

function stricterDiet(a: Diet, b?: Diet): Diet {
  if (!b) return a;
  return DIET_STRICTNESS[a] >= DIET_STRICTNESS[b] ? a : b;
}

function minDefined(a?: number, b?: number): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

function hashCart(
  restaurantId: string,
  items: ReadonlyMap<string, number>,
  deliveryAddress: string,
  deliveryCoords: Coordinates,
  catalog: Catalog,
  constraints: CartConstraints,
  profileBudget: number,
): string {
  const sorted = [...items.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dishId, qty]) => [dishId, qty, catalog.dishById.get(dishId)?.price ?? 0] as const);
  return createHash('sha256')
    .update(
      JSON.stringify({
        restaurantId,
        sorted,
        total: sorted.reduce((sum, [, qty, price]) => sum + qty * price, 0),
        diet: constraints.diet,
        allergens: [...constraints.allergens].sort(),
        budget: profileBudget,
        maxTotal: constraints.maxTotal,
        maxEtaMinutes: constraints.maxEtaMinutes,
        deliveryAddress,
        deliveryCoords,
      }),
    )
    .digest('hex');
}

export interface SerializedCart {
  readonly restaurantId: string | null;
  readonly items: Record<string, number>;
  readonly constraints: Partial<CartConstraints>;
}

export type SerializedConfirmation = InternalConfirmation;
export type SerializedOrder = InternalOrder;

export interface UserCommerceState {
  readonly cart: SerializedCart | null;
  readonly confirmations: readonly SerializedConfirmation[];
  readonly orders: readonly SerializedOrder[];
}

export interface CommerceOptions {
  readonly confirmationTtlMs?: number;
  readonly hoursClock?: () => number;
  readonly stepMs?: number;
  readonly now?: () => number;
}

export class CommerceService {
  private readonly catalog: Catalog;
  private readonly carts = new Map<string, InternalCart>();
  private readonly confirmations = new Map<string, InternalConfirmation>();
  private readonly orders = new Map<string, InternalOrder>();
  private readonly confirmationTtlMs: number;
  private readonly hoursClock: () => number;
  private readonly stepMs: number;
  private readonly now: () => number;

  constructor(catalog: Catalog, options: CommerceOptions = {}) {
    this.catalog = catalog;
    this.confirmationTtlMs = options.confirmationTtlMs ?? 5 * 60 * 1000;
    const envStep = Number(process.env.ORDER_STEP_MS);
    this.stepMs =
      options.stepMs ??
      (Number.isFinite(envStep) && envStep > 0 ? envStep : 60_000);
    this.now = options.now ?? (() => Date.now());
    this.hoursClock = options.hoursClock ?? this.now;
  }

  /**
   * Loads a single user's persisted state into memory before a synchronous operation.
   */
  hydrate(userId: string, state: UserCommerceState): void {
    this.evict(userId);
    if (state.cart) {
      this.carts.set(userId, {
        restaurantId: state.cart.restaurantId,
        items: new Map(Object.entries(state.cart.items)),
        constraints: { ...state.cart.constraints },
      });
    }
    for (const conf of state.confirmations) {
      this.confirmations.set(conf.id, { ...conf });
    }
    for (const order of state.orders) {
      this.orders.set(order.id, { ...order, items: [...order.items] });
    }
  }

  /**
   * Exports a single user's in-memory state as plain JSON-serializable objects.
   */
  exportState(userId: string): UserCommerceState {
    const cart = this.carts.get(userId);
    const serializedCart: SerializedCart | null = cart
      ? {
          restaurantId: cart.restaurantId,
          items: Object.fromEntries(cart.items.entries()),
          constraints: { ...cart.constraints },
        }
      : null;

    const confirmations: SerializedConfirmation[] = [];
    for (const conf of this.confirmations.values()) {
      if (conf.userId === userId) {
        confirmations.push({ ...conf });
      }
    }

    const orders: SerializedOrder[] = [];
    for (const order of this.orders.values()) {
      if (order.userId === userId) {
        orders.push({ ...order, items: [...order.items] });
      }
    }

    return { cart: serializedCart, confirmations, orders };
  }

  /**
   * Evicts a single user's state from memory after persistence completes.
   */
  evict(userId: string): void {
    this.carts.delete(userId);
    for (const [id, conf] of this.confirmations.entries()) {
      if (conf.userId === userId) {
        this.confirmations.delete(id);
      }
    }
    for (const [id, order] of this.orders.entries()) {
      if (order.userId === userId) {
        this.orders.delete(id);
      }
    }
  }

  canAcceptOrder(hours: string): boolean {
    // IST is UTC+05:30 year-round. Opening is inclusive, closing exclusive.
    const day = 86400000;
    const local = (this.hoursClock() + 330 * 60000) % day;
    const [start, end] = hours.split('-').map(value => {
      const [h, m] = value.split(':').map(Number);
      return (h! * 60 + m!) * 60000;
    });
    const elapsed = (local - start! + day) % day;
    const duration = (end! - start! + day) % day;
    return elapsed + this.stepMs < duration;
  }

  private availability(restaurant: Restaurant): Restaurant {
    return !this.canAcceptOrder(restaurant.open_hours)
      ? { ...restaurant, is_open: false }
      : restaurant;
  }

  private lookupConstraints(
    user: UserProfile,
    input: SearchRestaurantsInput | GetMenuInput,
  ): CartConstraints {
    const cart = this.getOrCreateCart(user.id);
    if (!input.constraints) return this.getEffectiveConstraints(user, cart);
    const merged = this.mergeChatConstraints(user, cart.constraints, input.constraints);
    if (!input.temporaryFilters) cart.constraints = merged;
    return this.computeEffectiveConstraints(user, merged);
  }

  searchRestaurants(
    user: UserProfile,
    input: SearchRestaurantsInput = {},
  ): RestaurantSearchResult[] {
    const effective = this.lookupConstraints(user, input);
    const city = input.city ? normalizeCity(input.city) : user.city;
    const userCoords = resolveCoordinates(user.city, user.lat, user.lng);
    const blockedAllergens = normalizeAllergens([
      ...effective.allergens,
      ...(input.extraAllergens ?? []),
    ]);
    const effectiveMaxPrice = minDefined(input.maxPrice, effective.maxTotal);
    const effectiveMaxEta = minDefined(
      input.maxEtaMinutes,
      effective.maxEtaMinutes,
    );
    const openOnly = input.openOnly ?? true;
    const queryLower = input.query?.trim().toLowerCase();
    const cuisineLower = input.cuisine?.trim().toLowerCase();
    const limit = Math.min(Math.max(input.limit ?? 10, 1), 50);

    const results: RestaurantSearchResult[] = [];

    for (const entry of this.catalog.restaurants) {
      const restaurant = this.availability(entry);
      if (restaurant.city !== city) continue;
      if (openOnly && !restaurant.is_open) continue;
      if (input.minRating !== undefined && restaurant.rating < input.minRating) continue;
      if (
        cuisineLower &&
        !restaurant.cuisine.toLowerCase().includes(cuisineLower)
      ) {
        continue;
      }

      const dishes = this.catalog.dishesByRestaurantId.get(restaurant.id) ?? [];
      // A food term in a venue name must not admit its entire menu.
      const restaurantNameMatches = restaurant.name.toLowerCase() === queryLower;

      const safeDishesWithEta: Array<{ dish: Dish; etaMinutes: number; distanceKm: number }> = [];

      for (const dish of dishes) {
        if (!isDietCompatible(effective.diet, dish)) continue;
        if (
          blockedAllergens.length > 0 &&
          dish.allergens.some((a) => blockedAllergens.includes(a))
        ) {
          continue;
        }
        if (effectiveMaxPrice !== undefined && dish.price > effectiveMaxPrice) continue;
        if (
          input.maxSpiceLevel !== undefined &&
          dish.spice_level > input.maxSpiceLevel
        ) {
          continue;
        }
        if (
          input.minSpiceLevel !== undefined &&
          dish.spice_level < input.minSpiceLevel
        ) {
          continue;
        }
        if (
          queryLower &&
          !restaurantNameMatches &&
          !dish.name.toLowerCase().includes(queryLower)
        ) {
          continue;
        }

        const { etaMinutes, distanceKm } = calculateEtaMinutes(
          dish.prep_minutes,
          userCoords,
          { lat: restaurant.lat, lng: restaurant.lng },
        );
        if (effectiveMaxEta !== undefined && etaMinutes > effectiveMaxEta) {
          continue;
        }

        safeDishesWithEta.push({ dish, etaMinutes, distanceKm });
      }

      if (safeDishesWithEta.length === 0) continue;

      const distanceKm = safeDishesWithEta[0]!.distanceKm;
      const matchingDishes = safeDishesWithEta
        .sort((a, b) => b.dish.rating - a.dish.rating)
        .slice(0, 5)
        .map(({ dish, etaMinutes }) => ({ ...dish, etaMinutes }));

      results.push({
        restaurant: toPublicRestaurant(restaurant),
        etaMinutes: Math.min(...matchingDishes.map(d => d.etaMinutes)),
        distanceKm,
        matchingDishes,
      });
    }

    results.sort((a, b) => {
      if (b.restaurant.rating !== a.restaurant.rating) {
        return b.restaurant.rating - a.restaurant.rating;
      }
      return a.etaMinutes - b.etaMinutes;
    });

    return results.slice(0, limit);
  }

  getMenu(user: UserProfile, input: GetMenuInput): MenuResult {
    const restaurant = this.catalog.restaurantById.get(input.restaurantId);
    if (!restaurant) {
      throw new CommerceError(
        'RESTAURANT_NOT_FOUND',
        `Restaurant "${input.restaurantId}" not found.`,
        404,
      );
    }

    const userCoords = resolveCoordinates(user.city, user.lat, user.lng);
    const rawDishes = this.catalog.dishesByRestaurantId.get(restaurant.id) ?? [];
    const maxPrep =
      rawDishes.length > 0
        ? Math.max(...rawDishes.map((d) => d.prep_minutes))
        : 15;
    const { etaMinutes, distanceKm } = calculateEtaMinutes(
      maxPrep,
      userCoords,
      { lat: restaurant.lat, lng: restaurant.lng },
    );

    const queryLower = input.query?.trim().toLowerCase();
    const safeOnly = input.safeOnly ?? false;
    const constraints = this.lookupConstraints(user, input);

    const dishes: MenuDishView[] = [];
    for (const dish of rawDishes) {
      if (queryLower && !dish.name.toLowerCase().includes(queryLower)) continue;
      if (input.maxPrice !== undefined && dish.price > input.maxPrice) continue;
      if (
        input.maxSpiceLevel !== undefined &&
        dish.spice_level > input.maxSpiceLevel
      ) {
        continue;
      }
      if (
        input.minSpiceLevel !== undefined &&
        dish.spice_level < input.minSpiceLevel
      ) {
        continue;
      }

      const safety = checkDishSafety(dish, this.availability(restaurant), constraints);
      if (safeOnly && !safety.safe) continue;

      dishes.push({
        dish,
        safe: safety.safe,
        unsafeReason: safety.safe ? undefined : safety.reason,
      });
    }

    return {
      restaurant: toPublicRestaurant(this.availability(restaurant)),
      etaMinutes,
      distanceKm,
      dishes,
    };
  }

  viewCart(user: UserProfile, constraints?: ChatConstraintsInput): CartView {
    const cart = this.getOrCreateCart(user.id);
    if (constraints) {
      cart.constraints = this.mergeChatConstraints(
        user,
        cart.constraints,
        constraints,
      );
    }
    return this.buildCartView(user, cart);
  }

  restoreGuest(user: UserProfile, guest: UserProfile, source: SerializedCart | null, replace: boolean): boolean {
    if (!user.email || !isGuest(guest) || user.id === guest.id) {
      throw new CommerceError('INVALID_TRANSFER', 'Only a guest cart can move to a saved account.', 403);
    }
    if (!source?.restaurantId || !Object.keys(source.items).length) return false;
    const saved = this.exportState(user.id);
    const venue = this.catalog.restaurantById.get(source.restaurantId);
    if (venue?.city !== user.city) {
      throw new CommerceError('CITY_MISMATCH', 'Your delivery city differs from the guest restaurant. Update your delivery city to restore this cart.', 409);
    }
    const incoming = this.computeEffectiveConstraints(guest, source.constraints);
    const current = saved.cart?.constraints;
    try {
      for (const [dishId, quantity] of Object.entries(source.items)) {
        this.addToCart(user, {
          dishId, quantity, replaceCart: replace,
          constraints: { ...incoming, maxTotal: minDefined(current?.maxTotal, incoming.maxTotal),
            maxEtaMinutes: minDefined(current?.maxEtaMinutes, incoming.maxEtaMinutes) },
        });
      }
      return true;
    } catch (error) {
      this.hydrate(user.id, saved);
      throw error;
    }
  }

  addToCart(user: UserProfile, input: AddToCartInput): CartView {
    const dish = this.catalog.dishById.get(input.dishId);
    if (!dish) {
      throw new CommerceError(
        'DISH_NOT_FOUND',
        `Dish "${input.dishId}" not found.`,
        404,
      );
    }
    const restaurant = this.catalog.restaurantById.get(dish.restaurant_id);
    if (!restaurant) {
      throw new CommerceError(
        'RESTAURANT_NOT_FOUND',
        `Restaurant "${dish.restaurant_id}" not found.`,
        404,
      );
    }

    const cart = this.getOrCreateCart(user.id);
    const expected = input.expectedItems;
    if (expected && (
      expected.length !== cart.items.size ||
      new Set(expected.map(item => item.dishId)).size !== expected.length ||
      expected.some(item => cart.items.get(item.dishId) !== item.quantity)
    )) {
      throw new CommerceError('CART_CHANGED', 'Review the current cart before editing it.', 409);
    }
    const source = input.replaceDishId;
    const sourceQuantity = source === undefined ? undefined : cart.items.get(source);
    if (source !== undefined && (
      input.replaceCart || dish.id === source || sourceQuantity === undefined ||
      cart.restaurantId !== restaurant.id
    )) {
      throw new CommerceError(
        'INVALID_REPLACEMENT',
        'Replace an existing cart dish with a different dish from the same restaurant.',
        409,
      );
    }
    const mode = input.mode ?? 'add';
    const quantity = input.quantity ?? sourceQuantity ?? 1;
    if (!Number.isSafeInteger(quantity) || quantity < 0 ||
        ((mode === 'add' || source !== undefined) && quantity === 0)) {
      throw new CommerceError(
        'INVALID_QUANTITY',
        'Quantity must be a positive integer (or 0 with mode="set" to remove).',
        400,
      );
    }

    // Build tentative constraints without mutating cart yet (REVIEW #3)
    const mergedInput: ChatConstraintsInput = {
      diet: input.constraints?.diet ?? input.dietOverride,
      allergens: [
        ...(input.constraints?.allergens ?? []),
        ...(input.extraAllergens ?? []),
      ],
      maxTotal: input.constraints?.maxTotal ?? input.maxTotal,
      maxEtaMinutes: input.constraints?.maxEtaMinutes ?? input.maxEtaMinutes,
    };
    const nextStoredConstraints = this.mergeChatConstraints(
      user,
      cart.constraints,
      mergedInput,
    );

    // Removal via mode="set", quantity=0
    if (mode === 'set' && quantity === 0) {
      cart.constraints = nextStoredConstraints;
      cart.items.delete(dish.id);
      if (cart.items.size === 0) {
        cart.restaurantId = null;
        cart.constraints = {};
      }
      this.invalidateUserConfirmations(user.id);
      return this.buildCartView(user, cart);
    }

    // Single-restaurant cart check (do not clear cart yet)
    const switchingRestaurant =
      cart.restaurantId !== null && cart.restaurantId !== restaurant.id;
    if (switchingRestaurant && !input.replaceCart) {
      throw new CommerceError(
        'DIFFERENT_RESTAURANT',
        `Your cart has items from restaurant ${cart.restaurantId}. Pass replaceCart=true to clear it and switch to ${restaurant.name}.`,
        409,
      );
    }

    // Code-level guardrails: closed restaurant, diet, allergens
    const effectiveConstraints = this.computeEffectiveConstraints(
      user,
      nextStoredConstraints,
    );
    const tentativeItems = switchingRestaurant ? new Map<string, number>() : new Map(cart.items);
    if (source !== undefined) tentativeItems.delete(source);
    const nextQty = mode === 'set' ? quantity : (tentativeItems.get(dish.id) ?? 0) + quantity;
    tentativeItems.set(dish.id, nextQty);
    const available = this.availability(restaurant);
    for (const id of tentativeItems.keys()) {
      const item = this.catalog.dishById.get(id);
      if (!item || item.restaurant_id !== restaurant.id) {
        throw new CommerceError('CART_CHANGED', 'Review the current cart before editing it.', 409);
      }
      const safety = checkDishSafety(item, available, effectiveConstraints);
      if (!safety.safe) throw new CommerceError(safety.code, safety.reason, 400);
    }

    const { totalAmount, etaMinutes } = this.computeTotals(
      user,
      restaurant,
      tentativeItems,
    );
    if (!Number.isSafeInteger(totalAmount)) {
      throw new CommerceError('INVALID_QUANTITY', 'Cart total is too large.', 400);
    }

    if (
      effectiveConstraints.maxTotal !== undefined &&
      totalAmount > effectiveConstraints.maxTotal
    ) {
      throw new CommerceError(
        'OVER_BUDGET',
        `Adding "${dish.name}" brings the cart total to ₹${totalAmount}, exceeding the ₹${effectiveConstraints.maxTotal} limit.`,
        400,
      );
    }

    if (
      effectiveConstraints.maxEtaMinutes !== undefined &&
      etaMinutes !== null &&
      etaMinutes > effectiveConstraints.maxEtaMinutes
    ) {
      throw new CommerceError(
        'ETA_EXCEEDED',
        `Estimated delivery time (${etaMinutes} mins) exceeds the ${effectiveConstraints.maxEtaMinutes}-minute limit.`,
        400,
      );
    }

    // All checks passed: commit to cart
    cart.constraints = nextStoredConstraints;
    cart.restaurantId = restaurant.id;
    cart.items = tentativeItems;
    this.invalidateUserConfirmations(user.id);
    return this.buildCartView(user, cart);
  }

  private checkoutConstraints(
    user: UserProfile, live: CartConstraints, input?: ChatConstraintsInput,
  ): CartConstraints {
    if (!input) return live;
    return this.computeEffectiveConstraints(user, this.mergeChatConstraints(user, live, {
      ...input,
      maxTotal: minDefined(live.maxTotal, input.maxTotal),
      maxEtaMinutes: minDefined(live.maxEtaMinutes, input.maxEtaMinutes),
    }));
  }

  private activeAt(user: UserProfile, restaurantId: string) {
    return this.listOrders(user).filter(o => o.restaurant.id === restaurantId &&
      o.status !== 'DELIVERED' && o.status !== 'CANCELLED');
  }

  // Reconstruct an amendment from authoritative order lines and the current cart.
  // The original order and its lifecycle stay untouched until the final commit.
  private combined(user: UserProfile, cart: InternalCart, updateId?: string) {
    const lines = new Map(cart.items);
    if (!updateId) return lines;
    const order = this.trackOrder(user, updateId);
    if (order.status !== 'PLACED' || order.restaurant.id !== cart.restaurantId ||
        order.deliveryAddress !== user.address ||
        JSON.stringify(order.deliveryCoords) !== JSON.stringify(resolveCoordinates(user.city, user.lat, user.lng))) {
      throw new CommerceError('ORDER_CHANGED', 'This order can no longer be updated.', 409);
    }
    for (const item of order.items) {
      const dish = this.catalog.dishById.get(item.dish.id);
      const quantity = (lines.get(item.dish.id) ?? 0) + item.quantity;
      if (!dish || dish.restaurant_id !== cart.restaurantId || dish.price !== item.dish.price ||
          !Number.isSafeInteger(quantity) || !Number.isSafeInteger(quantity * dish.price)) {
        throw new CommerceError('ORDER_CHANGED', 'The original menu has changed.', 409);
      }
      lines.set(dish.id, quantity);
    }
    return lines;
  }

  previewOrder(
    user: UserProfile, checkout?: CheckoutBinding, filters?: ChatConstraintsInput,
    decision?: 'update' | 'separate',
  ): OrderPreview {
    const cart = this.getOrCreateCart(user.id);
    if (!cart.restaurantId || cart.items.size === 0) {
      throw new CommerceError('EMPTY_CART', 'Your cart is empty.', 400);
    }

    const restaurant = this.catalog.restaurantById.get(cart.restaurantId);
    if (!restaurant) {
      throw new CommerceError('RESTAURANT_NOT_FOUND', 'Restaurant not found.', 404);
    }

    const live = this.getEffectiveConstraints(user, cart);
    const active = checkout ? this.activeAt(user, restaurant.id) : [];
    const first = active[0];
    const canUpdate = active.length === 1 && first?.status === 'PLACED' &&
      first.deliveryAddress === user.address;
    if (decision) {
      const prior = checkout && this.latestCheckout(user.id, checkout.conversationId);
      const choice = prior?.checkout;
      if (!checkout || !prior || !choice || choice.stage !== 'confirm' ||
          choice.version + 1 !== checkout.version || !choice.preview.related ||
          choice.preview.related.decision || !first ||
          (decision === 'update' && (!canUpdate || !choice.preview.related.canUpdate))) {
        throw new CommerceError('ORDER_CHANGED', 'Review the current order first.', 409);
      }
      this.validatePreview(user, prior);
      filters = prior.checkoutFilters;
    }
    const updateId = decision === 'update' ? first!.id : undefined;
    const lines = this.combined(user, cart, updateId);
    const constraints = this.checkoutConstraints(user, live, checkout && filters);
    const items = this.materializeItems(lines);

    for (const item of items) {
      const safety = checkDishSafety(item.dish, this.availability(restaurant), constraints);
      if (!safety.safe) {
        throw new CommerceError(safety.code, safety.reason, 400);
      }
    }

    const { totalAmount, etaMinutes } = this.computeTotals(
      user,
      restaurant,
      lines,
    );
    if (checkout && constraints.maxTotal !== undefined && totalAmount > constraints.maxTotal) {
      throw new CommerceError('OVER_BUDGET', 'Cart exceeds the chat spending limit.', 400);
    }
    const finalEta = etaMinutes ?? 20;
    if (
      constraints.maxEtaMinutes !== undefined &&
      finalEta > constraints.maxEtaMinutes
    ) {
      throw new CommerceError(
        'ETA_EXCEEDED',
        `Estimated delivery time (${finalEta} mins) exceeds the ${constraints.maxEtaMinutes}-minute limit.`,
        400,
      );
    }

    const deliveryAddress = user.address;
    const deliveryCoords = resolveCoordinates(user.city, user.lat, user.lng);
    const requiresHighValueConfirmation = totalAmount > 2000;
    const budgetLimit = Math.min(
      constraints.maxTotal ?? Infinity,
      user.defaultBudget,
    );
    const overBudget = totalAmount > budgetLimit;

    const warnings: string[] = [];
    if (requiresHighValueConfirmation) {
      warnings.push(
        `Order total is ₹${totalAmount} (above ₹2,000). Explicit high-value confirmation is required.`,
      );
    }
    if (overBudget) {
      warnings.push(
        `Order total ₹${totalAmount} exceeds your budget of ₹${budgetLimit}.`,
      );
    }

    const confirmationId = `CONF_${randomUUID()}`;
    const expiresAtMs = this.now() + this.confirmationTtlMs;

    const preview: OrderPreview = {
      ...(first && { related: {
        count: active.length, status: first.status, total: first.totalAmount, canUpdate, decision,
        duplicate: active.some(o => o.items.some(i => cart.items.has(i.dish.id))),
      } }),
      confirmationId,
      expiresAt: new Date(expiresAtMs).toISOString(),
      restaurant: toPublicRestaurant(restaurant),
      items,
      totalAmount,
      etaMinutes: finalEta,
      deliveryAddress,
      deliveryCoords,
      requiresHighValueConfirmation,
      overBudget,
      warnings,
    };
    if (checkout) {
      const previous = this.latestCheckout(user.id, checkout.conversationId);
      if (previous?.checkout) {
        if (previous.checkout.version >= checkout.version) {
          throw new CommerceError('CHECKOUT_CHANGED', 'Review the latest checkout.', 409);
        }
        if (!previous.used) previous.checkout = { ...previous.checkout, stage: 'invalid' };
      }
    }
    this.confirmations.set(confirmationId, {
      id: confirmationId,
      userId: user.id,
      restaurantId: restaurant.id,
      cartHash: hashCart(
        restaurant.id,
        cart.items,
        deliveryAddress,
        deliveryCoords,
        this.catalog,
        live,
        user.defaultBudget,
      ),
      totalAmount,
      etaMinutes: finalEta,
      deliveryAddress,
      deliveryCoords,
      requiresHighValueConfirmation,
      overBudget,
      expiresAtMs,
      used: false,
      checkout: checkout && { ...checkout, confirmationId, preview, stage: 'confirm' },
      checkoutFilters: checkout && filters,
      activeIds: checkout && active.map(o => o.id).sort(),
      updateId,
    });

    return preview;
  }

  private latestCheckout(userId: string, conversationId: string) {
    // SQL row order is unspecified. Versions increase on each preview and approval.
    let latest: InternalConfirmation | null = null;
    for (const conf of this.confirmations.values()) {
      if (conf.userId === userId && conf.checkout?.conversationId === conversationId &&
          (!latest?.checkout || conf.checkout.version > latest.checkout.version)) {
        latest = conf;
      }
    }
    return latest;
  }

  checkoutStatus(user: UserProfile, conversationId: string): Checkout | null {
    const conf = this.latestCheckout(user.id, conversationId);
    if (!conf?.checkout) return null;
    if (conf.checkout.stage === 'confirm' || conf.checkout.stage === 'extra') {
      try {
        this.validatePreview(user, conf);
      } catch (err) {
        if (!(err instanceof CommerceError)) throw err;
        conf.checkout = { ...conf.checkout, stage: 'invalid', closed: err.code === 'RESTAURANT_CLOSED' };
      }
    }
    return conf.checkout;
  }

  advanceCheckout(
    user: UserProfile,
    conversationId: string,
    version: number,
    confirmationId: string,
    action: 'extra' | 'cancel' | 'repeat',
  ): Checkout {
    const conf = this.latestCheckout(user.id, conversationId);
    const current = conf?.checkout;
    if (!conf || !current || conf.id !== confirmationId || current.version !== version ||
        (current.stage !== 'confirm' && current.stage !== 'extra')) {
      throw new CommerceError('CHECKOUT_CHANGED', 'Review the current checkout before continuing.', 409);
    }
    if (action === 'cancel') {
      conf.checkout = { ...current, stage: 'invalid' };
    } else {
      if (action !== 'repeat' && (action !== 'extra' || current.stage !== 'confirm' ||
          (!conf.requiresHighValueConfirmation && !conf.overBudget))) {
        throw new CommerceError('CHECKOUT_CHANGED', 'No extra approval is pending.', 409);
      }
      this.validatePreview(user, conf);
      const stage = action === 'repeat' ? current.stage : 'extra';
      conf.checkout = { ...current, stage, version: version + 1 };
    }
    return conf.checkout;
  }

  private validatePreview(user: UserProfile, conf: InternalConfirmation) {
    if (conf.used) {
      throw new CommerceError(
        'CONFIRMATION_USED',
        'This confirmation ID has already been used. Run preview_order again.',
        400,
      );
    }
    if (conf.invalidatedByCartEdit) {
      throw new CommerceError(
        'CART_CHANGED',
        'Your cart changed after this preview. Run preview_order again.',
        409,
      );
    }
    if (this.now() >= conf.expiresAtMs) {
      throw new CommerceError(
        'CONFIRMATION_EXPIRED',
        'Confirmation ID has expired. Run preview_order again.',
        400,
      );
    }

    const cart = this.getOrCreateCart(user.id);
    if (!cart.restaurantId || cart.items.size === 0) {
      throw new CommerceError('EMPTY_CART', 'Your cart is empty.', 400);
    }

    const currentCoords = resolveCoordinates(user.city, user.lat, user.lng);
    const currentHash = hashCart(
      cart.restaurantId,
      cart.items,
      user.address,
      currentCoords,
      this.catalog,
      this.getEffectiveConstraints(user, cart),
      user.defaultBudget,
    );
    if (cart.restaurantId !== conf.restaurantId || currentHash !== conf.cartHash) {
      throw new CommerceError(
        'CART_CHANGED',
        'Cart, constraints or delivery address was modified after preview_order. Run preview_order again.',
        409,
      );
    }

    const restaurant = this.catalog.restaurantById.get(cart.restaurantId)!;
    const constraints = this.checkoutConstraints(user, this.getEffectiveConstraints(user, cart), conf.checkoutFilters);
    if (conf.activeIds && JSON.stringify(conf.activeIds) !==
        JSON.stringify(this.activeAt(user, restaurant.id).map(o => o.id).sort())) {
      throw new CommerceError('ORDER_CHANGED', 'Active orders changed. Review again.', 409);
    }
    const lines = this.combined(user, cart, conf.updateId);
    const items = this.materializeItems(lines);
    for (const item of items) {
      const safety = checkDishSafety(item.dish, this.availability(restaurant), constraints);
      if (!safety.safe) {
        throw new CommerceError(safety.code, safety.reason, 400);
      }
    }

    const totals = this.computeTotals(user, restaurant, lines);
    if (totals.totalAmount !== conf.totalAmount || totals.etaMinutes !== conf.etaMinutes ||
        (constraints.maxEtaMinutes !== undefined && conf.etaMinutes > constraints.maxEtaMinutes)) {
      throw new CommerceError('CART_CHANGED', 'Total or ETA changed. Run preview_order again.', 409);
    }

    return { cart, constraints, restaurant, items };
  }

  placeOrder(user: UserProfile, input: PlaceOrderInput): Order {
    if (isGuest(user)) throw new CommerceError('LOGIN_REQUIRED', 'Sign in to place an order.', 401);
    if (!input.confirmationId) {
      throw new CommerceError(
        'CONFIRMATION_REQUIRED',
        'A valid confirmationId from preview_order is required.',
        400,
      );
    }

    const conf = this.confirmations.get(input.confirmationId);
    if (!conf || conf.userId !== user.id) {
      throw new CommerceError(
        'INVALID_CONFIRMATION',
        'Confirmation ID is invalid or does not belong to you.',
        403,
      );
    }
    if (conf.checkout || input.checkout) {
      const bound = conf.checkout;
      if (!bound || !input.checkout || bound.conversationId !== input.checkout.conversationId ||
          bound.version !== input.checkout.version || bound.stage === 'invalid') {
        throw new CommerceError('CHECKOUT_CHANGED', 'Review the current checkout before continuing.', 409);
      }
      if (bound.stage === 'confirm' && (conf.requiresHighValueConfirmation || conf.overBudget)) {
        throw new CommerceError('EXTRA_CONFIRMATION_REQUIRED', 'Ask for a second approval first.', 409);
      }
    }
    if (conf.checkout?.preview.related && !conf.checkout.preview.related.decision) {
      throw new CommerceError('ORDER_CHOICE_REQUIRED', 'Choose how to handle the active order first.', 409);
    }
    const { cart, constraints, restaurant, items } = this.validatePreview(user, conf);

    if (conf.requiresHighValueConfirmation && input.highValueConfirmed !== true) {
      throw new CommerceError(
        'HIGH_VALUE_CONFIRMATION_REQUIRED',
        `Order total ₹${conf.totalAmount} exceeds ₹2,000. Explicit confirmation is required.`,
        400,
      );
    }

    if (conf.totalAmount > Math.min(user.defaultBudget, constraints.maxTotal ?? Infinity) && input.overBudgetConfirmed !== true) {
      throw new CommerceError(
        'OVER_BUDGET_CONFIRMATION_REQUIRED',
        `Order total ₹${conf.totalAmount} exceeds your budget. Explicit confirmation is required.`,
        400,
      );
    }

    const original = conf.updateId ? this.orders.get(conf.updateId) : undefined;
    const timestamp = original?.createdAt ?? new Date(this.now()).toISOString();
    if (conf.updateId && (!original || this.snapshotOrder(original).status !== 'PLACED')) {
      throw new CommerceError('ORDER_CHANGED', 'This order can no longer be updated.', 409);
    }
    conf.used = true;
    const order: InternalOrder = {
      id: original?.id ?? `ORD_${randomUUID().toUpperCase()}`,
      userId: user.id,
      restaurant: toPublicRestaurant(restaurant),
      items,
      totalAmount: conf.totalAmount,
      etaMinutes: conf.etaMinutes,
      deliveryAddress: conf.deliveryAddress,
      deliveryCoords: conf.deliveryCoords,
      createdAt: timestamp,
    };

    this.orders.set(order.id, order);
    if (conf.checkout) conf.checkout = { ...conf.checkout, stage: 'placed', orderId: order.id };
    this.invalidateUserConfirmations(user.id);

    // Clear cart and reset chat constraints after placing order (REVIEW #4)
    cart.restaurantId = null;
    cart.items.clear();
    cart.constraints = {};

    return this.snapshotOrder(order);
  }

  trackOrder(user: UserProfile, orderId: string): Order {
    const order = this.orders.get(orderId);
    if (!order || order.userId !== user.id) {
      throw new CommerceError(
        'ORDER_NOT_FOUND',
        `Order "${orderId}" not found.`,
        404,
      );
    }
    return this.snapshotOrder(order);
  }

  chatHint(user: UserProfile) {
    const delivered = this.listOrders(user).filter(order => order.status === 'DELIVERED');
    if (delivered.length < 2) return null;

    // Newest first, so equal counts keep the most recently delivered choice.
    const counts = new Map<string, number>();
    for (const order of delivered) {
      for (const id of new Set(order.items.map(item => item.dish.id))) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    const constraints = this.lookupConstraints(user, {});
    for (const [id] of [...counts].sort((a, b) => b[1] - a[1])) {
      const dish = this.catalog.dishById.get(id);
      if (!dish || dish.price > user.defaultBudget) continue;
      const venue = this.catalog.restaurantById.get(dish.restaurant_id);
      if (!venue || venue.city !== user.city) continue;
      const current = this.availability(venue);
      if (current.is_open && checkDishSafety(dish, current, constraints).safe) {
        return { dish: dish.name, restaurant: venue.name };
      }
    }
    return null;
  }

  listOrders(user: UserProfile): Order[] {
    const result: Order[] = [];
    for (const order of this.orders.values()) {
      if (order.userId === user.id) {
        result.push(this.snapshotOrder(order));
      }
    }
    return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  cancelOrder(user: UserProfile, orderId: string, reason?: string): Order {
    const order = this.orders.get(orderId);
    if (!order || order.userId !== user.id) {
      throw new CommerceError(
        'ORDER_NOT_FOUND',
        `Order "${orderId}" not found.`,
        404,
      );
    }
    const current = this.snapshotOrder(order);
    if (!CANCELLABLE_STATUSES.has(current.status)) {
      throw new CommerceError(
        'ORDER_NOT_CANCELLABLE',
        `Order "${orderId}" is already ${current.status} and cannot be cancelled.`,
        400,
      );
    }

    order.cancelledAt = new Date(this.now()).toISOString();
    order.cancelReason = reason;
    return this.snapshotOrder(order);
  }

  private getOrCreateCart(userId: string): InternalCart {
    let cart = this.carts.get(userId);
    if (!cart) {
      cart = { restaurantId: null, items: new Map(), constraints: {} };
      this.carts.set(userId, cart);
    }
    return cart;
  }

  private mergeChatConstraints(
    user: UserProfile,
    current: Partial<CartConstraints>,
    incoming: ChatConstraintsInput,
  ): Partial<CartConstraints> {
    const mergedAllergens =
      incoming.allergens && incoming.allergens.length > 0
        ? normalizeAllergens([
            ...(current.allergens ?? []),
            ...incoming.allergens,
          ])
        : current.allergens;

    const mergedDiet = incoming.diet
      ? stricterDiet(user.diet, stricterDiet(current.diet ?? user.diet, incoming.diet))
      : current.diet;

    return {
      diet: mergedDiet,
      allergens: mergedAllergens,
      maxTotal: incoming.maxTotal ?? current.maxTotal,
      maxEtaMinutes: incoming.maxEtaMinutes ?? current.maxEtaMinutes,
    };
  }

  private computeEffectiveConstraints(
    user: UserProfile,
    stored: Partial<CartConstraints>,
  ): CartConstraints {
    return {
      diet: stricterDiet(user.diet, stored.diet),
      allergens: normalizeAllergens([
        ...user.allergens,
        ...(stored.allergens ?? []),
      ]),
      maxTotal: stored.maxTotal,
      maxEtaMinutes: stored.maxEtaMinutes,
    };
  }

  private getEffectiveConstraints(
    user: UserProfile,
    cart: InternalCart,
  ): CartConstraints {
    return this.computeEffectiveConstraints(user, cart.constraints);
  }

  private materializeItems(items: ReadonlyMap<string, number>): CartItem[] {
    const result: CartItem[] = [];
    for (const [dishId, quantity] of items.entries()) {
      const dish = this.catalog.dishById.get(dishId);
      if (!dish) continue;
      result.push({
        dish,
        quantity,
        lineTotal: dish.price * quantity,
      });
    }
    return result;
  }

  private computeTotals(
    user: UserProfile,
    restaurant: Restaurant | null,
    items: ReadonlyMap<string, number>,
  ): { totalAmount: number; etaMinutes: number | null } {
    if (!restaurant || items.size === 0) {
      return { totalAmount: 0, etaMinutes: null };
    }
    let totalAmount = 0;
    let maxPrep = 0;
    for (const [dishId, quantity] of items.entries()) {
      const dish = this.catalog.dishById.get(dishId);
      if (!dish) continue;
      totalAmount += dish.price * quantity;
      if (dish.prep_minutes > maxPrep) {
        maxPrep = dish.prep_minutes;
      }
    }
    const userCoords = resolveCoordinates(user.city, user.lat, user.lng);
    const { etaMinutes } = calculateEtaMinutes(maxPrep, userCoords, {
      lat: restaurant.lat,
      lng: restaurant.lng,
    });
    return { totalAmount, etaMinutes };
  }

  private buildCartView(user: UserProfile, cart: InternalCart): CartView {
    const restaurant = cart.restaurantId
      ? (this.catalog.restaurantById.get(cart.restaurantId) ?? null)
      : null;
    const { totalAmount, etaMinutes } = this.computeTotals(
      user,
      restaurant,
      cart.items,
    );
    return {
      userId: user.id,
      guest: isGuest(user),
      restaurant: restaurant ? toPublicRestaurant(restaurant) : null,
      items: this.materializeItems(cart.items),
      totalAmount,
      etaMinutes,
      constraints: this.getEffectiveConstraints(user, cart),
    };
  }

  private invalidateUserConfirmations(userId: string): void {
    for (const conf of this.confirmations.values()) {
      if (conf.userId === userId && !conf.used) {
        conf.invalidatedByCartEdit = true;
      }
    }
  }

  private snapshotOrder(order: InternalOrder): Order {
    const createdAtMs = Date.parse(order.createdAt);
    const refMs = order.cancelledAt ? Date.parse(order.cancelledAt) : this.now();
    const elapsedSteps = Math.min(
      Math.floor(Math.max(0, refMs - createdAtMs) / this.stepMs),
      LIFECYCLE_ORDER.length - 1,
    );

    const history: OrderStatusEvent[] = [];
    for (let i = 0; i <= elapsedSteps; i++) {
      history.push({
        status: LIFECYCLE_ORDER[i]!,
        at: new Date(createdAtMs + i * this.stepMs).toISOString(),
      });
    }

    if (order.cancelledAt) {
      history.push({ status: 'CANCELLED', at: order.cancelledAt });
      return {
        id: order.id,
        userId: order.userId,
        restaurant: order.restaurant,
        items: [...order.items],
        totalAmount: order.totalAmount,
        etaMinutes: order.etaMinutes,
        deliveryAddress: order.deliveryAddress,
        deliveryCoords: order.deliveryCoords,
        status: 'CANCELLED',
        history,
        cancelReason: order.cancelReason,
        createdAt: order.createdAt,
        updatedAt: order.cancelledAt,
      };
    }

    const status = LIFECYCLE_ORDER[elapsedSteps]!;
    return {
      id: order.id,
      userId: order.userId,
      restaurant: order.restaurant,
      items: [...order.items],
      totalAmount: order.totalAmount,
      etaMinutes: order.etaMinutes,
      deliveryAddress: order.deliveryAddress,
      deliveryCoords: order.deliveryCoords,
      status,
      history,
      createdAt: order.createdAt,
      updatedAt: history[history.length - 1]!.at,
    };
  }
}
