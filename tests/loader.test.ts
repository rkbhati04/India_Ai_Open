import { describe, expect, it } from 'vitest';
import { loadCatalog, toPublicRestaurant } from '../src/data/loader.js';

describe('loadCatalog', () => {
  const catalog = loadCatalog();

  it('loads all 120 restaurants and 3000 dishes with original IDs', () => {
    expect(catalog.restaurants).toHaveLength(120);
    expect(catalog.dishes).toHaveLength(3000);
    expect(catalog.restaurantById.get('R001')?.id).toBe('R001');
    expect(catalog.dishById.get('D0001')?.id).toBe('D0001');
    expect(catalog.dishesByRestaurantId.get('R001')).toHaveLength(25);
  });

  it('strips restaurant description in toPublicRestaurant (D-007)', () => {
    const r001 = catalog.restaurantById.get('R001')!;
    const pub = toPublicRestaurant(r001);
    expect(pub.id).toBe('R001');
    expect('description' in pub).toBe(false);
  });
});
