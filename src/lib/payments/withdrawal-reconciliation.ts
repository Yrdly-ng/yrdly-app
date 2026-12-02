import { supabaseAdmin } from '../supabase/supabase-admin';
import { PaylukService } from './payluk-service';

/** Reads one submitted withdrawal. Never creates, verifies, or retries a transfer. */
export async function reconcileDelayedWithdrawal(): Promise<string> {
  const { data: payout, error } = await supabaseAdmin.rpc('claim_delayed_withdrawal_check');
  if (error) throw error;
  if (!payout) return 'idle';
  let result: Awaited<ReturnType<typeof PaylukService.getWithdrawalDetails>> = { outcome: 'pending' };
  try {
    const { data: user, error: userError } = await supabaseAdmin.from('users')
      .select('payluk_customer_id').eq('id', payout.seller_id).single();
    if (!userError && user?.payluk_customer_id) {
      result = await PaylukService.getWithdrawalDetails(user.payluk_customer_id, payout.transaction_reference);
    }
  } catch {
    // Provider unavailability cannot authorize release or a second transfer.
  }

  const expectedStatus = payout.status === 'completed' ? 'completed' : 'processing';
  if (result.outcome === 'failed' || result.outcome === 'success') {
    if (result.outcome === 'success' && (!result.debit || result.debit > Number(payout.amount))) {
      return 'pending-review';
    }
    const { data, error: saveError } = await supabaseAdmin.from('payout_requests').update({
      status: result.outcome === 'success' ? 'completed' : 'failed',
      ...(result.outcome === 'success' && expectedStatus === 'processing' ? { amount: result.debit } : {}),
      ...(expectedStatus === 'processing' ? { processed_at: new Date().toISOString() } : {}),
      failure_reason: result.outcome === 'success' ? null : 'Payluk confirmed this withdrawal failed or was reversed. Funds are available for a seller-requested withdrawal.',
      reconciliation_due_at: result.outcome === 'success' ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() : null,
    }).eq('id', payout.id).eq('status', expectedStatus).eq('execution_stage', 'submitted')
      .eq('transaction_reference', payout.transaction_reference).select('id');
    if (saveError) throw saveError;
    return data?.length ? result.outcome : 'changed';
  }

  if (expectedStatus === 'processing') {
    const { error: alertError } = await supabaseAdmin.rpc('alert_delayed_withdrawal', {
      p_payout_id: payout.id, p_reference: payout.transaction_reference,
    });
    if (alertError) throw alertError;
  }
  // Completed payouts remain completed when history is temporarily unavailable;
  // the scheduled checker will inspect them again during the seven-day window.
  return 'pending-review';
}
