import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { NotificationService } from '@/lib/notifications/server-notification-service';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { PaylukService } from '@/lib/payments/payluk-service';
import { applyEscrowPayment } from '@/lib/payments/escrow-payment';
import { paylukAmountsMatch } from '@/lib/payments/payment-state';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { data: { user }, error: authError } = await getAuthenticatedUser(request);
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: authError?.status === 403 ? 403 : authError?.status === 503 ? 503 : 401 });
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!['shipped', 'delivered'].includes(body?.action)) return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  const { data: initial, error } = await supabaseAdmin.from('escrow_transactions')
    .select('buyer_id,seller_id,status,amount,commission,metadata,payment_provider,payluk_tx_ref,payluk_escrow_id,total_amount,item_type,item_id,delivery_details')
    .eq('id', id).maybeSingle();
  if (error) return NextResponse.json({ error: 'Could not load transaction' }, { status: 500 });
  if (!initial) return NextResponse.json({ error: 'Transaction not found' }, { status: 404 });
  const shipping = body.action === 'shipped';
  if (user.id !== (shipping ? initial.seller_id : initial.buyer_id)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }
  if (initial.status === body.action) return NextResponse.json({ success: true });
  // A courier order is marked shipped when the courier collects it, never by hand.
  if (shipping && initial.delivery_details?.option === 'shipbubble') {
    return NextResponse.json({ error: 'Request a courier pickup instead. The order updates when the courier collects it.' }, { status: 409 });
  }

  // Webhooks are the normal fast path. If delayed, reconcile a pending order
  // against Payluk directly; never trust the browser callback for shipment.
  if (shipping && initial.status === 'pending') {
    if (initial.payment_provider !== 'payluk' || !initial.payluk_tx_ref || !initial.payluk_escrow_id) {
      return NextResponse.json({ error: 'Payment has not been confirmed by Payluk yet. Please refresh shortly.' }, { status: 409 });
    }
    try {
      const escrow = await PaylukService.verifyEscrow(initial.payluk_tx_ref);
      const funded = escrow.environment === 'live' &&
        escrow.id === initial.payluk_escrow_id &&
        escrow.paymentToken === initial.payluk_tx_ref &&
        String(escrow.status).toUpperCase() === 'ONGOING' &&
        String(escrow.state).toUpperCase() === 'OPENED' &&
        paylukAmountsMatch(initial, escrow);
      if (!funded) {
        return NextResponse.json({ error: 'Payluk has not confirmed this payment as funded yet. No shipping status was changed.' }, { status: 409 });
      }
      const applied = await applyEscrowPayment(id, 'payluk', escrow.id);
      if (!applied) {
        return NextResponse.json({ error: 'Payment state changed during verification. Refresh and retry.' }, { status: 409 });
      }
    } catch (verificationError) {
      console.error('[TransactionStatus] Payluk payment reconciliation failed:', verificationError);
      return NextResponse.json({ error: 'We could not verify the payment with Payluk. No shipping status was changed; please try again shortly.' }, { status: 503 });
    }
  }

  // Reload after provider reconciliation. The status compare-and-set below
  // prevents stale or concurrent actions from overwriting a newer state.
  const { data: transaction, error: latestError } = await supabaseAdmin.from('escrow_transactions')
    .select('buyer_id,seller_id,status,item_type,item_id').eq('id', id).maybeSingle();
  if (latestError) return NextResponse.json({ error: 'Could not verify transaction state' }, { status: 500 });
  if (!transaction) return NextResponse.json({ error: 'Transaction not found' }, { status: 404 });
  if (transaction.status === body.action) return NextResponse.json({ success: true });
  const allowed = shipping ? ['paid'] : ['paid', 'shipped'];
  if (!allowed.includes(transaction.status)) return NextResponse.json({ error: 'Invalid transaction state' }, { status: 409 });
  const now = new Date().toISOString();
  const { data: updated, error: updateError } = await supabaseAdmin.from('escrow_transactions')
    .update({ status: body.action, [shipping ? 'shipped_at' : 'delivered_at']: now, updated_at: now })
    .eq('id', id).eq('status', transaction.status).select('id').maybeSingle();
  if (updateError) return NextResponse.json({ error: 'Could not update transaction' }, { status: 500 });
  if (!updated) return NextResponse.json({ error: 'Transaction changed; refresh and retry' }, { status: 409 });
  try {
    const { data: actor } = await supabaseAdmin.from('users').select('name').eq('id', user.id).single();
    let itemTitle = 'your item';
    if (transaction.item_type === 'business_order') {
      const [{ data: order }, { data: lines }] = await Promise.all([
        (supabaseAdmin as any).from('business_orders').select('business_id').eq('id', transaction.item_id).maybeSingle(),
        (supabaseAdmin as any).from('business_order_items').select('id').eq('order_id', transaction.item_id),
      ]);
      const { data: business } = order
        ? await supabaseAdmin.from('businesses').select('name').eq('id', order.business_id).maybeSingle()
        : { data: null };
      itemTitle = `${lines?.length || 0} products from ${business?.name || 'this business'}`;
    } else if (transaction.item_id) {
      const { data: item } = await supabaseAdmin
        .from(transaction.item_type === 'catalog_item' ? 'catalog_items' : 'posts')
        .select('title').eq('id', transaction.item_id).maybeSingle();
      itemTitle = item?.title || itemTitle;
    }
    if (shipping) await NotificationService.createItemShippedNotification(transaction.buyer_id, actor?.name || 'Seller', itemTitle, id);
    else await NotificationService.createDeliveryConfirmedNotification(transaction.seller_id, actor?.name || 'Buyer', itemTitle, id);
  } catch (error) { console.error('Transaction notification failed:', error); }
  return NextResponse.json({ success: true });
}
