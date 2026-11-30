import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { PaylukService } from '@/lib/payments/payluk-service';
import { applyEscrowPayment } from '@/lib/payments/escrow-payment';
import { NotificationService } from '@/lib/notifications/server-notification-service';

/**
 * Recovery for pending marketplace orders whose Payluk funded-escrow webhook
 * was missed. It only applies a payment after server-side Payluk verification
 * confirms a live escrow is funded and the provider identifiers/amount match.
 * This is intentionally limited to marketplace post/catalog_item orders.
 */
export async function GET(request: NextRequest) {
  return handler(request);
}
export async function POST(request: NextRequest) {
  return handler(request);
}

async function handler(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { data: transactions, error } = await supabaseAdmin
    .from('escrow_transactions')
    .select('id,buyer_id,seller_id,item_id,item_type,amount,total_amount,status,payment_provider,payluk_tx_ref,payluk_escrow_id,metadata')
    .eq('status', 'pending')
    .eq('payment_provider', 'payluk')
    .in('item_type', ['post', 'catalog_item'])
    .not('payluk_tx_ref', 'is', null)
    .not('payluk_escrow_id', 'is', null)
    .gte('created_at', new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString())
    .order('created_at', { ascending: true })
    .limit(50);
  if (error) {
    console.error('[PaylukPaymentRecovery] Failed to query pending payments', error);
    return NextResponse.json({ error: 'Unable to load pending payments' }, { status: 500 });
  }

  let checked = 0;
  let recovered = 0;
  let stillPending = 0;
  const failed: string[] = [];

  for (const tx of transactions || []) {
    checked++;
    if (!tx.buyer_id || !tx.seller_id || !tx.item_id || !tx.payluk_tx_ref || !tx.payluk_escrow_id) {
      stillPending++;
      continue;
    }
    try {
      const escrow = await PaylukService.verifyEscrow(tx.payluk_tx_ref);
      // Verify identity, live environment and value before any local mutation.
      const expectedAmount = Number(tx.total_amount ?? tx.amount);
      if (escrow.environment !== 'live' ||
          escrow.id !== tx.payluk_escrow_id ||
          escrow.paymentToken !== tx.payluk_tx_ref ||
          !Number.isFinite(expectedAmount) ||
          Math.abs(Number(escrow.amount) - expectedAmount) > 0.01) {
        console.warn('[PaylukPaymentRecovery] Provider verification mismatch; no update applied', { transactionId: tx.id });
        stillPending++;
        continue;
      }

      if (!['ONGOING', 'COMPLETED', 'CLAIMED'].includes(String(escrow.status).toUpperCase())) {
        stillPending++;
        continue;
      }

      const applied = await applyEscrowPayment(tx.id, 'payluk', escrow.id);
      if (!applied) {
        stillPending++;
        continue;
      }
      recovered++;

      // Notify parties after the payment state is committed. Notification
      // failures must not cause a provider-confirmed payment to be rolled back.
      try {
        const [{ data: buyer }, { data: item }] = await Promise.all([
          supabaseAdmin.from('users').select('name').eq('id', tx.buyer_id).maybeSingle(),
          supabaseAdmin.from(tx.item_type === 'catalog_item' ? 'catalog_items' : 'posts')
            .select('title').eq('id', tx.item_id).maybeSingle(),
        ]);
        const buyerName = (buyer?.name || 'A buyer').trim().slice(0, 80);
        const title = (item?.title || 'your item').trim().slice(0, 100);
        const outcomes = await Promise.allSettled([
          NotificationService.createNotification({
            userId: tx.seller_id,
            senderId: tx.buyer_id,
            type: 'marketplace_item_sold',
            title: 'New order',
            message: `${buyerName} bought ${title}. Arrange handover with the buyer.`,
            relatedId: tx.item_id,
            relatedType: 'marketplace_item',
            data: { buyerName, itemTitle: title, itemId: tx.item_id, transactionId: tx.id },
          }),
          NotificationService.createNotification({
            userId: tx.buyer_id,
            type: 'payment_successful',
            title: 'Payment confirmed',
            message: `Your payment for ${title} was confirmed. Arrange handover with the seller.`,
            relatedId: tx.id,
            relatedType: 'escrow_transaction',
            data: { itemTitle: title, itemId: tx.item_id, transactionId: tx.id },
          }),
        ]);
        outcomes.forEach((outcome) => {
          if (outcome.status === 'rejected') console.error('[PaylukPaymentRecovery] Notification failed', { transactionId: tx.id });
        });
      } catch (notifyError) {
        console.error('[PaylukPaymentRecovery] Post-payment notification error', {
          transactionId: tx.id,
          error: notifyError instanceof Error ? notifyError.message : 'unknown',
        });
      }
    } catch (verifyError) {
      stillPending++;
      failed.push(tx.id);
      console.error('[PaylukPaymentRecovery] Verification failed', {
        transactionId: tx.id,
        error: verifyError instanceof Error ? verifyError.message : 'unknown',
      });
    }
  }

  return NextResponse.json({ checked, recovered, stillPending, ...(failed.length ? { failed } : {}) });
}
