import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { PaylukService } from '@/lib/payments/payluk-service';
import { paylukAmountsMatch } from '@/lib/payments/payment-state';
import {
  DELIVERY_QUOTE_TTL_MS, getShipbubbleWalletKobo, readDeliveryQuote, shipbubbleQuoteConfig,
} from './shipbubble-quote';
import { bookShipment, ShipbubbleBookingError } from './shipbubble-shipments';
import { deliveryItemKey } from './business-cart-delivery';

/** Ship Bubble's request token lasts 7 days from the quote; book well inside that. */
export const BOOKING_WINDOW_MS = 6.5 * 24 * 60 * 60_000;

export type DispatchResult = { status: number; error?: string };

/**
 * The seller asks for the courier the buyer paid for. Books exactly once: the order is
 * claimed as `booking` first, and any outcome we cannot confirm is held for support
 * instead of retried, because a timed-out request may still have created a shipment.
 */
export async function requestCourierPickup(id: string, sellerId: string): Promise<DispatchResult> {
  const config = shipbubbleQuoteConfig();
  if (!config) return { status: 404, error: 'Courier delivery is unavailable.' };

  const table = supabaseAdmin.from('escrow_transactions');
  const { data: tx, error } = await table
    .select('id,buyer_id,seller_id,item_id,item_type,status,amount,commission,metadata,delivery_details,payluk_escrow_id,payluk_tx_ref')
    .eq('id', id).eq('seller_id', sellerId).maybeSingle();
  if (error) return { status: 503, error: 'Could not load the order.' };
  if (!tx || tx.delivery_details?.option !== 'shipbubble') return { status: 404, error: 'Delivery order not found.' };
  const details = tx.delivery_details;
  if (details.shipment_id) return { status: 200 };
  if (tx.status !== 'paid' || details.delivery_status !== 'awaiting_seller' || !tx.payluk_tx_ref || !tx.payluk_escrow_id) {
    return { status: 409, error: details.delivery_status === 'booking' || details.delivery_status === 'needs_review'
      ? 'This booking is with YRDLY support. We will update you.'
      : 'This order is not ready for courier pickup.' };
  }

  const holdForSupport = async (reason: string) => {
    await table.update({ delivery_details: { ...details, delivery_status: 'needs_review', review_reason: reason } })
      .eq('id', id).eq('delivery_details->>delivery_status', 'awaiting_seller');
  };

  const quote = typeof details.quote === 'string' ? readDeliveryQuote(config, details.quote) : null;
  if (!quote || quote.buyerId !== tx.buyer_id || quote.itemId !== deliveryItemKey(tx) ||
    quote.feeKobo !== tx.metadata?.delivery_fee_kobo) {
    await holdForSupport('quote_invalid');
    return { status: 409, error: 'This delivery needs a check by YRDLY support. We will contact you.' };
  }
  const quotedAt = quote.expiresAt - DELIVERY_QUOTE_TTL_MS;
  if (Date.now() - quotedAt > BOOKING_WINDOW_MS) {
    await holdForSupport('quote_expired');
    return { status: 409, error: 'The courier quote has expired. YRDLY support will arrange your pickup.' };
  }

  try {
    const payment = await PaylukService.verifyEscrow(tx.payluk_tx_ref);
    if (payment.id !== tx.payluk_escrow_id || String(payment.status).toUpperCase() !== 'ONGOING' || !paylukAmountsMatch(tx, payment)) {
      return { status: 409, error: 'Payment for this order is not confirmed. Contact YRDLY support.' };
    }
  } catch {
    return { status: 503, error: 'Could not confirm payment right now. Try again shortly.' };
  }

  try {
    const walletKobo = await getShipbubbleWalletKobo(config);
    if (walletKobo < quote.feeKobo) {
      console.error('[ShipbubbleDispatch] Wallet too low to book', { id, walletKobo, feeKobo: quote.feeKobo });
      return { status: 503, error: 'Courier booking is briefly paused. Try again in a little while.' };
    }
  } catch {
    return { status: 503, error: 'Could not reach the courier service. Try again shortly.' };
  }

  const now = new Date().toISOString();
  const claim = await table.update({ delivery_details: { ...details, delivery_status: 'booking', booking_started_at: now } })
    .eq('id', id).eq('status', 'paid').eq('delivery_details->>delivery_status', 'awaiting_seller').select('id').maybeSingle();
  if (claim.error) return { status: 503, error: 'Could not start the booking. Try again shortly.' };
  if (!claim.data) return { status: 409, error: 'A booking is already underway for this order.' };

  try {
    const shipment = await bookShipment(config, quote);
    const saved = await table.update({
      delivery_details: {
        ...details,
        delivery_status: shipment.status && shipment.status !== 'cancelled' ? shipment.status : 'pending',
        shipment_id: shipment.orderId,
        tracking_url: shipment.trackingUrl,
        courier_name: shipment.courierName ?? details.courier_name,
        tracking_code: shipment.trackingCode,
        booked_at: new Date().toISOString(),
        charged_kobo: shipment.shippingFeeKobo,
        // Flag for support if the wallet was charged more than the buyer paid.
        ...(shipment.shippingFeeKobo !== null && shipment.shippingFeeKobo > quote.feeKobo ? { review_reason: 'charged_more_than_quote' } : {}),
      },
      updated_at: new Date().toISOString(),
    }).eq('id', id).eq('delivery_details->>delivery_status', 'booking').select('id').maybeSingle();
    if (saved.error || !saved.data) {
      console.error('[ShipbubbleDispatch] Booked shipment could not be saved', { id, shipmentId: shipment.orderId });
      await table.update({ delivery_details: { ...details, delivery_status: 'needs_review', review_reason: 'booking_not_saved', shipment_id_unsaved: shipment.orderId } })
        .eq('id', id).eq('delivery_details->>delivery_status', 'booking');
      return { status: 502, error: 'The courier was booked but we could not save it. YRDLY support will confirm.' };
    }
    return { status: 200 };
  } catch (failure) {
    const definite = failure instanceof ShipbubbleBookingError && failure.definite;
    await table.update({ delivery_details: {
      ...details, delivery_status: 'needs_review', review_reason: definite ? 'booking_rejected' : 'booking_uncertain',
      review_note: failure instanceof Error ? failure.message.slice(0, 200) : null,
    } }).eq('id', id).eq('delivery_details->>delivery_status', 'booking');
    return { status: 502, error: 'The courier could not be booked. YRDLY support will arrange your pickup.' };
  }
}
