import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { PaylukService } from '@/lib/payments/payluk-service';
import { getPaylukCustomerId } from '@/lib/payments/payluk-onboarding';
import { flagPayment } from '@/lib/payments/payment-reconciliation';
import { MARKETPLACE_CONSTANTS } from '@/lib/shared/constants';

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

    const { isUserSuspendedOrBanned } = await import('@/lib/moderation/user-suspension');
    const { suspended } = await isUserSuspendedOrBanned(user.id);
    if (suspended) return NextResponse.json({ error: 'Your account cannot perform transactions.' }, { status: 403 });

    const { data: reservation, error: reservationError } = await (supabaseAdmin as any).rpc('create_business_order_reservation', {
      p_cart_id: cartId,
      p_buyer_id: user.id,
      p_delivery_details: body?.deliveryDetails && typeof body.deliveryDetails === 'object' ? body.deliveryDetails : { option: 'face_to_face' },
      p_commission_rate: MARKETPLACE_CONSTANTS.COMMISSION_RATE,
    });
    if (reservationError || !reservation) {
      console.error('[BusinessCartCheckout] Reservation failed', reservationError);
      return NextResponse.json({ error: reservationError?.message || 'Could not reserve your cart. Check product availability.' }, { status: reservationError?.code === '23514' ? 409 : 400 });
    }

    transactionId = reservation.transaction_id;
    const { data: claimed, error: claimError } = await supabaseAdmin
      .from('escrow_transactions')
      .update({ status: 'creating_escrow', creating_escrow_started_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', transactionId).eq('status', 'pending').is('payluk_escrow_id', null)
      .select('id').maybeSingle();
    if (claimError || !claimed) return NextResponse.json({ error: 'Checkout is already being initialized. Please check your order before retrying.' }, { status: 409 });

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
    const sellerAmount = Math.round((Number(reservation.subtotal) - providerFee) * 100) / 100;
    const { error: proceedsError } = await supabaseAdmin.from('escrow_transactions')
      .update({ seller_amount: sellerAmount, status: 'pending', updated_at: new Date().toISOString() })
      .eq('id', transactionId).eq('status', 'creating_escrow');
    if (proceedsError) throw proceedsError;

    return NextResponse.json({
      success: true,
      orderId: reservation.order_id,
      transactionId,
      totalAmount: Number(reservation.total_amount),
      subtotal: Number(reservation.subtotal),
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
