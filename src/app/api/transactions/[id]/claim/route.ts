import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { EscrowStatus } from '@/types/escrow';
import { MARKETPLACE_CONSTANTS } from '@/lib/shared/constants';
import { requestMarketplacePaylukClaim } from '@/lib/payments/marketplace-payluk-claim';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const resolvedParams = await params;
    const transactionId = resolvedParams.id;

    if (!transactionId) {
      return NextResponse.json({ error: 'Transaction ID is required' }, { status: 400 });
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

    const { data: transaction, error: fetchError } = await supabaseAdmin
      .from('escrow_transactions')
      .select('id, metadata, item_type, status, seller_id, shipped_at, payment_provider, payluk_tx_ref, payluk_escrow_id, amount, commission, payluk_claim_started_at, payluk_claim_available_at')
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

    if (transaction.seller_id !== user.id) {
      return NextResponse.json({ error: 'Only the seller can claim funds' }, { status: 403 });
    }

    if (transaction.status !== EscrowStatus.SHIPPED && transaction.status !== EscrowStatus.DELIVERED) {
      return NextResponse.json({ error: 'Transaction must be shipped before claiming' }, { status: 400 });
    }

    const shippedTime = transaction.shipped_at ? new Date(transaction.shipped_at).getTime() : 0;
    const hoursSinceShipped = (Date.now() - shippedTime) / (1000 * 60 * 60);

    if (hoursSinceShipped < MARKETPLACE_CONSTANTS.AUTO_RELEASE_HOURS) {
      return NextResponse.json({ error: 'Delivery window has not elapsed yet' }, { status: 403 });
    }

    if (transaction.payment_provider === 'payluk') {
      const claim = await requestMarketplacePaylukClaim(transaction);
      if (claim.outcome === 'not_ready') {
        return NextResponse.json({
          error: 'Payluk delivery window has not elapsed yet.',
          claimAvailableAt: claim.claimAvailableAt,
        }, { status: 409 });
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
    }

    const { data: updated, error: updateError } = await supabaseAdmin
      .from('escrow_transactions')
      .update({
        status: EscrowStatus.COMPLETED,
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', transactionId)
      .in('status', [EscrowStatus.SHIPPED, EscrowStatus.DELIVERED])
      .select('id');

    if (updateError) {
      console.error('Error completing transaction:', updateError);
      return NextResponse.json({ error: 'Failed to update transaction' }, { status: 500 });
    }
    if (!updated?.length) {
      const { data: current } = await supabaseAdmin.from('escrow_transactions').select('status').eq('id', transactionId).single();
      if (current?.status === EscrowStatus.COMPLETED) return NextResponse.json({ success: true, alreadyCompleted: true });
      return NextResponse.json({ error: 'Transaction state changed; refresh and try again' }, { status: 409 });
    }

    // Escrow release credits the seller balance; bank withdrawal is seller-initiated.
    return NextResponse.json({ success: true, withdrawalRequired: true });
  } catch (error: any) {
    console.error('Claim transaction error:', error);
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 });
  }
}
