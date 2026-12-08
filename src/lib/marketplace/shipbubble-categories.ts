/**
 * Ship Bubble's package category decides which couriers may carry a parcel, and its
 * names and IDs differ between accounts (sandbox vs. docs), so YRDLY item categories map
 * to candidate names, resolved against the account's own list at quote time.
 */
const ELECTRONICS = ['electronics and gadgets', 'electronic gadgets', 'electronics'];
const HOT_FOOD = ['hot food', 'food'];
const DRY_FOOD = ['dry food and supplements', 'food'];
const GROCERIES = ['groceries', 'food'];
const FASHION = ['fashion wears', 'fashion'];
const JEWELLERY = ['jewelry', 'jewellery', 'accessories', 'fashion wears'];
const BEAUTY = ['health and beauty', 'beauty'];
const MEDICAL = ['medical supplies', 'health and beauty'];
const FURNITURE = ['furniture and fittings', 'furniture'];
const MACHINERY = ['machinery'];

const BY_ITEM_CATEGORY: Record<string, string[]> = {
  laptops: ELECTRONICS, 'mobile phones': ELECTRONICS, desktops: ELECTRONICS, tablets: ELECTRONICS,
  'computer parts': ELECTRONICS, networking: ELECTRONICS, gaming: ELECTRONICS,
  'printers & office equipment': ELECTRONICS, electronics: ELECTRONICS, computers: ELECTRONICS,
  'games & consoles': ELECTRONICS, 'home appliances': ELECTRONICS, appliances: ELECTRONICS,
  meals: HOT_FOOD, 'catering packages': HOT_FOOD,
  snacks: DRY_FOOD, 'baked goods': DRY_FOOD, desserts: DRY_FOOD, drinks: DRY_FOOD,
  supplements: DRY_FOOD, nutrition: DRY_FOOD, 'food & drinks': DRY_FOOD,
  groceries: GROCERIES, 'fresh produce': GROCERIES,
  clothing: FASHION, footwear: FASHION, bags: FASHION, fabrics: FASHION, sportswear: FASHION,
  jewellery: JEWELLERY, watches: JEWELLERY,
  'hair care': BEAUTY, 'skin care': BEAUTY, makeup: BEAUTY, fragrances: BEAUTY, 'nail care': BEAUTY,
  'beauty tools': BEAUTY, 'salon products': BEAUTY, 'personal care': BEAUTY,
  'beauty & personal care': BEAUTY, 'wellness products': BEAUTY,
  'health equipment': MEDICAL, 'first aid': MEDICAL, 'mobility aids': MEDICAL,
  furniture: FURNITURE, 'home & furniture': FURNITURE, 'home decor': FURNITURE, bedding: FURNITURE,
  'kitchen & dining': FURNITURE, 'garden & outdoor': FURNITURE,
  'fitness equipment': MACHINERY, 'sports equipment': MACHINERY, 'tools & equipment': MACHINERY,
  'car parts': MACHINERY, 'tyres & wheels': MACHINERY, 'motorcycle parts': MACHINERY,
};

/** Small, everyday parcels: books, accessories, toys and anything unmapped. */
export const FALLBACK_CATEGORY = 'light weight items';

/** Candidate Ship Bubble category names for a YRDLY item category, best first. */
export function shipbubbleCategoryCandidates(itemCategory?: string | null): string[] {
  const key = (itemCategory ?? '').trim().toLowerCase();
  return [...(BY_ITEM_CATEGORY[key] ?? []), FALLBACK_CATEGORY];
}

export type ShipbubbleCategory = { category_id: number; category: string };

/** Picks the first candidate the account offers; null when none is offered. */
export function resolveCategoryId(available: ShipbubbleCategory[], itemCategory?: string | null): number | null {
  const byName = new Map(available
    .filter(c => Number.isSafeInteger(c?.category_id) && c.category_id > 0 && typeof c.category === 'string')
    .map(c => [c.category.trim().toLowerCase(), c.category_id]));
  for (const name of shipbubbleCategoryCandidates(itemCategory)) {
    const id = byName.get(name);
    if (id) return id;
  }
  return null;
}
