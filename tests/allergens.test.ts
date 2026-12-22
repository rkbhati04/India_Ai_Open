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

  it('accepts common aliases and spelling variants', () => {
    expect(normalizeAllergen('ground nut')).toBe('peanut');
    expect(normalizeAllergen('monkey nuts')).toBe('peanut');
    expect(normalizeAllergen('almonds')).toBe('tree_nut');
    expect(normalizeAllergen('cashews')).toBe('tree_nut');
    expect(normalizeAllergen('lactose')).toBe('dairy');
    expect(normalizeAllergen('dairy products')).toBe('dairy');
    expect(normalizeAllergen('egg whites')).toBe('egg');
    expect(normalizeAllergen('barley')).toBe('gluten');
    expect(normalizeAllergen('soy bean')).toBe('soy');
    expect(normalizeAllergen('soya beans')).toBe('soy');
    expect(normalizeAllergen('tofu')).toBe('soy');
    expect(normalizeAllergen('shell fish')).toBe('shellfish');
    expect(normalizeAllergen('seafood')).toBe('shellfish');
    expect(normalizeAllergen('shrimps')).toBe('shellfish');
    expect(normalizeAllergen('crabs')).toBe('shellfish');
    expect(normalizeAllergen('molluscs')).toBe('shellfish');
  });

  it('throws UnknownAllergenError on unrecognized, empty, or Object.prototype inputs', () => {
    expect(() => normalizeAllergen('sesame')).toThrow(UnknownAllergenError);
    expect(() => normalizeAllergen('mustard')).toThrow(UnknownAllergenError);
    expect(() => normalizeAllergen('sulfites')).toThrow(UnknownAllergenError);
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
