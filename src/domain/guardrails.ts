import type { Allergen } from './allergens.js';
import type { CartConstraints, Diet, Dish, Restaurant } from './types.js';

export type GuardrailViolationCode =
  | 'RESTAURANT_CLOSED'
  | 'DIET_VIOLATION'
  | 'ALLERGEN_VIOLATION';

export type SafetyCheckResult =
  | { readonly safe: true }
  | {
      readonly safe: false;
      readonly code: GuardrailViolationCode;
      readonly reason: string;
    };

/**
 * Deterministic diet compatibility check:
 * - jain: only jain_friendly veg dishes
 * - veg: veg dishes (no egg, no nonveg)
 * - eggetarian: veg or egg dishes (no nonveg)
 * - nonveg: all dishes
 */
export function isDietCompatible(diet: Diet, dish: Dish): boolean {
  switch (diet) {
    case 'jain':
      return dish.veg_type === 'veg' && dish.jain_friendly;
    case 'veg':
      return dish.veg_type === 'veg';
    case 'eggetarian':
      return dish.veg_type === 'veg' || dish.veg_type === 'egg';
    case 'nonveg':
      return true;
  }
}

export function findAllergenConflicts(
  blockedAllergens: readonly Allergen[],
  dish: Dish,
): Allergen[] {
  if (blockedAllergens.length === 0 || dish.allergens.length === 0) {
    return [];
  }
  const blockedSet = new Set<Allergen>(blockedAllergens);
  return dish.allergens.filter((a) => blockedSet.has(a));
}

/**
 * Enforces closed-restaurant, diet, and allergen guardrails in code.
 */
export function checkDishSafety(
  dish: Dish,
  restaurant: Restaurant,
  constraints: Pick<CartConstraints, 'diet' | 'allergens'>,
): SafetyCheckResult {
  if (!restaurant.is_open) {
    return {
      safe: false,
      code: 'RESTAURANT_CLOSED',
      reason: `Restaurant "${restaurant.name}" (${restaurant.id}) is currently closed.`,
    };
  }

  if (!isDietCompatible(constraints.diet, dish)) {
    return {
      safe: false,
      code: 'DIET_VIOLATION',
      reason: `Dish "${dish.name}" (${dish.id}, veg_type=${dish.veg_type}, jain_friendly=${dish.jain_friendly}) is not compatible with "${constraints.diet}" diet.`,
    };
  }

  const conflicts = findAllergenConflicts(constraints.allergens, dish);
  if (conflicts.length > 0) {
    return {
      safe: false,
      code: 'ALLERGEN_VIOLATION',
      reason: `Dish "${dish.name}" (${dish.id}) contains blocked allergen(s): ${conflicts.join(', ')}.`,
    };
  }

  return { safe: true };
}
