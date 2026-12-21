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
  readonly matchingDishes: readonly Dish[];
}

export interface GetMenuInput {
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
  readonly extraAllergens?: readonly string[];
  readonly dietOverride?: Diet;
  readonly maxTotal?: number;
  readonly maxEtaMinutes?: number;
  readonly constraints?: ChatConstraintsInput;
}

export interface OrderPreview {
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

export interface PlaceOrderInput {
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
}

interface InternalOrder extends Omit<Order, 'status' | 'history' | 'updatedAt' | 'cancelReason'> {
  status: OrderStatus;
  history: OrderStatusEvent[];
  cancelReason?: string;
  updatedAt: string;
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
): string {
  const sorted = [...items.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dishId, qty]) => [dishId, qty, catalog.dishById.get(dishId)?.price ?? 0]);
  return createHash('sha256')
    .update(
      JSON.stringify({
        restaurantId,
        sorted,
        deliveryAddress,
        deliveryCoords,
      }),
    )
    .digest('hex');
}

export interface CommerceOptions {
  readonly confirmationTtlMs?: number;
  readonly simulatorStepMs?: number; // 0 disables auto-timer (tests can call advanceOrder)
  readonly now?: () => number;
  readonly onOrderUpdate?: (order: Order) => void;
}

export class CommerceService {
  private readonly catalog: Catalog;
  private readonly carts = new Map<string, InternalCart>();
  private readonly confirmations = new Map<string, InternalConfirmation>();
  private readonly orders = new Map<string, InternalOrder>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly confirmationTtlMs: number;
  private readonly simulatorStepMs: number;
  private readonly now: () => number;
  private readonly onOrderUpdate?: (order: Order) => void;

  constructor(catalog: Catalog, options: CommerceOptions = {}) {
    this.catalog = catalog;
    this.confirmationTtlMs = options.confirmationTtlMs ?? 5 * 60 * 1000;
    this.simulatorStepMs = options.simulatorStepMs ?? 5000;
    this.now = options.now ?? (() => Date.now());
    this.onOrderUpdate = options.onOrderUpdate;
  }

