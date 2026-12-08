import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { deliveryItemKey, loadOrderParcel, senderFor } from './business-cart-delivery';
import { isPackageSize } from './package-sizes';
import {
  DELIVERY_QUOTE_TTL_MS, deliveryQuoteId, getShipbubblePickupOptions, getShipbubbleWalletKobo,
  readDeliveryQuote, sealDeliveryQuote, ShipbubbleQuoteError, type QuoteConfig,
} from './shipbubble-quote';
import { bookShipment, getShipments, isShipmentOrderId, ShipbubbleBookingError } from './shipbubble-shipments';

/**
 * Support tools for courier orders held for a person. A Ship Bubble quote can be booked
 * only once (even after a cancellation), so a rebooking always starts from a fresh quote.
 */

export const SUPPORT_COLUMNS =
  'id,status,buyer_id,seller_id,item_id,item_type,amount,metadata,delivery_details,created_at,updated_at';

/** Reasons where nothing is booked, so a fresh courier can be booked. */
const REBOOKABLE = new Set(['booking_rejected', 'quote_expired', 'quote_invalid', 'courier_cancelled', 'confirmed_not_booked']);
/** Reasons where a shipment may exist; support must attach it or confirm there is none. */
const UNCERTAIN = new Set(['booking_uncertain', 'booking_not_saved', 'booking_stalled']);
/** Booked and fine, only flagged for a look. */
const FLAG_ONLY = new Set(['charged_more_than_quote']);

export const STALLED_BOOKING_MS = 5 * 60_000;

type SupportTx = {
  id: string; status: string; buyer_id: string; seller_id: string; item_id: string; item_type: string | null; amount: number | string;
  metadata: Record<string, unknown> | null; delivery_details: Record<string, any>;
};

export type SupportResult = { status: number; error?: string; data?: unknown };

/** The reason an order needs support, or null. A booking left mid-way counts as stalled. */
export function supportReason(details: Record<string, any> | null | undefined, now = Date.now()): string | null {
  if (!details || details.option !== 'shipbubble') return null;
  if (typeof details.review_reason === 'string' && details.review_reason) return details.review_reason;
  if (details.delivery_status === 'booking') {
    const started = Date.parse(details.booking_started_at);
    if (!Number.isFinite(started) || now - started > STALLED_BOOKING_MS) return 'booking_stalled';
  }
  return null;
}

/** Which support actions apply to an order in its current state. */
export function supportActions(tx: { status: string; delivery_details: Record<string, any> }, now = Date.now()) {
  const reason = supportReason(tx.delivery_details, now);
  const paid = tx.status === 'paid';
  return {
    reason,
    attach: Boolean(reason && UNCERTAIN.has(reason)),
    confirmNotBooked: Boolean(reason && UNCERTAIN.has(reason)),
    rebook: Boolean(paid && reason && REBOOKABLE.has(reason)),
    clear: Boolean(reason && FLAG_ONLY.has(reason)),
  };
}

async function loadTx(id: string): Promise<SupportTx | null> {
  const { data, error } = await supabaseAdmin.from('escrow_transactions').select(SUPPORT_COLUMNS)
    .eq('id', id).eq('delivery_details->>option', 'shipbubble').maybeSingle();
  if (error) throw error;
  return data as SupportTx | null;
}

