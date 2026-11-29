import { beginCampaignReceipt, finishCampaignReceipt } from '@/lib/campaigns/order-evidence';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { EscrowStatus } from '@/types/escrow';
import { PaylukService } from '@/lib/payments/payluk-service';
import { getPaylukCustomerId } from '@/lib/payments/payluk-onboarding';
import { randomUUID } from 'node:crypto';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const resolvedParams = await params;
    const transactionId = resolvedParams.id;

    if (!transactionId) {
      return NextResponse.json(
        { error: 'Transaction ID is required' },
        { status: 400 }
      );
    }

    const authHeader = request.headers.get('Authorization');
    if (!authHeader) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const token = authHeader.replace('Bearer ', '');
    const { data: { user }, error: authError } = await getAuthenticatedUser(request);
    
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: authError?.status === 403 ? 403 : authError?.status === 503 ? 503 : 401 });
    }

    // 1. Get the transaction using admin client to bypass RLS for this specific secure flow
    const { data: transaction, error: fetchError } = await supabaseAdmin
      .from('escrow_transactions')
      .select('delivery_details, metadata, item_type, status, amount, seller_amount, seller_id, buyer_id, payment_provider, payluk_escrow_id, payluk_tx_ref')
      .eq('id', transactionId)
      .single();

    if (fetchError || !transaction) {
      return NextResponse.json({ error: 'Transaction not found' }, { status: 404 });
    }

  if (transaction.metadata?.booking_payment_flow === 'staged_50_50') {
    return NextResponse.json({ error: 'Use the booking milestone approval to release service funds.' }, { status: 409 });
  }

  if (transaction.item_type === 'ticket') {
    return NextResponse.json({ error: 'Ticket funds are released through event earnings after the event hold.' }, { status: 409 });
  }

    // Only the buyer can complete the transaction
    if (transaction.buyer_id !== user.id) {
      return NextResponse.json({ error: 'Only the buyer can complete this transaction' }, { status: 403 });
    }

    if (transaction.delivery_details?.option === 'travo' && !['delivered', 'completed'].includes(transaction.status)) {
      return NextResponse.json({ error: 'Confirm that you received the item first.' }, { status: 409 });
    }
    if (transaction.delivery_details?.option === 'shipbubble' && transaction.delivery_details.delivery_status !== 'completed') {
      return NextResponse.json({ error: 'Wait for the courier to complete delivery.' }, { status: 409 });
    }

    if (transaction.status === EscrowStatus.COMPLETED && transaction.payment_provider === 'payluk') {
      const escrow = transaction.payluk_tx_ref ? await PaylukService.verifyEscrow(transaction.payluk_tx_ref) : null;
      if (escrow && transaction.payluk_escrow_id) await finishCampaignReceipt(transactionId, user.id, transaction.payluk_escrow_id, escrow, Number(transaction.amount));
      return NextResponse.json({ success: true, alreadyCompleted: true });
    }

    // Allow completion from PAID, SHIPPED, or DELIVERED — seller may have skipped the ship step
    const confirmableStatuses = [EscrowStatus.PAID, EscrowStatus.SHIPPED, EscrowStatus.DELIVERED];
    if (!confirmableStatuses.includes(transaction.status as EscrowStatus)) {
      return NextResponse.json({ error: `Transaction cannot be completed in state: ${transaction.status}` }, { status: 400 });
    }

    if (transaction.payment_provider === 'payluk' && !transaction.payluk_escrow_id) {
      return NextResponse.json({ error: 'Payluk escrow ID missing on this transaction' }, { status: 500 });
    }

    // Payluk rejects overlapping write operations for the same customer with HTTP 423.
    // Use a short-lived database lock so simultaneous receipt confirmations for different
    // purchases by the same buyer are serialized across serverless instances.
    let paylukLockToken: string | null = null;
    let paylukCustomerId: string | null = null;
    let releasePaylukLockAfterDbUpdate = false;
    const releasePaylukLock = async () => {
      if (!paylukLockToken || !paylukCustomerId) return;
      const { error } = await supabaseAdmin.rpc('release_payluk_customer_operation_lock', {
        p_customer_id: paylukCustomerId,
        p_lock_token: paylukLockToken,
      });
      if (error) console.error('[complete] Failed to release Payluk operation lock:', error.message);
      paylukLockToken = null;
    };
    if (transaction.payment_provider === 'payluk') {
      paylukCustomerId = await getPaylukCustomerId(user.id);
      const lockToken = randomUUID();
      let acquired = false;
      for (let attempt = 0; attempt < 20; attempt++) {
        const { data: lockResult, error: lockError } = await supabaseAdmin.rpc('acquire_payluk_customer_operation_lock', {
          p_customer_id: paylukCustomerId,
          p_lock_token: lockToken,
          p_ttl_seconds: 45,
        });
        if (lockError) {
          console.error('[complete] Could not acquire Payluk customer operation lock:', lockError.message);
          return NextResponse.json({ error: 'Payment provider is temporarily busy. Please wait a few seconds and try again.' }, { status: 503, headers: { 'Retry-After': '5' } });
        }
        if (lockResult === true) {
          acquired = true;
          paylukLockToken = lockToken;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      if (!acquired) {
        return NextResponse.json({ error: 'Another payment for this account is being processed. Please wait a few seconds, then try again.' }, { status: 409, headers: { 'Retry-After': '5' } });
      }
      // Re-read after acquiring the lock: a competing request may have completed
      // this exact transaction while this request was waiting.
      const { data: latestTransaction, error: latestError } = await supabaseAdmin
        .from('escrow_transactions').select('status').eq('id', transactionId).maybeSingle();
      if (latestError || !latestTransaction) {
        await supabaseAdmin.rpc('release_payluk_customer_operation_lock', { p_customer_id: paylukCustomerId, p_lock_token: lockToken });
        paylukLockToken = null;
        return NextResponse.json({ error: 'Could not verify the latest transaction status. Please refresh and try again.' }, { status: 503 });
      }
      if (latestTransaction.status === EscrowStatus.COMPLETED) {
        await supabaseAdmin.rpc('release_payluk_customer_operation_lock', { p_customer_id: paylukCustomerId, p_lock_token: lockToken });
        paylukLockToken = null;
        return NextResponse.json({ success: true, alreadyCompleted: true });
      }
      if (![EscrowStatus.PAID, EscrowStatus.SHIPPED, EscrowStatus.DELIVERED].includes(latestTransaction.status as EscrowStatus)) {
        await supabaseAdmin.rpc('release_payluk_customer_operation_lock', { p_customer_id: paylukCustomerId, p_lock_token: lockToken });
        paylukLockToken = null;
        return NextResponse.json({ error: 'Transaction state changed. Refresh before trying again.' }, { status: 409 });
      }
    }

    // For Payluk transactions: call confirm-payment FIRST so Payluk releases funds to the seller's
    // wallet. Without this the escrow stays locked and the subsequent bank withdrawal has nothing
    // to draw from.
    if (transaction.payment_provider === 'payluk') {
      try {
        const buyerPaylukId = paylukCustomerId || await getPaylukCustomerId(user.id);
        await beginCampaignReceipt(transactionId, user.id);
        const released = await PaylukService.confirmDelivery(buyerPaylukId, transaction.payluk_escrow_id);
        await finishCampaignReceipt(transactionId, user.id, transaction.payluk_escrow_id, released, Number(transaction.amount));
        releasePaylukLockAfterDbUpdate = true;
      } catch (paylukErr: any) {
        const msg: string = paylukErr?.message ?? '';
        const escrow = transaction.payluk_tx_ref ? await PaylukService.verifyEscrow(transaction.payluk_tx_ref).catch(() => null) : null;
        const providerStatuses = [escrow?.status, escrow?.state].map(value => String(value || '').toLowerCase());
        if (!providerStatuses.some(value => ['completed', 'claimed'].includes(value))) {
          console.error('[complete] PaylukService.confirmDelivery failed:', msg);
          if (paylukErr?.httpStatus === 423 || /HTTP 423|operation is already in progress/i.test(msg)) {
            return NextResponse.json(
              { error: 'Payluk is processing another payment for this account. Your receipt has not been released yet. Please wait a few seconds and try again.' },
              { status: 503, headers: { 'Retry-After': '5' } }
            );
          }
          return NextResponse.json({ error: 'We could not confirm the release with Payluk. Your funds remain protected; please try again shortly.' }, { status: 502 });
        }
        if (escrow) await finishCampaignReceipt(transactionId, user.id, transaction.payluk_escrow_id, escrow, Number(transaction.amount));
        releasePaylukLockAfterDbUpdate = true;
        console.warn('[complete] Payluk escrow already closed — proceeding to DB update.');
      } finally {
        if (paylukLockToken && !releasePaylukLockAfterDbUpdate) await releasePaylukLock();
      }
      // Keep the buyer lock until the local COMPLETED state is persisted.
      // seller_amount records this escrow's proceeds, including its provider fee.
      // A wallet balance also includes other sales and withdrawals; it cannot
      // replace the transaction amount. Payouts separately cap available funds.
    }

    // 2. Update transaction status
    const { data: updated, error: updateError } = await supabaseAdmin
      .from('escrow_transactions')
      .update({
        status: EscrowStatus.COMPLETED,
        ...(transaction.status === EscrowStatus.DELIVERED ? {} : { delivered_at: new Date().toISOString() }),
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', transactionId)
      .in('status', confirmableStatuses)
      .select('id');

    if (updateError) {
      console.error('Error completing transaction:', updateError);
      await releasePaylukLock();
      return NextResponse.json({ error: 'Failed to complete transaction' }, { status: 500 });
    }
    if (!updated?.length) {
      const { data: current } = await supabaseAdmin.from('escrow_transactions').select('status').eq('id', transactionId).single();
      if (current?.status === EscrowStatus.COMPLETED) {
        await releasePaylukLock();
        return NextResponse.json({ success: true, alreadyCompleted: true });
      }
      await releasePaylukLock();
      return NextResponse.json({ error: 'Transaction state changed; refresh and try again' }, { status: 409 });
    }

    await releasePaylukLock();
    // Escrow release credits the seller balance; bank withdrawal is seller-initiated.
    return NextResponse.json({ success: true, withdrawalRequired: true });
  } catch (error: any) {
    console.error('Complete transaction error:', error);
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
