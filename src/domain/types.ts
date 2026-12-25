import type { Allergen } from './allergens.js';
import type { City } from './cities.js';

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export type DishVegType = 'veg' | 'egg' | 'nonveg';

export interface Restaurant {
  readonly id: string;
  readonly name: string;
  readonly city: City;
  readonly cuisine: string;
  readonly description: string;
  readonly lat: number;
  readonly lng: number;
  readonly rating: number;
  readonly open_hours: string;
  readonly is_open: boolean;
  readonly price_band: number;
}

/**
 * Public restaurant view exposed by tools and APIs.
 * Intentionally omits `description` (Decision D-007) to prevent prompt injection.
 */
export type PublicRestaurant = Omit<Restaurant, 'description'>;

export interface Dish {
  readonly id: string;
  readonly restaurant_id: string;
  readonly name: string;
  readonly veg_type: DishVegType;
  readonly jain_friendly: boolean;
  readonly spice_level: number;
  readonly allergens: readonly Allergen[];
  readonly price: number;
  readonly prep_minutes: number;
  readonly rating: number;
}

export interface UserProfile {
  readonly id: string;
  readonly email?: string;
  readonly isEval: boolean;
  readonly isGuest?: boolean;
  readonly city: City;
  readonly address: string;
  readonly lat?: number;
  readonly lng?: number;
  readonly diet: Diet;
  readonly allergens: readonly Allergen[];
  readonly defaultBudget: number;
}

// Older evaluator tokens also backed browser guests. Only newly issued,
// explicitly marked evaluator sessions qualify for the separate test flow.
export function isGuest(user: UserProfile): boolean {
  return user.isGuest === true || (!user.email && !(user.isEval && user.isGuest === false));
}

export interface CartConstraints {
  readonly diet: Diet;
  readonly allergens: readonly Allergen[];
  readonly maxTotal?: number;
  readonly maxEtaMinutes?: number;
}
