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
  ['ground_nut', ['peanut']],
  ['ground_nuts', ['peanut']],
  ['monkey_nut', ['peanut']],
  ['monkey_nuts', ['peanut']],

  // tree_nut (+ "nuts" expands to both tree_nut and peanut)
  ['tree_nuts', ['tree_nut']],
  ['treenut', ['tree_nut']],
  ['treenuts', ['tree_nut']],
  ['nuts', ['tree_nut', 'peanut']],
  ['almond', ['tree_nut']],
  ['almonds', ['tree_nut']],
  ['cashew', ['tree_nut']],
  ['cashews', ['tree_nut']],
  ['walnut', ['tree_nut']],
  ['walnuts', ['tree_nut']],
  ['pistachio', ['tree_nut']],
  ['pistachios', ['tree_nut']],
  ['hazelnut', ['tree_nut']],
  ['hazelnuts', ['tree_nut']],
  ['pecan', ['tree_nut']],
  ['pecans', ['tree_nut']],
  ['macadamia', ['tree_nut']],
  ['macadamias', ['tree_nut']],
  ['brazil_nut', ['tree_nut']],
  ['brazil_nuts', ['tree_nut']],
  ['pine_nut', ['tree_nut']],
  ['pine_nuts', ['tree_nut']],

  // dairy
  ['milk', ['dairy']],
  ['lactose', ['dairy']],
  ['dairy_product', ['dairy']],
  ['dairy_products', ['dairy']],
  ['milk_product', ['dairy']],
  ['milk_products', ['dairy']],
  ['cow_milk', ['dairy']],
  ['buffalo_milk', ['dairy']],

  // egg
  ['eggs', ['egg']],
  ['egg_white', ['egg']],
  ['egg_whites', ['egg']],
  ['egg_yolk', ['egg']],
  ['egg_yolks', ['egg']],

  // gluten
  ['wheat', ['gluten']],
  ['wheats', ['gluten']],
  ['barley', ['gluten']],
  ['rye', ['gluten']],

  // soy
  ['soya', ['soy']],
  ['soybean', ['soy']],
  ['soybeans', ['soy']],
  ['soy_bean', ['soy']],
  ['soy_beans', ['soy']],
  ['soya_bean', ['soy']],
  ['soya_beans', ['soy']],
  ['edamame', ['soy']],
  ['tofu', ['soy']],

  // shellfish
  ['crustacean', ['shellfish']],
  ['crustaceans', ['shellfish']],
  ['prawn', ['shellfish']],
  ['prawns', ['shellfish']],
  ['shrimp', ['shellfish']],
  ['shrimps', ['shellfish']],
  ['shell_fish', ['shellfish']],
  ['seafood', ['shellfish']],
  ['crab', ['shellfish']],
  ['crabs', ['shellfish']],
  ['lobster', ['shellfish']],
  ['lobsters', ['shellfish']],
  ['clam', ['shellfish']],
  ['clams', ['shellfish']],
  ['oyster', ['shellfish']],
  ['oysters', ['shellfish']],
  ['mussel', ['shellfish']],
  ['mussels', ['shellfish']],
  ['scallop', ['shellfish']],
  ['scallops', ['shellfish']],
  ['mollusc', ['shellfish']],
  ['molluscs', ['shellfish']],
  ['mollusk', ['shellfish']],
  ['mollusks', ['shellfish']],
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
