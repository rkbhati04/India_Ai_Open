import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { ConversationStore } from '../db/conversations.js';
import { UnknownAllergenError } from '../domain/allergens.js';
import { resolveCoordinates, UnsupportedCityError } from '../domain/cities.js';
import { calculateEtaMinutes } from '../services/eta.js';
import type { UserProfile } from '../domain/types.js';
import { AuthError } from '../services/auth.js';
import {
  type CartView,
  type ChatConstraintsInput,
  CommerceError,
  type CommerceService,
  type Order,
  type RestaurantSearchResult,
} from '../services/commerce.js';

export type RunUserOp = <T>(
  userId: string,
  op: (user: UserProfile, svc: CommerceService) => T,
) => Promise<T>;

const DietEnum = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);

const CheckoutSchema = z.strictObject({
  conversation_id: z.uuid(),
  version: z.number().int().nonnegative(),
});

export async function checkConversation(
  conversations: ConversationStore,
  userId: string,
  conversationId: string,
  version?: number,
) {
  const chat = await conversations.get(userId, conversationId);
  if (!chat) throw new CommerceError('CONVERSATION_NOT_FOUND', 'Conversation not found.', 404);
  if (version !== undefined && chat.version !== version) {
    throw new CommerceError('CONVERSATION_CHANGED', 'Reload the conversation before continuing.', 409);
  }
}

export const ConstraintsSchema = z.strictObject({
  exclude_allergens: z.array(z.string()).optional(),
  diet: DietEnum.optional(),
  max_total: z.number().positive().optional(),
  max_eta_mins: z.number().int().positive().optional(),
});

export const AddCartItemSchema = z.strictObject({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(0).optional(),
  mode: z.enum(['add', 'set']).optional(),
  replace_cart: z.boolean().optional(),
  replace_dish_id: z.string().min(1).optional(),
  expected_items: z.array(z.strictObject({
    dish_id: z.string().min(1),
    quantity: z.number().int().positive(),
  })).optional(),
  constraints: ConstraintsSchema.optional(),
});

const CartItemOutSchema = z.strictObject({
  dish_id: z.string(),
  spice_level: z.number(),
  name: z.string(),
  quantity: z.number(),
  price: z.number(),
  line_total: z.number(),
});

const CartOutSchema = z.strictObject({
  guest: z.boolean(),
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  items: z.array(CartItemOutSchema),
  total: z.number(),
  eta_mins: z.number().nullable(),
  constraints: z.strictObject({
    diet: DietEnum,
    allergens: z.array(z.string()),
    max_total: z.number().optional(),
    max_eta_mins: z.number().optional(),
  }),
});

const OrderOutSchema = z.strictObject({
  order_id: z.string(),
  status: z.string(),
  total: z.number(),
  eta_mins: z.number(),
});

const TrackingOutSchema = OrderOutSchema.extend({
  items: z.array(CartItemOutSchema),
  timeline: z.array(z.strictObject({ status: z.string(), at: z.string() })),
});

export function mapConstraints(
  raw?: z.infer<typeof ConstraintsSchema>,
  topLevelDiet?: z.infer<typeof DietEnum>,
): ChatConstraintsInput | undefined {
  if (!raw && !topLevelDiet) return undefined;
  if (raw?.diet && topLevelDiet && raw.diet !== topLevelDiet) {
    throw new CommerceError('CONFLICTING_DIET', 'Use the same diet in both search fields.');
  }
  return {
    diet: raw?.diet ?? topLevelDiet,
    allergens: raw?.exclude_allergens,
    maxTotal: raw?.max_total,
    maxEtaMinutes: raw?.max_eta_mins,
  };
}

function formatItems(items: Order['items']) {
  return items.map((item) => ({
    dish_id: item.dish.id,
    spice_level: item.dish.spice_level,
    name: item.dish.name,
    quantity: item.quantity,
    price: item.dish.price,
    line_total: item.lineTotal,
  }));
}

