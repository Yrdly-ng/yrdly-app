/**
 * Parcel sizes a seller can choose for YRDLY delivery. Quotes use the upper weight
 * and box of the chosen size, so the courier fee covers the real parcel.
 * Keep in step with the mobile app and the catalog_items check constraint.
 */
export const PACKAGE_SIZES = {
  small: { label: 'Small', hint: 'Phone, accessories, folded clothes · up to 2 kg', weightKg: 2, dimension: { length: 30, width: 20, height: 12 } },
  medium: { label: 'Medium', hint: 'Shoebox, small appliance · up to 5 kg', weightKg: 5, dimension: { length: 45, width: 35, height: 25 } },
  large: { label: 'Large', hint: 'Microwave, monitor · up to 15 kg', weightKg: 15, dimension: { length: 60, width: 45, height: 40 } },
  extra_large: { label: 'Extra large', hint: 'Small furniture, large appliance · up to 30 kg', weightKg: 30, dimension: { length: 80, width: 60, height: 50 } },
} as const;

export type PackageSize = keyof typeof PACKAGE_SIZES;
export const PACKAGE_SIZE_KEYS = Object.keys(PACKAGE_SIZES) as PackageSize[];

export function isPackageSize(value: unknown): value is PackageSize {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PACKAGE_SIZES, value);
}

/**
 * One parcel for several items: the smallest size that holds their combined weight and
 * is at least as big as the largest item. Null when the parcel would exceed the largest size.
 */
export function combinedPackageSize(lines: { size: PackageSize; quantity: number }[]): PackageSize | null {
  if (!lines.length || lines.some(line => !isPackageSize(line.size) || !Number.isInteger(line.quantity) || line.quantity < 1)) {
    return null;
  }
  const weight = lines.reduce((sum, line) => sum + PACKAGE_SIZES[line.size].weightKg * line.quantity, 0);
  const largest = Math.max(...lines.map(line => PACKAGE_SIZE_KEYS.indexOf(line.size)));
  return PACKAGE_SIZE_KEYS.find((size, index) => index >= largest && PACKAGE_SIZES[size].weightKg >= weight) ?? null;
}

/** Delivery on the client. The column only exists once its migration is applied, so read it only when on. */
export const deliveryEnabledClient = process.env.NEXT_PUBLIC_SHIPBUBBLE_DELIVERY_ENABLED === 'true';

const BASE_CATALOG_COLUMNS =
  'id, business_id, title, description, price, images, category, in_stock, quantity, inventory_count, created_at, updated_at' as const;

/**
 * Catalog columns the browser reads. Typed as the base list so Supabase can infer rows;
 * delivery_package_size is optional on CatalogItem and is present only when delivery is on.
 */
export const CATALOG_ITEM_COLUMNS = (deliveryEnabledClient
  ? `${BASE_CATALOG_COLUMNS}, delivery_package_size`
  : BASE_CATALOG_COLUMNS) as typeof BASE_CATALOG_COLUMNS;
