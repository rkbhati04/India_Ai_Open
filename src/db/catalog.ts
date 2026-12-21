import type { Catalog } from '../data/loader.js';
import { normalizeAllergens } from '../domain/allergens.js';
import type { Dish, Restaurant } from '../domain/types.js';
import type { Queryable } from './pool.js';

export async function loadCatalogFromDb(pool: Queryable): Promise<Catalog> {
  const restRes = await pool.query<{ data: Restaurant }>(
    'select data from restaurants order by id',
  );
  const dishRes = await pool.query<{
    data: Omit<Dish, 'allergens'> & { allergens: string[] };
  }>('select data from dishes order by id');

  const restaurants: Restaurant[] = restRes.rows.map((r) => r.data);
  const restaurantById = new Map<string, Restaurant>();
  for (const r of restaurants) {
    restaurantById.set(r.id, r);
  }

  const dishes: Dish[] = [];
  const dishById = new Map<string, Dish>();
  const dishesByRestaurantId = new Map<string, Dish[]>();

  for (const row of dishRes.rows) {
    const raw = row.data;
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
    restaurants,
    dishes,
    restaurantById,
    dishById,
    dishesByRestaurantId,
  };
}
