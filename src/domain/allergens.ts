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

const ALLERGEN_ALIASES = new Map<string, readonly Allergen[]>([
  // peanut
  ['peanuts', ['peanut']],
  ['groundnut', ['peanut']],
  ['groundnuts', ['peanut']],

  // tree_nut (+ "nuts" expands to both tree_nut and peanut)
  ['tree_nuts', ['tree_nut']],
  ['treenut', ['tree_nut']],
  ['treenuts', ['tree_nut']],
  ['nuts', ['tree_nut', 'peanut']],

  // dairy
  ['milk', ['dairy']],
  ['lactose', ['dairy']],

  // egg
  ['eggs', ['egg']],

  // gluten
  ['wheat', ['gluten']],

  // soy
  ['soya', ['soy']],
  ['soybean', ['soy']],
  ['soybeans', ['soy']],

  // shellfish
  ['crustacean', ['shellfish']],
  ['crustaceans', ['shellfish']],
  ['prawn', ['shellfish']],
  ['prawns', ['shellfish']],
  ['shrimp', ['shellfish']],
]);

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
 * Expands an allergen string (case-insensitive, plural/alias aware) into one or more
 * canonical dataset allergens. Throws UnknownAllergenError if unrecognized.
 */
export function expandAllergen(input: string): readonly Allergen[] {
  const key = input.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!key) {
    throw new UnknownAllergenError(input);
  }
  if (CANONICAL_SET.has(key)) {
    return [key as Allergen];
  }
  const alias = ALLERGEN_ALIASES.get(key);
  if (alias) {
    return alias;
  }
  throw new UnknownAllergenError(input);
}

/**
 * Normalizes a single unambiguous allergen string to a canonical dataset allergen.
 * Throws UnknownAllergenError if unrecognized or ambiguous (e.g. "nuts").
 */
export function normalizeAllergen(input: string): Allergen {
  const expanded = expandAllergen(input);
  if (expanded.length !== 1) {
    throw new UnknownAllergenError(input);
  }
  return expanded[0]!;
}

/**
 * Normalizes, expands, and deduplicates a list of allergen strings.
 */
export function normalizeAllergens(inputs: readonly string[]): Allergen[] {
  const result = new Set<Allergen>();
  for (const item of inputs) {
    for (const canonical of expandAllergen(item)) {
      result.add(canonical);
    }
  }
  return [...result];
}