export function formatSearch(results: RestaurantSearchResult[]) {
  return {
    restaurants: results.map((r) => ({
      restaurant_id: r.restaurant.id,
      name: r.restaurant.name,
      cuisine: r.restaurant.cuisine,
      rating: r.restaurant.rating,
      eta_mins: r.etaMinutes,
      distance_km: r.distanceKm,
      dishes: r.matchingDishes.map((d) => ({
        dish_id: d.id,
        name: d.name,
        price: d.price,
        rating: d.rating,
        veg_type: d.veg_type,
        spice_level: d.spice_level,
        eta_mins: d.etaMinutes,
        allergens: [...d.allergens],
      })),
    })),
  };
}

export function formatTracking(order: Order) {
  return { ...formatOrder(order), items: formatItems(order.items), timeline: [...order.history] };
}

export function formatCart(cart: CartView) {
  return {
    guest: cart.guest,
    restaurant_id: cart.restaurant?.id ?? null,
    restaurant_name: cart.restaurant?.name ?? null,
    items: formatItems(cart.items),
    total: cart.totalAmount,
    eta_mins: cart.etaMinutes,
    constraints: {
      diet: cart.constraints.diet,
      allergens: [...cart.constraints.allergens],
      ...(cart.constraints.maxTotal !== undefined
        ? { max_total: cart.constraints.maxTotal }
        : {}),
      ...(cart.constraints.maxEtaMinutes !== undefined
        ? { max_eta_mins: cart.constraints.maxEtaMinutes }
        : {}),
    },
  };
}

export function formatPreview(preview: ReturnType<CommerceService['previewOrder']>) {
  const requires: string[] = [];
  if (preview.requiresHighValueConfirmation) requires.push('high_value_confirmed');
  if (preview.overBudget) requires.push('over_budget_confirmed');
  return {
    ...(preview.related && { related: { ...preview.related, restaurant: preview.restaurant.name } }),
    confirmation_id: preview.confirmationId,
    expires_at: preview.expiresAt,
    items: formatItems(preview.items),
    total: preview.totalAmount,
    eta_mins: preview.etaMinutes,
    address: preview.deliveryAddress,
    requires,
    warnings: [...preview.warnings],
  };
}

export function formatOrder(order: Order) {
  return {
    order_id: order.id,
    status: order.status,
    total: order.totalAmount,
    eta_mins: order.etaMinutes,
  };
}

function okResult<T extends Record<string, unknown>>(data: T) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
    structuredContent: data,
  };
}

function errorResult(err: unknown) {
  let code = 'INTERNAL_ERROR';
  let message = 'Unexpected error.';
  if (err instanceof CommerceError) {
    code = err.code;
    message = err.message;
  } else if (err instanceof UnknownAllergenError) {
    code = 'UNKNOWN_ALLERGEN';
    message = err.message;
  } else if (err instanceof UnsupportedCityError) {
    code = 'UNSUPPORTED_CITY';
    message = err.message;
  } else if (err instanceof AuthError) {
    code = 'AUTH_ERROR';
    message = err.message;
  } else if (err instanceof Error) {
    message = err.message;
  }
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: JSON.stringify({ code, message }) }],
  };
}

