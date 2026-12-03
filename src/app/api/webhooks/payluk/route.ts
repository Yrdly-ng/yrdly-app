import { approveBookingMilestone } from '@/lib/bookings/milestone-release';
import { finishCampaignReceipt, recordCampaignRefund } from '@/lib/campaigns/order-evidence';
import { invokeServerFunction } from '@/lib/notifications/server-functions';
import { applyEscrowPayment } from '@/lib/payments/escrow-payment';
import { ESCROW_ALLOWED_FROM, paymentReferenceFilter, paylukEscrowPrincipal } from '@/lib/payments/payment-state';
import { flagPayment } from '@/lib/payments/payment-reconciliation';
import { NextRequest, NextResponse } from 'next/server';
import { verifyPaylukWebhookSignature } from '@/lib/payments/payluk-webhook';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { EscrowStatus } from '@/types/escrow';
import { NotificationService } from '@/lib/notifications/server-notification-service';
import { TicketService } from '@/lib/events/ticket-service';
import { assertPaylukEventEnvironment } from '@/lib/events/payluk-event-finance-config';
import { PaylukService } from '@/lib/payments/payluk-service';
import { handlePaylukWebhookEvent as handleBookingPaymentEvent } from '@/lib/bookings/booking-payments';
import { applyDisputeSettlement } from '@/lib/disputes/dispute-settlement';

// ── Signature verification ───────────────────────────────────────────────────
//
// Per https://docs.payluk.ng/concepts/webhooks.md (fetched 2026-08-20):
//   Header:    x-payluk-signature
//   Algorithm: HMAC-SHA512
//   Signed:    exact raw bytes of the request body
//   Key:       PAYLUK_SECRET_KEY (sk_test_… or sk_live_… depending on environment)
//
// Must use timingSafeEqual to prevent timing attacks.
// Must operate on the raw body — re-serializing parsed JSON may reorder keys
// and invalidate the signature.

const PAYLUK_SECRET_KEY = process.env.PAYLUK_SECRET_KEY;

// ── Payload types ────────────────────────────────────────────────────────────

interface PaylukEscrowData {
  id: string;               // Payluk escrow ID — matches payluk_tx_ref in our DB
  amount: number;
  purpose: string;
  status: string;
  state: string;
  paymentToken: string;
  sellerId: string;
  buyerId: string;
  paidAt: string | null;
  completedAt: string | null;
  dispute: unknown[] | null;
  environment: string;
  merchantId: string;
  // split only present on escrow.split
  split?: { sellerAmount: number; buyerAmount: number; pool: number; resolvedAt: string };
}

interface PaylukWebhookPayload {
  event: string;
  data: PaylukEscrowData;
  timestamp: string;
}