  /**
   * Stops all pending simulator timers (call on server shutdown or test teardown).
   */
  dispose(): void {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  searchRestaurants(
    user: UserProfile,
    input: SearchRestaurantsInput = {},
  ): RestaurantSearchResult[] {
    const cart = this.getOrCreateCart(user.id);
    if (input.constraints) {
      cart.constraints = this.mergeChatConstraints(
        user,
        cart.constraints,
        input.constraints,
      );
    }
    const effective = this.getEffectiveConstraints(user, cart);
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

    for (const restaurant of this.catalog.restaurants) {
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
      const restaurantNameMatches =
        !queryLower ||
        restaurant.name.toLowerCase().includes(queryLower) ||
        restaurant.cuisine.toLowerCase().includes(queryLower);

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

      const minEta = Math.min(...safeDishesWithEta.map((d) => d.etaMinutes));
      const distanceKm = safeDishesWithEta[0]!.distanceKm;
      const sortedDishes = [...safeDishesWithEta]
        .sort((a, b) => b.dish.rating - a.dish.rating)
        .map((x) => x.dish);

      results.push({
        restaurant: toPublicRestaurant(restaurant),
        etaMinutes: minEta,
        distanceKm,
        matchingDishes: sortedDishes.slice(0, 5),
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

    const cart = this.getOrCreateCart(user.id);
    if (input.constraints) {
      cart.constraints = this.mergeChatConstraints(
        user,
        cart.constraints,
        input.constraints,
      );
    }

    const userCoords = resolveCoordinates(user.city, user.lat, user.lng);
    const rawDishes = this.catalog.dishesByRestaurantId.get(restaurant.id) ?? [];
    const minPrep =
      rawDishes.length > 0
        ? Math.min(...rawDishes.map((d) => d.prep_minutes))
        : 15;
    const { etaMinutes, distanceKm } = calculateEtaMinutes(
      minPrep,
      userCoords,
      { lat: restaurant.lat, lng: restaurant.lng },
    );

    const queryLower = input.query?.trim().toLowerCase();
    const safeOnly = input.safeOnly ?? false;
    const constraints = this.getEffectiveConstraints(user, cart);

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

      const safety = checkDishSafety(dish, restaurant, constraints);
      if (safeOnly && !safety.safe) continue;

      dishes.push({
        dish,
        safe: safety.safe,
        unsafeReason: safety.safe ? undefined : safety.reason,
      });
    }

    return {
      restaurant: toPublicRestaurant(restaurant),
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

    const mode = input.mode ?? 'add';
    const quantity = input.quantity ?? 1;
    if (!Number.isInteger(quantity) || quantity < 0 || (mode === 'add' && quantity === 0)) {
      throw new CommerceError(
        'INVALID_QUANTITY',
        'Quantity must be a positive integer (or 0 with mode="set" to remove).',
        400,
      );
    }

    const cart = this.getOrCreateCart(user.id);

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
    const safety = checkDishSafety(dish, restaurant, effectiveConstraints);
    if (!safety.safe) {
      throw new CommerceError(safety.code, safety.reason, 400);
    }

    // Compute tentative cart state to check maxTotal & maxEtaMinutes (no bypass flags)
    const baseItems = switchingRestaurant ? new Map<string, number>() : cart.items;
    const nextQty =
      mode === 'set' ? quantity : (baseItems.get(dish.id) ?? 0) + quantity;
    const tentativeItems = new Map(baseItems);
    tentativeItems.set(dish.id, nextQty);

    const { totalAmount, etaMinutes } = this.computeTotals(
      user,
      restaurant,
      tentativeItems,
    );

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

  previewOrder(user: UserProfile): OrderPreview {
    const cart = this.getOrCreateCart(user.id);
    if (!cart.restaurantId || cart.items.size === 0) {
      throw new CommerceError('EMPTY_CART', 'Your cart is empty.', 400);
    }

    const restaurant = this.catalog.restaurantById.get(cart.restaurantId);
    if (!restaurant) {
      throw new CommerceError('RESTAURANT_NOT_FOUND', 'Restaurant not found.', 404);
    }

    const constraints = this.getEffectiveConstraints(user, cart);
    const items = this.materializeItems(cart.items);

    for (const item of items) {
      const safety = checkDishSafety(item.dish, restaurant, constraints);
      if (!safety.safe) {
        throw new CommerceError(safety.code, safety.reason, 400);
      }
    }

    const { totalAmount, etaMinutes } = this.computeTotals(
      user,
      restaurant,
      cart.items,
    );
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
    const budgetLimit = constraints.maxTotal ?? user.defaultBudget;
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
      ),
      totalAmount,
      etaMinutes: finalEta,
      deliveryAddress,
      deliveryCoords,
      requiresHighValueConfirmation,
      overBudget,
      expiresAtMs,
      used: false,
    });

    return {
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
  }

  placeOrder(user: UserProfile, input: PlaceOrderInput): Order {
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
    if (conf.used) {
      throw new CommerceError(
        'CONFIRMATION_USED',
        'This confirmation ID has already been used. Run preview_order again.',
        400,
      );
    }
    if (this.now() > conf.expiresAtMs) {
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
    );
    if (cart.restaurantId !== conf.restaurantId || currentHash !== conf.cartHash) {
      throw new CommerceError(
        'CART_CHANGED',
        'Cart or delivery address was modified after preview_order. Run preview_order again.',
        409,
      );
    }

    const restaurant = this.catalog.restaurantById.get(cart.restaurantId)!;
    const constraints = this.getEffectiveConstraints(user, cart);
    const items = this.materializeItems(cart.items);
    for (const item of items) {
      const safety = checkDishSafety(item.dish, restaurant, constraints);
      if (!safety.safe) {
        throw new CommerceError(safety.code, safety.reason, 400);
      }
    }

    if (conf.requiresHighValueConfirmation && input.highValueConfirmed !== true) {
      throw new CommerceError(
        'HIGH_VALUE_CONFIRMATION_REQUIRED',
        `Order total ₹${conf.totalAmount} exceeds ₹2,000. Explicit confirmation is required.`,
        400,
      );
    }

    if (conf.overBudget && input.overBudgetConfirmed !== true) {
      throw new CommerceError(
        'OVER_BUDGET_CONFIRMATION_REQUIRED',
        `Order total ₹${conf.totalAmount} exceeds your budget. Explicit confirmation is required.`,
        400,
      );
    }

    conf.used = true;
    const timestamp = new Date(this.now()).toISOString();
    const order: InternalOrder = {
      id: `ORD_${randomUUID().slice(0, 8).toUpperCase()}`,
      userId: user.id,
      restaurant: toPublicRestaurant(restaurant),
      items,
      totalAmount: conf.totalAmount,
      etaMinutes: conf.etaMinutes,
      deliveryAddress: conf.deliveryAddress,
      deliveryCoords: conf.deliveryCoords,
      status: 'PLACED',
      history: [{ status: 'PLACED', at: timestamp }],
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    this.orders.set(order.id, order);

    // Clear cart and reset chat constraints after placing order (REVIEW #4)
    cart.restaurantId = null;
    cart.items.clear();
    cart.constraints = {};

    this.scheduleNextTransition(order.id);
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
    if (!CANCELLABLE_STATUSES.has(order.status)) {
      throw new CommerceError(
        'ORDER_NOT_CANCELLABLE',
        `Order "${orderId}" is already ${order.status} and cannot be cancelled.`,
        400,
      );
    }

    const timestamp = new Date(this.now()).toISOString();
    order.status = 'CANCELLED';
    order.cancelReason = reason;
    order.updatedAt = timestamp;
    order.history.push({ status: 'CANCELLED', at: timestamp });

    const snap = this.snapshotOrder(order);
    this.onOrderUpdate?.(snap);
    return snap;
  }

  /**
   * Advances an order one step along PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED.
   * Used both by the background simulator and deterministic tests.
   */
  advanceOrder(orderId: string): Order | null {
    const order = this.orders.get(orderId);
    if (!order || order.status === 'CANCELLED' || order.status === 'DELIVERED') {
      return null;
    }

    const idx = LIFECYCLE_ORDER.indexOf(order.status);
    if (idx === -1 || idx >= LIFECYCLE_ORDER.length - 1) {
      return null;
    }

    const nextStatus = LIFECYCLE_ORDER[idx + 1]!;
    const timestamp = new Date(this.now()).toISOString();
    order.status = nextStatus;
    order.updatedAt = timestamp;
    order.history.push({ status: nextStatus, at: timestamp });

    const snap = this.snapshotOrder(order);
    this.onOrderUpdate?.(snap);
    if (nextStatus !== 'DELIVERED') {
      this.scheduleNextTransition(orderId);
    }
    return snap;
  }

  private scheduleNextTransition(orderId: string): void {
    if (this.simulatorStepMs <= 0) return;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.advanceOrder(orderId);
    }, this.simulatorStepMs);
    timer.unref?.();
    this.timers.add(timer);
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
        conf.used = true;
      }
    }
  }

  private snapshotOrder(order: InternalOrder): Order {
    return {
      ...order,
      items: [...order.items],
      history: [...order.history],
    };
  }
}
