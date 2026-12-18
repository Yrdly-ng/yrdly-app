import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { CHECKOUT_RESERVATION_TTL_MS, expireCheckoutReservation, RESERVATION_SELECT } from '@/lib/payments/checkout-reservation-expiry';
import { reconcileDelayedWithdrawal } from '@/lib/payments/withdrawal-reconciliation';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  // Scheduler credentials only; this endpoint cannot withdraw funds. MAINTENANCE_CRON_SECRET is
  // the database scheduler's key (pg_cron job expire-checkout-reservations, every 5 minutes).
  const authorization = request.headers.get('authorization');
  const secrets = [process.env.CRON_SECRET, process.env.PAYOUT_RECOVERY_CRON_SECRET, process.env.MAINTENANCE_CRON_SECRET].filter(Boolean);
  if (!authorization || !secrets.some(secret => authorization === `Bearer ${secret}`)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    // Read-only provider history; this cannot initiate another bank transfer.
    const withdrawal = await reconcileDelayedWithdrawal();
    const { data: localExpired, error: cleanupError } = await supabaseAdmin.rpc('expire_stale_checkout_reservations', { p_ttl_minutes: 10 });
    if (cleanupError) throw cleanupError;
    const { data, error } = await supabaseAdmin.from('escrow_transactions')
      .select(RESERVATION_SELECT).in('item_type', ['post', 'catalog_item', 'business_order'])
      .in('status', ['pending', 'creating_escrow', 'reconciling'])
      .not('payluk_tx_ref', 'is', null).not('payluk_escrow_id', 'is', null)
      .lte('created_at', new Date(Date.now() - CHECKOUT_RESERVATION_TTL_MS).toISOString())
      .order('created_at', { ascending: true }).limit(1);
    if (error) throw error;
    let providerExpired = 0;
    // One expiry plus one history check: at most four provider calls per run.
    for (const reservation of data || []) {
      if (await expireCheckoutReservation(reservation)) providerExpired++;
    }
    return NextResponse.json({ localExpired: localExpired || 0, providerExpired, withdrawal });
  } catch (error) {
    console.error('[CheckoutExpiry] Cleanup failed', error);
    return NextResponse.json({ error: 'Checkout cleanup failed' }, { status: 503 });
  }
}