// ── Route ────────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  // 1. Read raw body bytes — must not re-serialize for signature check.
  const rawBody = Buffer.from(await request.arrayBuffer());
  const receivedSig = request.headers.get('x-payluk-signature');

  if (!PAYLUK_SECRET_KEY) return NextResponse.json({ error: 'Webhook is not configured' }, { status: 503 });
  if (!verifyPaylukWebhookSignature(rawBody, receivedSig, PAYLUK_SECRET_KEY)) {
    console.warn('[PaylukWebhook] Signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let payload: PaylukWebhookPayload;
  try {
    payload = JSON.parse(rawBody.toString('utf-8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { event, data } = payload;
  console.log(`[PaylukWebhook] Received event: ${event} for escrow ${data?.id}`);

  // Acknowledge only after durable financial effects or reconciliation flags commit.

  try {
    if (['escrow.completed', 'escrow.refunded', 'escrow.cancelled', 'escrow.split'].includes(event)) {
      const { data: transaction, error } = await findTransactionByPaylukData(data);
      if (error) throw error;
      if (transaction?.metadata?.booking_payment_flow === 'staged_50_50') {
        const dispute = await supabaseAdmin.from('disputes').select('id').eq('transaction_id',transaction.id).maybeSingle();
        if(dispute.error) throw dispute.error;
        if(dispute.data){
          const op=await supabaseAdmin.from('dispute_resolution_operations').select('provider_plan,status').eq('dispute_id',dispute.data.id).maybeSingle();
          if(op.error) throw op.error;
          if(op.data?.provider_plan?.milestone === true){
            const remote=await PaylukService.verifyEscrow(transaction.payluk_tx_ref);
            await applyDisputeSettlement(transaction.id,remote);
            return NextResponse.json({status:'ok'});
          }
        }
        if (event !== 'escrow.completed') {
          await flagPayment('payluk', data.id, transaction.id, 'staged_milestone_refund_requires_reconciliation');
          return NextResponse.json({ status: 'ok' });
        }
        const releases = await supabaseAdmin.from('booking_milestone_releases').select('position,status')
          .eq('transaction_id', transaction.id).in('status', ['approving','released']).order('position');
        if (releases.error) throw releases.error;
        for (const milestone of releases.data || []) {
          await approveBookingMilestone(transaction.item_id, transaction.buyer_id, milestone.position as 1 | 2);
        }
        // A final lifecycle callback is never consent for either release.
        await flagPayment('payluk', data.id, transaction.id, 'staged_completion_reconciled_by_milestone');
        return NextResponse.json({ status: 'ok' });
      }
      if (transaction) {
        const { data: dispute, error: disputeError } = await supabaseAdmin.from('disputes')
          .select('id').eq('transaction_id', transaction.id).maybeSingle();
        if (disputeError) throw disputeError;
        const { data: operation, error: operationError } = dispute
          ? await supabaseAdmin.from('dispute_resolution_operations').select('id,provider_plan,status').eq('dispute_id', dispute.id).maybeSingle()
          : { data: null, error: null };
        if (operationError) throw operationError;
        if (operation?.provider_plan) {
          if (operation.status !== 'succeeded') {
            const verified = await PaylukService.verifyEscrow(data.paymentToken || transaction.payluk_tx_ref);
            await applyDisputeSettlement(transaction.id, verified);
          }
          return NextResponse.json({ status: 'ok' });
        }
        if (operation || event === 'escrow.split') {
          await flagPayment('payluk', data.id, transaction.id, 'dispute_allocation_requires_reconciliation');
          return NextResponse.json({ status: 'ok' });
        }
      }
      if (event === 'escrow.split') {
        await flagPayment('payluk', data.id, null, 'unknown_split_transaction');
        return NextResponse.json({ status: 'ok' });
      }
    }
    switch (event) {

      // ── escrow.completed ─────────────────────────────────────────────────
      // Fires when buyer confirms delivery or final milestone is released.
      // Our confirmDelivery API call already handles this path synchronously,
      // but the webhook may also arrive — idempotent update is safe.
      case 'escrow.completed': {
        await handleEscrowCompleted(data);
        break;
      }

      // ── escrow.claimed ───────────────────────────────────────────────────
      // Fires when the seller claims funds directly through Payluk after the
      // delivery window has elapsed. This is the genuinely new case: our
      // backend was not the initiator, so only this webhook triggers the DB update.
      case 'escrow.claimed': {
        await handleEscrowClaimed(data);
        break;
      }

      // ── escrow.disputed ──────────────────────────────────────────────────
      // Fires when either party opens a dispute via Payluk's UI.
      // Update local state and notify buyer + seller + (implicitly) admin via
      // NotificationService.createDisputeOpenedNotification.
      case 'escrow.disputed': {
        await handleEscrowDisputed(data);
        break;
      }

      // ── escrow.ongoing / payment.escrow.success ──────────────────────────
      // Fires when buyer funds the escrow. Update local status to PAID,
      // mark item as sold (posts / catalog_items / tickets) and notify seller.
      case 'escrow.ongoing':
      case 'payment.escrow.success':
      case 'escrow.paid':
      case 'escrow.opened': {
        if (!['ONGOING','COMPLETED','CLAIMED'].includes((data.status || '').toUpperCase())) break;
        await handleEscrowOngoing(data);
        break;
      }

      case 'payment.success': {
        const payment = data as any;
        if (payment.transactionType !== 'escrow' || payment.status !== 'success') break;
        const token = payment.escrowDetails?.paymentToken;
        if (!token) { await flagPayment('payluk', payment.reference || payment.id, null, 'missing_escrow_reference'); break; }
        const verified = await PaylukService.verifyEscrow(token);
        if (['ONGOING','COMPLETED','CLAIMED'].includes((verified.status || '').toUpperCase())) await handleEscrowOngoing(verified);
        break;
      }

      // ── escrow.refunded / escrow.cancelled ──────────────────────────────
      // Fires when Payluk refunds/cancels the escrow (e.g. bank reversal,
      // seller rejection, or dispute outcome). Mark transaction as REFUNDED,
      // revert item availability, cancel tickets, and notify buyer & seller.
      case 'escrow.refunded':
      case 'escrow.cancelled': {
        await handleEscrowRefunded(data);
        break;
      }

      // ── All other events: log and ack ────────────────────────────────────
      // escrow.created, escrow.pending, escrow.investigating
      // Logging them preserves observability without blocking.
      default: {
        console.log(`[PaylukWebhook] Unhandled event type: ${event} for escrow ${data?.id} — acknowledged without action`);
        break;
      }
    }
    await handleBookingPaymentEvent(payload);
  } catch (err) {
    console.error(`[PaylukWebhook] Error processing event ${event}:`, err);
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
  }

  return NextResponse.json({ status: 'ok' }, { status: 200 });
}

// ── Handlers ─────────────────────────────────────────────────────────────────

async function findTransactionByPaylukData(data: Pick<PaylukEscrowData, 'id' | 'paymentToken'> & { environment?: unknown }) {
  const targetId = data.id;
  const token = data.paymentToken;

  const columns = ['payluk_escrow_id', 'payluk_tx_ref', 'id', 'payment_reference'];
  const orClause = paymentReferenceFilter(targetId, columns) + (token ? `,${paymentReferenceFilter(token, columns)}` : '');

  const result = await supabaseAdmin
    .from('escrow_transactions')
    .select('id, status, buyer_id, seller_id, item_id, item_type, amount, commission, total_amount, seller_amount, payment_provider, payluk_tx_ref, payluk_escrow_id, metadata')
    .or(orClause)
    .maybeSingle();
  if (result.data) assertPaylukEventEnvironment(result.data, data);
  return result;
}

async function handleEscrowOngoing(data: Pick<PaylukEscrowData, 'id' | 'paymentToken'>) {
  const { data: tx, error } = await findTransactionByPaylukData(data);

  if (error || !tx) {
    if (error) throw error;
    await flagPayment('payluk', data.id, null, 'unknown_success');
    return;
  }

  const applied = await applyEscrowPayment(tx.id,'payluk',data.id);
  // Ticket issuance is separately idempotent and must be retried after a crash.
  if ((tx.item_type === 'ticket' || tx.metadata?.event_id) &&
      (applied || ['paid','shipped','delivered','completed'].includes(tx.status))) {
    try { await TicketService.processTicketPaymentFromTransaction(tx); }
    catch (error) {
      await flagPayment('payluk',data.id,tx.id,'ticket_fulfillment_failed');
      throw error;
    }
  }
  if (!applied) return;

  // Only confirmed marketplace purchases produce marketplace orders. Ticket
  // and service escrow events have their own verified fulfillment handlers.
  if (!['post', 'catalog_item', 'business_order'].includes(tx.item_type)) return;
  if (!tx.buyer_id || !tx.seller_id || !tx.item_id) {
    console.error('[PaylukWebhook] Confirmed marketplace transaction is missing ownership or item');
    return;
  }
  try {
    const { data: buyer } = await supabaseAdmin.from('users').select('name').eq('id', tx.buyer_id).maybeSingle();
    let itemTitle = 'your item';
    let orderItemCount = 0;
    if (tx.item_type === 'business_order') {
      const [{ data: order }, { data: lines }] = await Promise.all([
        (supabaseAdmin as any).from('business_orders').select('business_id').eq('id', tx.item_id).maybeSingle(),
        (supabaseAdmin as any).from('business_order_items').select('id').eq('order_id', tx.item_id),
      ]);
      const { data: business } = order
        ? await supabaseAdmin.from('businesses').select('name').eq('id', order.business_id).maybeSingle()
        : { data: null };
      orderItemCount = lines?.length || 0;
      itemTitle = `${orderItemCount} products from ${business?.name || 'this business'}`;
    } else {
      const { data: item } = await supabaseAdmin.from(tx.item_type === 'catalog_item' ? 'catalog_items' : 'posts')
        .select('title').eq('id', tx.item_id).maybeSingle();
      itemTitle = item?.title || 'your item';
    }
    const buyerName = (buyer?.name || 'A buyer').trim().slice(0, 80);
    itemTitle = itemTitle.trim().slice(0, 100);

    // State change already passed Payluk verification + applyEscrowPayment.
    // A duplicate webhook is stopped by the "applied" guard above.
    const notifications = [
      NotificationService.createNotification({
        userId: tx.seller_id,
        senderId: tx.buyer_id,
        type: 'marketplace_item_sold',
        title: 'New order',
        message: `${buyerName} bought ${itemTitle}. Arrange handover with the buyer.`,
        relatedId: tx.item_id,
        relatedType: 'marketplace_item',
        data: { buyerName, itemTitle, itemId: tx.item_id, transactionId: tx.id, ...(tx.item_type === 'business_order' ? { businessOrderId: tx.item_id, itemCount: orderItemCount } : {}) },
      }),
      NotificationService.createNotification({
        userId: tx.buyer_id,
        type: 'payment_successful',
        title: 'Payment confirmed',
        message: `Your payment for ${itemTitle} was confirmed. Arrange handover with the seller.`,
        relatedId: tx.id,
        relatedType: 'escrow_transaction',
        data: { itemTitle, itemId: tx.item_id, transactionId: tx.id, ...(tx.item_type === 'business_order' ? { businessOrderId: tx.item_id, itemCount: orderItemCount } : {}) },
      }),
    ];
    const outcomes = await Promise.allSettled(notifications);
    outcomes.forEach((outcome, index) => {
      if (outcome.status === 'rejected') {
        console.error('[PaylukWebhook] Confirmed marketplace notification failed', {
          side: index === 0 ? 'seller' : 'buyer',
          transactionId: tx.id,
          error: outcome.reason instanceof Error ? outcome.reason.message : 'unknown',
        });
      }
    });
  } catch (error) {
    // Never undo a verified payment because a notification provider failed.
    console.error('[PaylukWebhook] Confirmed marketplace notification failed', {
      transactionId: tx.id, error: error instanceof Error ? error.message : 'unknown',
    });
  }
}

/** Emit a settlement notice only after a provider-confirmed COMPLETED transition.
 * Never imply that the seller withdrew money to their bank account.
 */
async function notifyReleasedFunds(tx: { id: string; seller_id: string | null; item_type?: string }) {
  if (!tx.seller_id || !['post','catalog_item','business_order'].includes(tx.item_type || '')) return;
  try {
    await NotificationService.createNotification({
      userId: tx.seller_id,
      type: 'funds_released',
      title: 'Funds available',
      message: 'The escrow for your sale was completed. Your funds are available to withdraw.',
      relatedId: tx.id,
      relatedType: 'escrow_transaction',
      data: { transactionId: tx.id },
    });
  } catch (error) {
    console.error('[PaylukWebhook] Funds release notice failed', {
      transactionId: tx.id, error: error instanceof Error ? error.message : 'unknown',
    });
  }
}

async function reconcileCampaignCompletion(tx: {
  id: string; buyer_id: string | null; item_type: string; amount: number | string;
  payluk_escrow_id: string | null; payluk_tx_ref: string | null;
}) {
  if (!tx.buyer_id || !['post', 'catalog_item'].includes(tx.item_type) ||
      !tx.payluk_escrow_id || !tx.payluk_tx_ref) return;

  // Only recover a buyer-confirmed receipt. A seller claim by itself is not
  // buyer confirmation and must not create a campaign sale.
  const { data: evidence, error } = await supabaseAdmin
    .from('campaign_sale_evidence')
    .select('receipt_confirmed_at')
    .eq('transaction_id', tx.id)
    .maybeSingle();
  if (error) throw error;
  if (!evidence?.receipt_confirmed_at) return;

  // Webhooks are the durable retry path if the synchronous buyer callback
  // failed after Payluk released the escrow but before evidence was finalized.
  const verified = await PaylukService.verifyEscrow(tx.payluk_tx_ref);
  await finishCampaignReceipt(
    tx.id, tx.buyer_id, tx.payluk_escrow_id, verified, Number(tx.amount),
  );
}

async function handleEscrowCompleted(data: PaylukEscrowData) {
  let { data: tx, error } = await findTransactionByPaylukData(data);

  if (error || !tx) {
    if (error) throw error;
    await flagPayment('payluk',data.id,null,'unknown_completion');
    return;
  }

  // Idempotent recovery: even if another request already persisted COMPLETED,
  // campaign evidence may still need the verified provider completion.
  if (tx.status === EscrowStatus.COMPLETED) {
    await reconcileCampaignCompletion(tx);
    console.log(`[PaylukWebhook] escrow.completed: tx ${tx.id} already COMPLETED; reconciliation checked`);
    return;
  }

  const { data: transitioned, error: updateError } = await supabaseAdmin
    .from('escrow_transactions')
    .update({
      status: EscrowStatus.COMPLETED,
      updated_at: new Date().toISOString(),
    })
    .eq('id', tx.id)
    .in('status', [...ESCROW_ALLOWED_FROM.completed]).select('id');

  if (updateError) {
    console.error(`[PaylukWebhook] escrow.completed: failed to update tx ${tx.id}:`, updateError.message);
    throw updateError;
  } else {
    console.log(`[PaylukWebhook] escrow.completed: tx ${tx.id} → COMPLETED`);
  }
  if (!transitioned?.length) {
    // Concurrent completion from another API/webhook can win after our initial read.
    // Re-check before creating a reconciliation flag to keep this transition idempotent.
    const { data: latest, error: latestError } = await supabaseAdmin
      .from('escrow_transactions').select('status').eq('id', tx.id).maybeSingle();
    if (latestError) throw latestError;
    if (latest?.status === EscrowStatus.COMPLETED) {
      console.log(`[PaylukWebhook] escrow.completed: tx ${tx.id} completed concurrently; treating as idempotent`);
      return;
    }
    await flagPayment('payluk',data.id,tx.id,'invalid_transition');
    return;
  }
  // Recover campaign evidence before acknowledging the signed provider event.
  await reconcileCampaignCompletion(tx);
  // A completed provider-confirmed escrow releases the seller's funds.
  await notifyReleasedFunds(tx);

}

async function handleEscrowClaimed(data: PaylukEscrowData) {
  // Seller claimed funds directly via Payluk — our backend was not the initiator.
  // This webhook is the only source of truth for this transition.
  let { data: tx, error } = await findTransactionByPaylukData(data);

  if (error || !tx) {
    if (error) throw error;
    await flagPayment('payluk',data.id,null,'unknown_claim');
    return;
  }

  if (tx.status === EscrowStatus.COMPLETED) {
    console.log(`[PaylukWebhook] escrow.claimed: tx ${tx.id} already COMPLETED, skipping`);
    return;
  }

  const { data: transitioned, error: updateError } = await supabaseAdmin
    .from('escrow_transactions')
    .update({
      status: EscrowStatus.COMPLETED,
      updated_at: new Date().toISOString(),
    })
    .eq('id', tx.id)
    .in('status', [...ESCROW_ALLOWED_FROM.completed]).select('id');

  if (updateError) {
    console.error(`[PaylukWebhook] escrow.claimed: failed to update tx ${tx.id}:`, updateError.message);
    throw updateError;
  }

  console.log(`[PaylukWebhook] escrow.claimed: tx ${tx.id} → COMPLETED (seller-initiated claim)`);
  if (!transitioned?.length) {
    // Concurrent completion from another API/webhook can win after our initial read.
    // Re-check before creating a reconciliation flag to keep this transition idempotent.
    const { data: latest, error: latestError } = await supabaseAdmin
      .from('escrow_transactions').select('status').eq('id', tx.id).maybeSingle();
    if (latestError) throw latestError;
    if (latest?.status === EscrowStatus.COMPLETED) {
      console.log(`[PaylukWebhook] escrow.claimed: tx ${tx.id} completed concurrently; treating as idempotent`);
      return;
    }
    await flagPayment('payluk',data.id,tx.id,'invalid_transition');
    return;
  }


  await notifyReleasedFunds(tx);
}

async function handleEscrowDisputed(data: PaylukEscrowData) {
  const { data: tx, error } = await findTransactionByPaylukData(data);

  if (error || !tx) {
    if (error) throw error;
    await flagPayment('payluk',data.id,null,'unknown_dispute');
    return;
  }

  // Update the transaction status to DISPUTED.
  const { data: transitioned, error: updateError } = await supabaseAdmin
    .from('escrow_transactions')
    .update({
      status: EscrowStatus.DISPUTED,
      updated_at: new Date().toISOString(),
    })
    .eq('id', tx.id).in('status', [...ESCROW_ALLOWED_FROM.disputed]).select('id');

  if (updateError) {
    console.error(`[PaylukWebhook] escrow.disputed: failed to update tx ${tx.id}:`, updateError.message);
    throw updateError;
  } else {
    console.log(`[PaylukWebhook] escrow.disputed: tx ${tx.id} → DISPUTED`);
  }

  if (!transitioned?.length) { await flagPayment('payluk',data.id,tx.id,'invalid_transition'); return; }
  // Fetch item title for the notification message.
  let itemTitle = 'an item';
  try {
    if (tx.item_id) {
      const table = tx.item_type === 'catalog_item' ? 'catalog_items' : 'posts';
      const { data: itemRow } = await supabaseAdmin
        .from(table)
        .select('title')
        .eq('id', tx.item_id)
        .maybeSingle();
      if (itemRow?.title) itemTitle = itemRow.title;
    }
  } catch {
    // Non-fatal — use fallback title
  }

  // Notify buyer and seller using the existing NotificationService method.
  // disputeId uses the Payluk escrow ID since we don't have a separate local dispute record.
  const disputeId = data.id;
  const openedByName = 'A party'; // Payluk doesn't tell us who opened it in this payload

  const notifyUsers = [tx.buyer_id, tx.seller_id].filter(Boolean) as string[];
  await Promise.allSettled(
    notifyUsers.map((userId) =>
      NotificationService.createDisputeOpenedNotification(
        userId,
        openedByName,
        itemTitle,
        disputeId,
        tx.id
      ).catch((err) =>
        console.error(`[PaylukWebhook] escrow.disputed: failed to notify ${userId}:`, err)
      )
    )
  );
}

async function handleEscrowRefunded(data: PaylukEscrowData) {
  const { data: tx, error } = await findTransactionByPaylukData(data);

  if (error || !tx) {
    if (error) throw error;
    await flagPayment('payluk',data.id,null,'unknown_refund');
    return;
  }

  if (data.amount != null && Math.round(Number(data.amount) * 100) !== Math.round(paylukEscrowPrincipal(tx) * 100)) {
    await flagPayment('payluk', data.id, tx.id, 'refund_amount_mismatch');
    throw new Error('Refund principal does not match the stored purchase');
  }
  if (tx.item_type === 'catalog_item') await recordCampaignRefund(tx.id);
  const { data: applied, error: refundError } = await supabaseAdmin.rpc('apply_escrow_refund', {
    // The ledger records the gross purchase allocation, before retained fees.
    p_transaction_id: tx.id, p_provider_reference: data.id, p_refund_amount: Number(tx.amount),
  });
  if (refundError) {
    await flagPayment('payluk', data.id, tx.id, 'refund_database_error');
    throw refundError;
  }
  if (!applied) return;

  // The refund RPC applied a new, provider-verified state. Notify once.
  try {
    if (tx.buyer_id) {
      await NotificationService.createNotification({
        userId: tx.buyer_id,
        type: 'payment_refunded',
        title: 'Refund processed',
        message: 'Your Payluk payment was refunded. Open your transaction for details.',
        relatedId: tx.id,
        relatedType: 'escrow_transaction',
        data: { transactionId: tx.id },
      });
    }
  } catch (error) {
    console.error('[PaylukWebhook] Refund notification failed', {
      transactionId: tx.id, error: error instanceof Error ? error.message : 'unknown',
    });
  }
}
