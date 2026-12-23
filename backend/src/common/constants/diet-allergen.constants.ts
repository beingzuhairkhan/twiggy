export const ALL_ALLOWED_ALLERGENS = [
  'peanuts',
  'tree nuts',
  'dairy',
  'eggs',
  'gluten',
  'soy',
  'fish',
  'shellfish',
  'sesame',
  'mustard',
] as const;

export type Allergen = (typeof ALL_ALLOWED_ALLERGENS)[number];

export const DIET_TO_EXCLUDED_FLAGS: Record<string, { noMeat: boolean; noFish: boolean; noEgg: boolean; requiresJainFriendly: boolean; mustBeVeg: boolean }> = {
  veg: { noMeat: true, noFish: true, noEgg: true, requiresJainFriendly: false, mustBeVeg: true },
  jain: { noMeat: true, noFish: true, noEgg: true, requiresJainFriendly: true, mustBeVeg: true },
  eggetarian: { noMeat: true, noFish: true, noEgg: false, requiresJainFriendly: false, mustBeVeg: false },
  nonveg: { noMeat: false, noFish: false, noEgg: false, requiresJainFriendly: false, mustBeVeg: false },
};

export const normalizeAllergen = (raw: string): string => raw.trim().toLowerCase();

export const ALLERGEN_ALIASES: Record<string, string> = {
  'peanut': 'peanuts',
  'groundnut': 'peanuts',
  'nuts': 'tree nuts',
  'tree nut': 'tree nuts',
  'almond': 'tree nuts',
  'cashew': 'tree nuts',
  'walnut': 'tree nuts',
  'milk': 'dairy',
  'lactose': 'dairy',
  'ghee': 'dairy',
  'paneer': 'dairy',
  'cheese': 'dairy',
  'butter': 'dairy',
  'curd': 'dairy',
  'yogurt': 'dairy',
  'egg': 'eggs',
  'wheat': 'gluten',
  'maida': 'gluten',
  'soya': 'soy',
  'prawn': 'shellfish',
  'shrimp': 'shellfish',
  'crab': 'shellfish',
  'lobster': 'shellfish',
};