export function registerTwiggyTools(
  server: McpServer,
  userId: string,
  runForUser: RunUserOp,
  conversations: ConversationStore,
): void {
  async function bindCheckout(input: z.infer<typeof CheckoutSchema> | undefined, action: 'preview' | 'place') {
    if (!input) return undefined;
    const { conversation_id: conversationId, version } = input;
    // A preview belongs to the next completed turn. Placement approves an already saved turn.
    await checkConversation(conversations, userId, conversationId, action === 'preview' ? version - 1 : version);
    return { conversationId, version };
  }

  server.registerTool(
    'search_restaurants',
    {
      description:
        'Search open restaurants and safe matching dishes in your city. Quote the dish-specific eta_mins. Restaurant eta_mins is the fastest displayed dish.',
      inputSchema: z.strictObject({
        query: z.string().optional(),
        temporary_filters: z.boolean().optional().describe("Apply constraints to this lookup only."),
        cuisine: z.string().optional(),
        diet: DietEnum.optional(),
        max_price: z.number().positive().optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta_mins: z.number().int().positive().optional(),
        max_spice_level: z.number().int().min(0).max(5).optional(),
        min_spice: z.number().int().min(0).max(5).optional(),
        min_spice_level: z.number().int().min(0).max(5).optional(),
        open_only: z.boolean().optional(),
        limit: z.number().int().min(1).max(50).optional(),
        constraints: ConstraintsSchema.optional(),
      }),
      outputSchema: z.strictObject({
        restaurants: z.array(
          z.strictObject({
            restaurant_id: z.string(),
            name: z.string(),
            cuisine: z.string(),
            rating: z.number(),
            distance_km: z.number(),
            eta_mins: z.number(),
            dishes: z.array(
              z.strictObject({
                dish_id: z.string(),
                name: z.string(),
                price: z.number(),
                rating: z.number().optional(),
                veg_type: z.string(),
                spice_level: z.number(),
                eta_mins: z.number().describe("Delivery time in minutes for this dish alone."),
                allergens: z.array(z.string()),
              }),
            ),
          }),
        ),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => {
      try {
        const results = await runForUser(userId, (user, svc) =>
          svc.searchRestaurants(user, {
            query: args.query,
            temporaryFilters: args.temporary_filters,
            cuisine: args.cuisine,
            maxPrice: args.max_price,
            minRating: args.min_rating,
            maxEtaMinutes: args.max_eta_mins,
            maxSpiceLevel: args.max_spice_level,
            minSpiceLevel: args.min_spice ?? args.min_spice_level,
            openOnly: args.open_only,
            limit: args.limit ?? 5,
            constraints: mapConstraints(args.constraints, args.diet),
          }),
        );

        return okResult(formatSearch(results));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'get_menu',
    {
      description: 'Get a restaurant menu with per-dish safety annotations.',
      inputSchema: z.strictObject({
        restaurant_id: z.string(),
        query: z.string().optional(),
        temporary_filters: z.boolean().optional().describe("Apply constraints to this lookup only."),
        max_price: z.number().positive().optional(),
        max_spice_level: z.number().int().min(0).max(5).optional(),
        min_spice: z.number().int().min(0).max(5).optional(),
        min_spice_level: z.number().int().min(0).max(5).optional(),
        safe_only: z.boolean().optional(),
        constraints: ConstraintsSchema.optional(),
      }),
      outputSchema: z.strictObject({
        restaurant_id: z.string(),
        name: z.string(),
        is_open: z.boolean(),
        eta_mins: z.number(),
        items: z.array(
          z.strictObject({
            dish_id: z.string(),
            name: z.string(),
            price: z.number(),
            rating: z.number().optional(),
            spice_level: z.number(),
            eta_mins: z.number(),
            is_safe_for_user: z.boolean(),
            reason: z.string().optional(),
          }),
        ),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => {
      try {
        const { menu, travelMinutes } = await runForUser(userId, (user, svc) => {
          const menu = svc.getMenu(user, {
            restaurantId: args.restaurant_id,
            query: args.query,
            temporaryFilters: args.temporary_filters,
            maxPrice: args.max_price,
            maxSpiceLevel: args.max_spice_level,
            minSpiceLevel: args.min_spice ?? args.min_spice_level,
            safeOnly: args.safe_only,
            constraints: mapConstraints(args.constraints),
          });
          const coords = resolveCoordinates(user.city, user.lat, user.lng);
          const travelMinutes = calculateEtaMinutes(0, coords, menu.restaurant).etaMinutes;
          return { menu, travelMinutes };
        });

        return okResult({
          restaurant_id: menu.restaurant.id,
          name: menu.restaurant.name,
          is_open: menu.restaurant.is_open,
          eta_mins: menu.etaMinutes,
          items: menu.dishes.map((entry) => ({
            dish_id: entry.dish.id,
            name: entry.dish.name,
            price: entry.dish.price,
            rating: entry.dish.rating,
            spice_level: entry.dish.spice_level,
            eta_mins: entry.dish.prep_minutes + travelMinutes,
            is_safe_for_user: entry.safe,
            ...(entry.unsafeReason ? { reason: entry.unsafeReason } : {}),
          })),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'add_to_cart',
    {
      description:
        'Add a dish or set its final quantity (0 removes it). To swap within a restaurant, ' +
        'pass replace_dish_id to remove that line and transfer its quantity unless specified. ' +
        'Pass expected_items with all current dish IDs and quantities to reject stale edits.',
      inputSchema: AddCartItemSchema,
      outputSchema: CartOutSchema,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async (args) => {
      try {
        const cart = await runForUser(userId, (user, svc) =>
          svc.addToCart(user, {
            dishId: args.dish_id,
            quantity: args.quantity,
            mode: args.mode,
            replaceCart: args.replace_cart,
            replaceDishId: args.replace_dish_id,
            expectedItems: args.expected_items?.map(i => ({ dishId: i.dish_id, quantity: i.quantity })),
            constraints: mapConstraints(args.constraints),
          }),
        );
        return okResult(formatCart(cart));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'view_cart',
    {
      description: 'View the current cart items, total, ETA, and constraints.',
      inputSchema: z.strictObject({
        constraints: ConstraintsSchema.optional(),
      }),
      outputSchema: CartOutSchema,
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => {
      try {
        const cart = await runForUser(userId, (user, svc) =>
          svc.viewCart(user, mapConstraints(args.constraints)),
        );
        return okResult(formatCart(cart));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'preview_order',
    {
      description:
        'Preview the current cart and generate a short-lived confirmation_id required by place_order.',
      inputSchema: z.strictObject({
        checkout: CheckoutSchema.extend({
          constraints: ConstraintsSchema.optional(),
          decision: z.enum(['separate', 'update']).optional(),
        }).optional(),
      }),
      outputSchema: z.strictObject({
        related: z.strictObject({
          restaurant: z.string(), status: z.string(), count: z.number(), total: z.number(),
          duplicate: z.boolean(), canUpdate: z.boolean(), decision: z.enum(['separate','update']).optional(),
        }).optional(),
        confirmation_id: z.string(),
        expires_at: z.string(),
        items: z.array(CartItemOutSchema),
        total: z.number(),
        eta_mins: z.number(),
        address: z.string(),
        requires: z.array(z.string()),
        warnings: z.array(z.string()),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => {
      try {
        const checkout = await bindCheckout(args.checkout, 'preview');
        const preview = await runForUser(userId, (user, svc) =>
          svc.previewOrder(user, checkout, mapConstraints(args.checkout?.constraints), args.checkout?.decision),
        );
        return okResult(formatPreview(preview));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'place_order',
    {
      description:
        'Place an order using a valid confirmation_id from preview_order.',
      inputSchema: z.strictObject({
        confirmation_id: z.string(),
        checkout: CheckoutSchema.optional(),
        high_value_confirmed: z.boolean().optional(),
        over_budget_confirmed: z.boolean().optional(),
      }),
      outputSchema: OrderOutSchema,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async (args) => {
      try {
        const checkout = await bindCheckout(args.checkout, 'place');
        const order = await runForUser(userId, (user, svc) =>
          svc.placeOrder(user, {
            checkout,
            confirmationId: args.confirmation_id,
            highValueConfirmed: args.high_value_confirmed,
            overBudgetConfirmed: args.over_budget_confirmed,
          }),
        );
        return okResult(formatOrder(order));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'track_order',
    {
      description: 'Track an order status and ETA.',
      inputSchema: z.strictObject({
        order_id: z.string(),
      }),
      outputSchema: TrackingOutSchema,
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        const order = await runForUser(userId, (user, svc) =>
          svc.trackOrder(user, args.order_id),
        );
        return okResult(formatTracking(order));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'cancel_order',
    {
      description: 'Cancel an order if it has not yet started preparing.',
      inputSchema: z.strictObject({
        order_id: z.string(),
        reason: z.string().optional(),
      }),
      outputSchema: OrderOutSchema,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async (args) => {
      try {
        const order = await runForUser(userId, (user, svc) =>
          svc.cancelOrder(user, args.order_id, args.reason),
        );
        return okResult(formatOrder(order));
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
