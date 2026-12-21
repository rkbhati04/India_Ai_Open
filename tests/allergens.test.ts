import { describe, expect, it } from 'vitest';
import {
  CANONICAL_ALLERGENS,
  UnknownAllergenError,
  normalizeAllergen,
  normalizeAllergens,
} from '../src/domain/allergens.js';

describe('normalizeAllergen', () => {
  it('accepts all 7 canonical dataset allergens', () => {
    for (const allergen of CANONICAL_ALLERGENS) {
      expect(normalizeAllergen(allergen)).toBe(allergen);
    }
  });

  it('normalizes plurals, casing, whitespace, and hyphens', () => {
    expect(normalizeAllergen('Peanuts')).toBe('peanut');
    expect(normalizeAllergen('  tree-nuts ')).toBe('tree_nut');
    expect(normalizeAllergen('Tree Nuts')).toBe('tree_nut');
    expect(normalizeAllergen('EGGS')).toBe('egg');
    expect(normalizeAllergen('milk')).toBe('dairy');
    expect(normalizeAllergen('wheat')).toBe('gluten');
    expect(normalizeAllergen('soya')).toBe('soy');
    expect(normalizeAllergen('prawns')).toBe('shellfish');
  });

  it('throws UnknownAllergenError on unrecognized, empty, or Object.prototype inputs', () => {
    expect(() => normalizeAllergen('sesame')).toThrow(UnknownAllergenError);
    expect(() => normalizeAllergen('')).toThrow(UnknownAllergenError);
    expect(() => normalizeAllergen('   ')).toThrow(UnknownAllergenError);
    expect(() => normalizeAllergen('constructor')).toThrow(UnknownAllergenError);
    expect(() => normalizeAllergen('toString')).toThrow(UnknownAllergenError);
  });
});

describe('normalizeAllergens', () => {
  it('deduplicates aliases that map to the same canonical allergen', () => {
    expect(normalizeAllergens(['peanuts', 'peanut', 'Peanuts'])).toEqual([
      'peanut',
    ]);
    expect(normalizeAllergens(['milk', 'dairy', 'eggs'])).toEqual([
      'dairy',
      'egg',
    ]);
  });

  it('expands "nuts" to both tree_nut and peanut', () => {
    expect(normalizeAllergens(['nuts']).sort()).toEqual(['peanut', 'tree_nut']);
  });
});