/** Changes delivery_details only if the delivery is still in the state support saw. */
async function swap(tx: SupportTx, next: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.from('escrow_transactions')
    .update({ delivery_details: next, updated_at: new Date().toISOString() })
    .eq('id', tx.id).eq('status', tx.status)
    .eq('delivery_details->>delivery_status', tx.delivery_details.delivery_status)
    .select('id').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

const changed: SupportResult = { status: 409, error: 'This delivery changed. Refresh and try again.' };
const supportNote = (adminId: string, action: string) => ({ by: adminId, action, at: new Date().toISOString() });

/** Support found the shipment on Ship Bubble's dashboard: link it so tracking resumes. */
export async function attachShipment(config: QuoteConfig, id: string, orderId: string, adminId: string): Promise<SupportResult> {
  if (!isShipmentOrderId(orderId)) return { status: 400, error: 'Enter the Ship Bubble order id, e.g. SB-6BAD4363F17C.' };
  const tx = await loadTx(id);
  if (!tx || !supportActions(tx).attach) return { status: 409, error: 'This delivery does not need a shipment attached.' };
  const [shipment] = await getShipments(config, [orderId]);
  if (!shipment) return { status: 404, error: 'Ship Bubble has no shipment with that id.' };
  const ok = await swap(tx, {
    ...tx.delivery_details,
    delivery_status: shipment.status && shipment.status !== 'cancelled' ? shipment.status : 'pending',
    shipment_id: shipment.orderId,
    tracking_url: shipment.trackingUrl,
    courier_name: shipment.courierName ?? tx.delivery_details.courier_name,
    review_reason: null,
    shipment_id_unsaved: null,
    support: supportNote(adminId, 'attach'),
  });
  return ok ? { status: 200 } : changed;
}

/** Support checked Ship Bubble's dashboard and no shipment exists, so a rebooking is safe. */
export async function confirmNotBooked(id: string, adminId: string): Promise<SupportResult> {
  const tx = await loadTx(id);
  if (!tx || !supportActions(tx).confirmNotBooked) return { status: 409, error: 'This delivery is not awaiting that check.' };
  const ok = await swap(tx, {
    ...tx.delivery_details, delivery_status: 'needs_review', review_reason: 'confirmed_not_booked',
    support: supportNote(adminId, 'confirm_not_booked'),
  });
  return ok ? { status: 200 } : changed;
}

/** Clears a flag on a delivery that is otherwise fine (e.g. charged above the quote). */
export async function clearFlag(id: string, adminId: string): Promise<SupportResult> {
  const tx = await loadTx(id);
  if (!tx || !supportActions(tx).clear) return { status: 409, error: 'This delivery has no flag to clear.' };
  const ok = await swap(tx, { ...tx.delivery_details, review_reason: null, support: supportNote(adminId, 'clear') });
  return ok ? { status: 200 } : changed;
}

async function loadItemParcel(itemId: string, price: number) {
  const { data: item, error } = await supabaseAdmin.from('catalog_items')
    .select('title, category, delivery_package_size, businesses!inner(owner_id, name, phone, email, location)')
    .eq('id', itemId).maybeSingle();
  if (error) throw error;
  const business = Array.isArray(item?.businesses) ? item.businesses[0] : item?.businesses;
  const sender = senderFor(business);
  if (!item || !business || !sender || !isPackageSize(item.delivery_package_size)) return null;
  return {
    sender, ownerId: business.owner_id,
    lines: [{ name: item.title, price, size: item.delivery_package_size, category: item.category, quantity: 1 }],
  };
}

/** Fresh courier options for the same parcel, seller and recipient, as sealed quotes. */
export async function requote(config: QuoteConfig, id: string): Promise<SupportResult> {
  const tx = await loadTx(id);
  if (!tx || !supportActions(tx).rebook) return { status: 409, error: 'This delivery cannot be rebooked now.' };
  const original = typeof tx.delivery_details.quote === 'string' ? readDeliveryQuote(config, tx.delivery_details.quote) : null;
  if (!original?.recipient) return { status: 409, error: 'The delivery address is not on record. Contact the buyer to rebook.' };

  const parcel = tx.item_type === 'business_order' ? await loadOrderParcel(tx.item_id) : await loadItemParcel(tx.item_id, Number(tx.amount));
  if (!parcel || parcel.ownerId !== tx.seller_id) {
    return { status: 409, error: 'The seller or item details needed for a courier are missing.' };
  }

  try {
    const [options, walletKobo] = await Promise.all([
      getShipbubblePickupOptions(config, parcel.sender, original.recipient, { lines: parcel.lines }),
      getShipbubbleWalletKobo(config),
    ]);
    const expiresAt = Date.now() + DELIVERY_QUOTE_TTL_MS;
    return {
      status: 200,
      data: {
        walletKobo,
        paidKobo: Number(tx.metadata?.delivery_fee_kobo) || null,
        options: options.map(({ provider, ...option }) => ({
          ...option,
          affordable: option.feeKobo <= walletKobo,
          token: sealDeliveryQuote(config, {
            buyerId: tx.buyer_id, itemId: deliveryItemKey(tx), priceKobo: original.priceKobo, feeKobo: option.feeKobo,
            courierName: option.courierName, expiresAt, provider, recipient: original.recipient,
          }),
        })),
      },
    };
  } catch (failure) {
    const reason = failure instanceof ShipbubbleQuoteError ? failure.reason : 'unavailable';
    return { status: reason === 'unavailable' ? 503 : 409, error: reason === 'seller_address'
      ? 'Ship Bubble cannot verify the seller address.' : reason === 'invalid_address'
        ? 'Ship Bubble cannot verify the buyer address.' : 'Ship Bubble is unavailable. Try again shortly.' };
  }
}

/** Books a fresh quote from requote(). YRDLY's wallet pays; the buyer's paid fee is unchanged. */
export async function rebook(config: QuoteConfig, id: string, token: string, adminId: string): Promise<SupportResult> {
  const tx = await loadTx(id);
  if (!tx || !supportActions(tx).rebook) return { status: 409, error: 'This delivery cannot be rebooked now.' };
  const quote = readDeliveryQuote(config, token);
  if (!quote || quote.buyerId !== tx.buyer_id || quote.itemId !== deliveryItemKey(tx) || quote.expiresAt <= Date.now()) {
    return { status: 409, error: 'Those courier options expired. Fetch them again.' };
  }
  const previous = tx.delivery_details;
  const claimed = await swap(tx, { ...previous, delivery_status: 'booking', booking_started_at: new Date().toISOString() });
  if (!claimed) return changed;
  const booking = { ...tx, delivery_details: { ...previous, delivery_status: 'booking' } };
  try {
    const shipment = await bookShipment(config, quote);
    const ok = await swap(booking, {
      ...previous,
      quote: token,
      quote_id: deliveryQuoteId(quote),
      delivery_status: shipment.status && shipment.status !== 'cancelled' ? shipment.status : 'pending',
      shipment_id: shipment.orderId,
      tracking_url: shipment.trackingUrl,
      courier_name: shipment.courierName ?? quote.courierName,
      booked_at: new Date().toISOString(),
      charged_kobo: shipment.shippingFeeKobo,
      previous_shipment_id: previous.shipment_id ?? null,
      review_reason: null,
      support: supportNote(adminId, 'rebook'),
    });
    if (!ok) {
      await swap(booking, { ...previous, delivery_status: 'needs_review', review_reason: 'booking_not_saved', shipment_id_unsaved: shipment.orderId });
      return { status: 502, error: `Booked ${shipment.orderId} but could not save it. Attach it to this order.` };
    }
    return { status: 200, data: { shipmentId: shipment.orderId } };
  } catch (failure) {
    const definite = failure instanceof ShipbubbleBookingError && failure.definite;
    await swap(booking, {
      ...previous, delivery_status: 'needs_review', review_reason: definite ? 'booking_rejected' : 'booking_uncertain',
      review_note: failure instanceof Error ? failure.message.slice(0, 200) : null,
    });
    return { status: 502, error: definite ? 'Ship Bubble refused the booking.' : 'The booking outcome is unknown. Check Ship Bubble before retrying.' };
  }
}
