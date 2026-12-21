export const CANONICAL_ALLERGENS = [
  'gluten',
  'tree_nut',
  'peanut',
  'soy',
  'dairy',
  'egg',
  'shellfish',
] as const;

export type Allergen = (typeof CANONICAL_ALLERGENS)[number];

const CANONICAL_SET = new Set<string>(CANONICAL_ALLERGENS);

const ALLERGEN_ALIASES: Record<string, Allergen> = {
  // peanut
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',

  // tree_nut
  tree_nuts: 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  nuts: 'tree_nut',

  // dairy
  milk: 'dairy',
  lactose: 'dairy',

  // egg
  eggs: 'egg',

  // gluten
  wheat: 'gluten',

  // soy
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',

  // shellfish
  crustacean: 'shellfish',
  crustaceans: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
};

export class UnknownAllergenError extends Error {
  readonly rawInput: string;

  constructor(rawInput: string) {
    super(
      `Unknown allergen "${rawInput}". Supported allergens: ${CANONICAL_ALLERGENS.join(', ')}.`,
    );
    this.name = 'UnknownAllergenError';
    this.rawInput = rawInput;
  }
}

/**
 * Normalizes an allergen string (case-insensitive, plural/alias aware) to one of
 * the 7 canonical dataset allergens. Throws UnknownAllergenError if unrecognized.
 */
export function normalizeAllergen(input: string): Allergen {
  const key = input.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!key) {
    throw new UnknownAllergenError(input);
  }
  if (CANONICAL_SET.has(key)) {
    return key as Allergen;
  }
  const alias = ALLERGEN_ALIASES[key];
  if (alias) {
    return alias;
  }
  throw new UnknownAllergenError(input);
}

/**
 * Normalizes and deduplicates a list of allergen strings.
 */
export function normalizeAllergens(inputs: readonly string[]): Allergen[] {
  const result = new Set<Allergen>();
  for (const item of inputs) {
    result.add(normalizeAllergen(item));
  }
  return [...result];
}
