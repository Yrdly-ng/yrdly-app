import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { MARKETPLACE_CONSTANTS } from '@/lib/shared/constants';
import { requestMarketplacePaylukClaim } from '@/lib/payments/marketplace-payluk-claim';
import { EscrowStatus } from '@/types/escrow';

/**
 * POST /api/payluk/claim-funds
 *
 * Called by the seller to request fund release after the delivery window elapses
 * without buyer confirmation. Calls Payluk's GET /v1/escrow/claim-funds/{paymentToken}
 * (requires seller's customer-id header). Payluk will 400 if the window hasn't elapsed yet.
 *
 * Body: { transactionId: string }
 *
 * Only the authenticated seller of this transaction may call this route.
 */
export async function POST(request: NextRequest) {
  const { data: { user }, error: authError } = await getAuthenticatedUser(request);
  if (!user || authError) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: authError?.status === 403 ? 403 : authError?.status === 503 ? 503 : 401 });
  }

  let transactionId: string;
  try {
    ({ transactionId } = await request.json());
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }
  if (!transactionId) {
    return NextResponse.json({ error: 'transactionId is required' }, { status: 400 });
  }

  // 1. Load the transaction — payluk_tx_ref is the paymentToken (PY_...) claimFunds requires.
  const { data: tx, error: fetchError } = await supabaseAdmin
    .from('escrow_transactions')
    .select('metadata, item_type, id, buyer_id, seller_id, status, shipped_at, payluk_tx_ref, payluk_escrow_id, payment_provider, amount, commission, payluk_claim_started_at, payluk_claim_available_at')
    .eq('id', transactionId)
    .maybeSingle();

  if (fetchError || !tx) {
    return NextResponse.json({ error: 'Transaction not found' }, { status: 404 });
  }

  if (tx.metadata?.booking_payment_flow === 'staged_50_50') {
    return NextResponse.json({ error: 'Use the booking milestone approval to release service funds.' }, { status: 409 });
  }

  if (tx.item_type === 'ticket') {
    return NextResponse.json({ error: 'Ticket funds are released through event earnings after the event hold.' }, { status: 409 });
  }

  // 2. Ownership check — only the seller can claim.
  if (tx.seller_id !== user.id) {
    return NextResponse.json({ error: 'Only the seller can claim funds' }, { status: 403 });
  }

  // 3. Validate Payluk transaction.
  if (tx.payment_provider !== 'payluk') {
    return NextResponse.json({ error: 'Transaction is not a Payluk payment' }, { status: 400 });
  }
  if (!tx.payluk_tx_ref) {
    return NextResponse.json({ error: 'Payluk payment token not found for this transaction' }, { status: 400 });
  }

  // 4. Idempotency.
  if (tx.status === EscrowStatus.COMPLETED) {
    return NextResponse.json({ success: true, alreadyCompleted: true });
  }

  // 5. Seller claims are only available after shipment and the local 48-hour window.
  if (tx.status !== EscrowStatus.SHIPPED && tx.status !== EscrowStatus.DELIVERED) {
    return NextResponse.json({ error: 'Transaction must be shipped before claiming.' }, { status: 409 });
  }
  const shippedAt = tx.shipped_at ? Date.parse(tx.shipped_at) : Number.NaN;
  if (!Number.isFinite(shippedAt) || Date.now() - shippedAt < MARKETPLACE_CONSTANTS.AUTO_RELEASE_HOURS * 60 * 60 * 1000) {
    return NextResponse.json({ error: 'The local delivery window has not elapsed yet.' }, { status: 409 });
  }

  // 6. Ask the shared state machine to checkpoint the one-time claim and verify
  // Payluk's provider delivery window. CLAIMED + OPENED remains pending.
  const claim = await requestMarketplacePaylukClaim(tx);
  if (claim.outcome === 'not_ready') {
    return NextResponse.json({ error: 'Payluk delivery window has not elapsed yet.', claimAvailableAt: claim.claimAvailableAt }, { status: 409 });
  }
  if (claim.outcome === 'pending') {
    return NextResponse.json({
      success: true,
      pending: true,
      message: 'Payluk has started the seller claim process. Funds will be marked released after the provider closes its 24-hour dispute window.',
      claimStartedAt: claim.claimStartedAt,
      claimAvailableAt: claim.claimAvailableAt,
    }, { status: 202 });
  }
  if (claim.outcome === 'review' || claim.outcome === 'blocked') {
    return NextResponse.json({ error: claim.reason }, { status: 409 });
  }

  // 7. Only provider-confirmed CLOSED settlement can complete the local ledger.
  const { data: updated, error: updateError } = await supabaseAdmin
    .from('escrow_transactions')
    .update({
      status: EscrowStatus.COMPLETED,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', transactionId)
    .in('status', [EscrowStatus.SHIPPED, EscrowStatus.DELIVERED])
    .select('id')
    .maybeSingle();

  if (updateError) {
    console.error('[claim-funds] Provider released funds but local completion failed:', updateError.message);
    return NextResponse.json({ error: 'CLAIM_RECORDED_FAILED' }, { status: 500 });
  }
  if (!updated?.id) {
    const { data: current } = await supabaseAdmin.from('escrow_transactions').select('status').eq('id', transactionId).maybeSingle();
    if (current?.status === EscrowStatus.COMPLETED) return NextResponse.json({ success: true, alreadyCompleted: true });
    return NextResponse.json({ error: 'Transaction state changed; refresh and try again.' }, { status: 409 });
  }

  return NextResponse.json({ success: true, withdrawalRequired: true });
}
