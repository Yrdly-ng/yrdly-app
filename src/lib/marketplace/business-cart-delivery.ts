import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { isPackageSize } from './package-sizes';
import type { Party, ParcelLine } from './shipbubble-quote';

/**
 * A cart quote is bound to the cart's contents: cart_version changes on every cart edit,
 * so a quote for an older cart cannot pay for a newer one.
 */
export function cartQuoteKey(cartId: string, cartVersion: string): string {
  return `cart:${cartId}:${cartVersion}`;
}

/** The itemId a delivery quote for this order was sealed with. */
export function deliveryItemKey(tx: { item_id: string; item_type?: string | null; metadata?: any }): string {
  if (tx.item_type !== 'business_order') return tx.item_id;
  const cartId = tx.metadata?.cart_id;
  const version = tx.metadata?.cart_version;
  return typeof cartId === 'string' && typeof version === 'string' ? cartQuoteKey(cartId, version) : `order:${tx.item_id}`;
}

type Business = { owner_id: string; name: string; phone: string | null; email: string | null; location: any; is_active?: boolean };

export function senderFor(business: Business | null | undefined): Party | null {
  const address = typeof business?.location?.address === 'string' ? business.location.address : '';
  if (!business || !business.phone || !business.email || !address) return null;
  return { name: business.name, email: business.email, phone: business.phone, address };
}

export type CartParcel =
  | { ok: true; cartVersion: string; ownerId: string; sender: Party; lines: ParcelLine[]; subtotalKobo: number }
  | { ok: false; status: number; error: string };

const unavailable = (status: number, error: string): CartParcel => ({ ok: false, status, error });

/** The buyer's cart as one parcel from the business, with the subtotal checkout will charge. */
export async function loadCartParcel(cartId: string, buyerId: string): Promise<CartParcel> {
  const db = supabaseAdmin as any;
  const { data: cart, error } = await db.from('business_carts')
    .select('id,cart_version,businesses!inner(owner_id,name,phone,email,location,is_active,moderation_status,is_flagged)')
    .eq('id', cartId).eq('buyer_id', buyerId).maybeSingle();
  if (error) return unavailable(503, 'Delivery quotes are temporarily unavailable.');
  const business = Array.isArray(cart?.businesses) ? cart.businesses[0] : cart?.businesses;
  if (!cart || !business) return unavailable(404, 'Cart not found.');
  if (!business.is_active || business.moderation_status !== 'approved' || business.is_flagged || business.owner_id === buyerId) {
    return unavailable(404, 'This business is unavailable for delivery.');
  }

  const { data: rows, error: itemsError } = await db.from('business_cart_items')
    .select('quantity,catalog_items(title,price,category,in_stock,moderation_status,delivery_package_size)')
    .eq('cart_id', cart.id);
  if (itemsError) return unavailable(503, 'Delivery quotes are temporarily unavailable.');
  if (!rows?.length) return unavailable(422, 'Your cart is empty.');

  const lines: ParcelLine[] = [];
  let subtotalKobo = 0;
  for (const row of rows) {
    const item = Array.isArray(row.catalog_items) ? row.catalog_items[0] : row.catalog_items;
    const quantity = Number(row.quantity);
    const priceKobo = Math.round(Number(item?.price) * 100);
    if (!item || !item.in_stock || item.moderation_status !== 'approved' || !Number.isSafeInteger(priceKobo) || priceKobo <= 0 ||
      !Number.isInteger(quantity) || quantity < 1) {
      return unavailable(409, 'Some items in your cart are unavailable. Review your cart.');
    }
    if (!isPackageSize(item.delivery_package_size)) {
      return unavailable(422, `${String(item.title).slice(0, 60)} is not available for delivery yet.`);
    }
    subtotalKobo += priceKobo * quantity;
    lines.push({ name: item.title, price: priceKobo / 100, size: item.delivery_package_size, category: item.category, quantity });
  }

  const sender = senderFor(business);
  if (!sender) return unavailable(422, 'This business cannot offer delivery yet.');
  return { ok: true, cartVersion: cart.cart_version, ownerId: business.owner_id, sender, lines, subtotalKobo };
}

/** The parcel of a placed business order, for a support requote. */
export async function loadOrderParcel(orderId: string): Promise<{ sender: Party; ownerId: string; lines: ParcelLine[] } | null> {
  const db = supabaseAdmin as any;
  const { data: order, error } = await db.from('business_orders')
    .select('id,businesses!inner(owner_id,name,phone,email,location),business_order_items(product_title,quantity,unit_price,catalog_items(category,delivery_package_size))')
    .eq('id', orderId).maybeSingle();
  if (error) throw error;
  const business = Array.isArray(order?.businesses) ? order.businesses[0] : order?.businesses;
  const sender = senderFor(business);
  const items: any[] = order?.business_order_items ?? [];
  if (!sender || !items.length) return null;
  const lines: ParcelLine[] = [];
  for (const row of items) {
    const item = Array.isArray(row.catalog_items) ? row.catalog_items[0] : row.catalog_items;
    if (!isPackageSize(item?.delivery_package_size)) return null;
    lines.push({ name: row.product_title, price: Number(row.unit_price), size: item.delivery_package_size, category: item.category, quantity: Number(row.quantity) });
  }
  return { sender, ownerId: business.owner_id, lines };
}
