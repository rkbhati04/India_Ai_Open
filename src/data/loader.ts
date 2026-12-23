import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { normalizeAllergens } from '../domain/allergens.js';
import type { Dish, PublicRestaurant, Restaurant } from '../domain/types.js';

export interface Catalog {
  readonly restaurants: readonly Restaurant[];
  readonly dishes: readonly Dish[];
  readonly restaurantById: ReadonlyMap<string, Restaurant>;
  readonly dishById: ReadonlyMap<string, Dish>;
  readonly dishesByRestaurantId: ReadonlyMap<string, readonly Dish[]>;
}

const DEFAULT_DATASET_DIR = resolve(process.cwd(), 'dataset', 'twiggy_genie_v1');

/**
 * Strips `description` from a Restaurant before returning it to any API/MCP caller (D-007).
 */
export function toPublicRestaurant(restaurant: Restaurant): PublicRestaurant {
  // Allowlist public data so new text fields cannot carry instructions into tools.
  const { id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band } = restaurant;
  return { id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band };
}

export function loadCatalog(datasetDir: string = DEFAULT_DATASET_DIR): Catalog {
  const rawRestaurants = JSON.parse(
    readFileSync(resolve(datasetDir, 'restaurants.json'), 'utf8'),
  ) as Restaurant[];

  const rawDishes = JSON.parse(
    readFileSync(resolve(datasetDir, 'dishes.json'), 'utf8'),
  ) as Array<Omit<Dish, 'allergens'> & { allergens: string[] }>;

  const restaurantById = new Map<string, Restaurant>();
  for (const r of rawRestaurants) {
    restaurantById.set(r.id, r);
  }

  const dishById = new Map<string, Dish>();
  const dishesByRestaurantId = new Map<string, Dish[]>();
  const dishes: Dish[] = [];

  for (const raw of rawDishes) {
    const dish: Dish = {
      ...raw,
      allergens: normalizeAllergens(raw.allergens ?? []),
    };
    dishes.push(dish);
    dishById.set(dish.id, dish);

    const list = dishesByRestaurantId.get(dish.restaurant_id);
    if (list) {
      list.push(dish);
    } else {
      dishesByRestaurantId.set(dish.restaurant_id, [dish]);
    }
  }

  return {
    restaurants: rawRestaurants,
    dishes,
    restaurantById,
    dishById,
    dishesByRestaurantId,
  };
}
