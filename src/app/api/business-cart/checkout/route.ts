import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { PaylukService } from '@/lib/payments/payluk-service';
import { applyEscrowPayment } from '@/lib/payments/escrow-payment';
import { paylukAmountsMatch } from '@/lib/payments/payment-state';
import { CHECKOUT_RESERVATION_TTL_MS, expireCheckoutReservation } from '@/lib/payments/checkout-reservation-expiry';
import { getPaylukCustomerId } from '@/lib/payments/payluk-onboarding';
import { flagPayment } from '@/lib/payments/payment-reconciliation';
import { MARKETPLACE_CONSTANTS } from '@/lib/shared/constants';
import { deliveryPaymentEnabled, deliveryQuoteId, readDeliveryQuote, shipbubbleQuoteConfig } from '@/lib/marketplace/shipbubble-quote';
import { cartQuoteKey } from '@/lib/marketplace/business-cart-delivery';

const DELIVERY_FEE_MODE = 'native_commission_delivery_v1';
const newQuote = () => NextResponse.json({ error: 'Get a new delivery quote before paying.' }, { status: 409 });

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  let transactionId: string | null = null;
  let submittedToProvider = false;
  let providerEscrowId: string | null = null;
  try {
    const { data: { user }, error: authError } = await getAuthenticatedUser(request);
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: authError?.status === 403 ? 403 : 401 });

    const { data: withinLimit, error: limitError } = await supabaseAdmin.rpc('consume_rate_limit', {
      p_user_id: user.id,
      p_endpoint: '/api/business-cart/checkout',
      p_max_requests: 5,
      p_window_seconds: 60,
    });
    if (limitError || !withinLimit) return NextResponse.json({ error: limitError ? 'Unable to authorize checkout' : 'Too many requests' }, { status: limitError ? 503 : 429 });

    const body = await request.json();
    const cartId = body?.cartId;
    if (typeof cartId !== 'string' || !/^[0-9a-f-]{36}$/i.test(cartId)) {
      return NextResponse.json({ error: 'Invalid cart' }, { status: 400 });
    }
    // Courier delivery: a sealed Ship Bubble quote for this exact cart, paid on top of the subtotal.
    const deliveryQuoteToken: unknown = body?.deliveryQuoteToken;
    if (deliveryQuoteToken !== undefined && typeof deliveryQuoteToken !== 'string') {
      return NextResponse.json({ error: 'Invalid delivery quote' }, { status: 400 });
    }

    const { isUserSuspendedOrBanned } = await import('@/lib/moderation/user-suspension');
    const { suspended } = await isUserSuspendedOrBanned(user.id);
    if (suspended) return NextResponse.json({ error: 'Your account cannot perform transactions.' }, { status: 403 });

    const { data: cart, error: cartError } = await (supabaseAdmin as any)
      .from('business_carts').select('id,business_id,cart_version')
      .eq('id', cartId).eq('buyer_id', user.id).maybeSingle();
    if (cartError || !cart) return NextResponse.json({ error: 'Cart not found' }, { status: 404 });

    let delivery: ReturnType<typeof readDeliveryQuote> = null;
    if (deliveryQuoteToken !== undefined) {
      const config = shipbubbleQuoteConfig();
      delivery = deliveryPaymentEnabled(config) ? readDeliveryQuote(config, deliveryQuoteToken) : null;
      if (!delivery || delivery.buyerId !== user.id || delivery.itemId !== cartQuoteKey(cartId, cart.cart_version) ||
        !Number.isSafeInteger(delivery.feeKobo) || delivery.feeKobo <= 0 || !Number.isSafeInteger(delivery.priceKobo)) {
        return newQuote();
      }
    }

    const { data: activeOrder, error: activeOrderError } = await supabaseAdmin
      .from('escrow_transactions')
      .select('id,item_id,status,metadata,payluk_escrow_id,payluk_tx_ref,created_at')
      .eq('buyer_id', user.id).eq('item_type', 'business_order')
      .contains('metadata', { business_id: cart.business_id })
      .in('status', ['pending', 'creating_escrow', 'reconciling'])
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (activeOrderError) throw activeOrderError;
    if (activeOrder && (activeOrder.metadata as any)?.cart_version !== cart.cart_version) {
      let previousOrderResolved = false;
      const ageMs = Date.now() - Date.parse(activeOrder.created_at);
      if (activeOrder.status === 'pending' && !activeOrder.payluk_escrow_id && !activeOrder.payluk_tx_ref && ageMs >= 10 * 60 * 1000) {
        const { error: cleanupError } = await supabaseAdmin.rpc('expire_stale_checkout_reservations', { p_ttl_minutes: 10 });
        if (cleanupError) throw cleanupError;
        const { data: refreshed } = await supabaseAdmin.from('escrow_transactions')
          .select('status').eq('id', activeOrder.id).maybeSingle();
        previousOrderResolved = refreshed?.status === 'cancelled';
      } else if (activeOrder.status === 'pending' && activeOrder.payluk_escrow_id && activeOrder.payluk_tx_ref && ageMs >= CHECKOUT_RESERVATION_TTL_MS) {
        const expired = await expireCheckoutReservation(activeOrder as any);
        if (expired) previousOrderResolved = true;
        else {
          const { data: refreshed } = await supabaseAdmin.from('escrow_transactions')
            .select('status').eq('id', activeOrder.id).maybeSingle();
          previousOrderResolved = ['paid', 'shipped', 'delivered', 'completed', 'cancelled'].includes(refreshed?.status || '');
        }
      }
      if (!previousOrderResolved) {
        return NextResponse.json({
          error: 'You already have an unpaid order from this business. Finish or resolve that order before checking out a new cart.',
          transactionId: activeOrder.id,
          orderId: activeOrder.item_id,
        }, { status: 409 });
      }
    }

    const { data: existing, error: existingError } = await supabaseAdmin
      .from('escrow_transactions')
      .select('id,item_id,buyer_id,seller_id,item_type,status,amount,commission,total_amount,metadata,delivery_details,payluk_tx_ref,payluk_escrow_id,created_at')
      .eq('buyer_id', user.id).eq('item_type', 'business_order')
      .contains('metadata', { cart_id: cartId, cart_version: cart.cart_version })
      .in('status', ['pending', 'creating_escrow', 'reconciling', 'paid', 'shipped', 'delivered', 'completed'])
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (existingError) throw existingError;

    if (existing) {
      if (['paid', 'shipped', 'delivered', 'completed'].includes(existing.status)) {
        return NextResponse.json({
          success: true, alreadyPaid: true, orderId: existing.item_id,
          transactionId: existing.id, totalAmount: Number(existing.total_amount),
        });
      }
      if (existing.status !== 'pending') {
        return NextResponse.json({ error: 'This order is still being initialized or reconciled. Check Transactions before retrying.' }, { status: 409 });
      }
      // A started checkout keeps the delivery terms it was created with.
      const existingQuote = (existing.metadata as any)?.payluk_fee_mode === DELIVERY_FEE_MODE ? (existing.delivery_details as any)?.quote_id : null;
      if ((existingQuote ?? null) !== (delivery ? deliveryQuoteId(delivery) : null)) {
        return NextResponse.json({
          error: 'You already started paying for this cart with a different delivery choice. Finish that payment in Transactions.',
          transactionId: existing.id, orderId: existing.item_id,
        }, { status: 409 });
      }

      if (!existing.payluk_escrow_id && !existing.payluk_tx_ref) {
        if (Date.now() - Date.parse(existing.created_at) >= 10 * 60 * 1000) {
          const { error: cleanupError } = await supabaseAdmin.rpc('expire_stale_checkout_reservations', { p_ttl_minutes: 10 });
          if (cleanupError) throw cleanupError;
          const { data: refreshed } = await supabaseAdmin.from('escrow_transactions')
            .select('status').eq('id', existing.id).maybeSingle();
          if (refreshed?.status === 'cancelled') {
            // The expiry RPC released stock and restored the cart; start a fresh reservation below.
          } else {
            return NextResponse.json({ error: 'Previous checkout needs reconciliation. Please contact support before retrying.' }, { status: 409 });
          }
        } else {
          return NextResponse.json({ error: 'Checkout is already being initialized. Please wait a moment and retry.' }, { status: 409 });
        }
      } else if (existing.payluk_escrow_id && existing.payluk_tx_ref) {
        if (Date.now() - Date.parse(existing.created_at) >= CHECKOUT_RESERVATION_TTL_MS) {
          const expired = await expireCheckoutReservation(existing as any);
          if (!expired) {
            const { data: refreshed } = await supabaseAdmin.from('escrow_transactions')
              .select('status').eq('id', existing.id).maybeSingle();
            if (refreshed?.status === 'paid') {
              return NextResponse.json({
                success: true, alreadyPaid: true, orderId: existing.item_id,
                transactionId: existing.id, totalAmount: Number(existing.total_amount),
              });
            }
            return NextResponse.json({ error: 'Previous Payluk checkout is being reconciled. Please check Transactions before retrying.' }, { status: 409 });
          }
        } else {
          const remote = await PaylukService.verifyEscrow(existing.payluk_tx_ref);
          if (!paylukAmountsMatch(existing as any, remote)) {
            await flagPayment('payluk', existing.payluk_escrow_id, existing.id, 'business_order_amount_mismatch');
            return NextResponse.json({ error: 'Payluk amount verification needs reconciliation. Do not pay again.' }, { status: 409 });
          }
          const remoteStatus = String(remote.status || '').toUpperCase();
          if (['ONGOING', 'COMPLETED', 'CLAIMED'].includes(remoteStatus)) {
            await applyEscrowPayment(existing.id, 'payluk', existing.payluk_escrow_id);
            return NextResponse.json({
              success: true, alreadyPaid: true, orderId: existing.item_id,
              transactionId: existing.id, totalAmount: Number(existing.total_amount),
            });
          }
          if (remoteStatus === 'PENDING' && remote.state === 'AWAITING_PAYMENT') {
            const buyerPaylukId = await getPaylukCustomerId(user.id);
            return NextResponse.json({
              success: true, resumed: true, orderId: existing.item_id,
              transactionId: existing.id, totalAmount: Number(existing.total_amount),
              subtotal: Number(existing.amount), buyerPaylukId,
              paylukPaymentToken: existing.payluk_tx_ref, paylukEscrowId: existing.payluk_escrow_id,
            });
          }
          return NextResponse.json({ error: 'Existing Payluk checkout is not in a payable state. Please check Transactions.' }, { status: 409 });
        }
      } else {
        return NextResponse.json({ error: 'Previous Payluk checkout is incomplete and requires reconciliation.' }, { status: 409 });
      }
    }

    if (delivery && delivery.expiresAt <= Date.now()) return newQuote();
    // The order row is shown to the seller, so it gets the quote id but not the sealed quote.
    const publicDelivery = delivery ? {
      option: 'shipbubble', quote_id: deliveryQuoteId(delivery), courier_name: delivery.courierName,
      fee_kobo: delivery.feeKobo, delivery_status: 'awaiting_seller',
    } : { option: 'face_to_face' };
    const { data: reservation, error: reservationError } = await (supabaseAdmin as any).rpc('create_business_order_reservation', {
      p_cart_id: cartId,
      p_buyer_id: user.id,
      p_delivery_details: publicDelivery,
      p_commission_rate: MARKETPLACE_CONSTANTS.COMMISSION_RATE,
    });
    if (reservationError?.code === '23505' && reservationError.message?.includes('escrow_transactions_shipbubble_quote_id')) {
      return newQuote();
    }
    if (reservationError || !reservation) {
      console.error('[BusinessCartCheckout] Reservation failed', reservationError);
      return NextResponse.json({ error: reservationError?.message || 'Could not reserve your cart. Check product availability.' }, { status: reservationError?.code === '23514' ? 409 : 400 });
    }

    transactionId = reservation.transaction_id;
    const subtotalKobo = Math.round(Number(reservation.subtotal) * 100);
    const totalAmount = (subtotalKobo + (delivery?.feeKobo ?? 0)) / 100;
    let deliveryTerms: { total_amount: number; delivery_details: any; metadata: any } | null = null;
    if (delivery) {
      if (subtotalKobo !== delivery.priceKobo) {
        // A price changed since the quote: the buyer must see the new total first.
        await supabaseAdmin.rpc('abandon_checkout_reservation', { p_transaction_id: transactionId });
        transactionId = null;
        return NextResponse.json({ error: 'Prices in your cart changed. Get a new delivery quote to see the new total.' }, { status: 409 });
      }
      const { data: reserved, error: reservedError } = await supabaseAdmin.from('escrow_transactions')
        .select('metadata').eq('id', transactionId).maybeSingle();
      if (reservedError || !reserved) throw new Error('Could not load the reserved order.');
      deliveryTerms = {
        total_amount: totalAmount,
        delivery_details: { ...publicDelivery, quote: deliveryQuoteToken },
        metadata: { ...(reserved.metadata as any), payluk_fee_mode: DELIVERY_FEE_MODE, delivery_fee_kobo: delivery.feeKobo },
      };
    }
    const { data: claimed, error: claimError } = await supabaseAdmin
      .from('escrow_transactions')
      .update({ ...deliveryTerms, status: 'creating_escrow', creating_escrow_started_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', transactionId).eq('status', 'pending').is('payluk_escrow_id', null)
      .select('id').maybeSingle();
    if (claimError || !claimed) return NextResponse.json({ error: 'Checkout is already being initialized. Please check your order before retrying.' }, { status: 409 });
    if (delivery) {
      const { error: orderError } = await (supabaseAdmin as any).from('business_orders')
        .update({ delivery_fee: delivery.feeKobo / 100, total_amount: totalAmount, updated_at: new Date().toISOString() })
        .eq('id', reservation.order_id);
      if (orderError) throw orderError;
    }

    let buyerPaylukId: string;
    let sellerPaylukId: string;
    try {
      buyerPaylukId = await getPaylukCustomerId(user.id);
      sellerPaylukId = await getPaylukCustomerId(reservation.seller_id);
      await PaylukService.updateCustomerPermissions(buyerPaylukId, { canBuy: true }, AbortSignal.timeout(20000));
      await PaylukService.updateCustomerPermissions(sellerPaylukId, { canSell: true }, AbortSignal.timeout(20000));
    } catch (e: any) {
      if (e?.code === 'PAYMENT_PHONE_VERIFICATION_REQUIRED') {
        await supabaseAdmin.rpc('abandon_checkout_reservation', { p_transaction_id: transactionId });
        return NextResponse.json({ error: 'PHONE_VERIFICATION_REQUIRED' }, { status: 409 });
      }
      await supabaseAdmin.rpc('abandon_checkout_reservation', { p_transaction_id: transactionId });
      throw e;
    }

    submittedToProvider = true;
    const escrow = await PaylukService.createEscrow(sellerPaylukId, {
      amount: Number(reservation.subtotal),
      purpose: `Business order ${reservation.order_id}`,
      whoPays: 'seller',
      maxDelivery: 7,
      deliveryTimeline: 'days',
    }, AbortSignal.timeout(20000));
    providerEscrowId = escrow.id;

    const { data: persisted, error: persistError } = await supabaseAdmin.from('escrow_transactions')
      .update({ payment_provider: 'payluk', payluk_tx_ref: escrow.paymentToken, payluk_escrow_id: escrow.id })
      .eq('id', transactionId).eq('status', 'creating_escrow').select('id').maybeSingle();
    if (persistError || !persisted) throw new Error('Could not persist Payluk checkout reference');

    const commission = Number(reservation.commission);
    const providerFee = Number(escrow.fee);
    if (!Number.isFinite(providerFee) || providerFee < commission || providerFee > Number(reservation.subtotal) || Number(escrow.additionalFee ?? 0) !== 0) {
      throw new Error('Payluk commission configuration needs reconciliation.');
    }
    if (delivery) {
      // The delivery fee goes to YRDLY as a Payluk additional fee on top of the order subtotal.
      await PaylukService.addAdditionalFee(escrow.paymentToken, delivery.feeKobo / 100, AbortSignal.timeout(20000));
      const payerTerms = await PaylukService.verifyEscrow(escrow.paymentToken, AbortSignal.timeout(20000));
      if (payerTerms.id !== escrow.id || String(payerTerms.status || '').toUpperCase() !== 'PENDING' ||
        !paylukAmountsMatch({ amount: Number(reservation.subtotal), metadata: { payluk_fee_mode: DELIVERY_FEE_MODE, delivery_fee_kobo: delivery.feeKobo } } as any, payerTerms)) {
        throw new Error('Could not verify the Payluk delivery fee. Checkout requires reconciliation.');
      }
    }
    const sellerAmount = Math.round((Number(reservation.subtotal) - providerFee) * 100) / 100;
    const { error: proceedsError } = await supabaseAdmin.from('escrow_transactions')
      .update({ seller_amount: sellerAmount, status: 'pending', updated_at: new Date().toISOString() })
      .eq('id', transactionId).eq('status', 'creating_escrow');
    if (proceedsError) throw proceedsError;

    return NextResponse.json({
      success: true,
      orderId: reservation.order_id,
      transactionId,
      totalAmount,
      subtotal: Number(reservation.subtotal),
      deliveryFee: delivery ? delivery.feeKobo / 100 : 0,
      itemCount: Number(reservation.item_count),
      buyerPaylukId,
      paylukPaymentToken: escrow.paymentToken,
      paylukEscrowId: escrow.id,
    });
  } catch (e: any) {
    console.error('[BusinessCartCheckout] Initialization failed', e);
    if (transactionId) {
      if (!submittedToProvider) {
        await supabaseAdmin.rpc('abandon_checkout_reservation', { p_transaction_id: transactionId });
      } else {
        await supabaseAdmin.from('escrow_transactions').update({ status: 'reconciling', updated_at: new Date().toISOString() })
          .eq('id', transactionId).in('status', ['creating_escrow', 'pending']);
        await flagPayment('payluk', providerEscrowId || transactionId, transactionId, 'business_order_creation_uncertain');
      }
    }
    return NextResponse.json({ error: e?.message || 'Could not initialize Payluk checkout' }, { status: 502 });
  }
}
