import 'server-only';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { getPaylukCustomerId } from '@/lib/payments/payluk-onboarding';
import { PaylukService } from '@/lib/payments/payluk-service';
import { paylukAmountsMatch } from '@/lib/payments/payment-state';
import { isPaylukClaimPending, isPaylukEscrowReleased, paylukClaimAvailableAt } from '@/lib/payments/payluk-claim-window';

export interface MarketplacePaylukClaimTransaction {
  id: string;
  status: string;
  seller_id: string;
  amount: number | string;
  commission?: number | string | null;
  metadata?: Record<string, unknown> | null;
  payluk_tx_ref: string | null;
  payluk_escrow_id: string | null;
  payluk_claim_started_at?: string | null;
  payluk_claim_available_at?: string | null;
}

export type MarketplacePaylukClaimResult =
  | { outcome: 'released' }
  | { outcome: 'pending'; claimAvailableAt?: string; claimStartedAt?: string; reason?: string }
  | { outcome: 'not_ready'; claimAvailableAt: string }
  | { outcome: 'review' | 'blocked'; reason: string };

const HOLD_MS = 24 * 60 * 60 * 1000;
async function checkpoint(id: string, startedAt: string) {
  const { data, error } = await supabaseAdmin.from('escrow_transactions')
    .update({ payluk_claim_started_at: startedAt, updated_at: new Date().toISOString() })
    .eq('id', id)
    .in('status', ['shipped', 'delivered'])
    .is('payluk_claim_started_at', null)
    .select('id')
    .maybeSingle();
  if (error) throw new Error(`Could not checkpoint Payluk claim: ${error.message}`);
  return Boolean(data?.id);
}

/** Payluk seller claims open a 24-hour dispute hold; local completion waits for CLOSED provider evidence. */
export async function requestMarketplacePaylukClaim(
  tx: MarketplacePaylukClaimTransaction,
  now = Date.now(),
): Promise<MarketplacePaylukClaimResult> {
  if (!['shipped', 'delivered'].includes(tx.status)) {
    return { outcome: 'blocked', reason: 'Transaction must be shipped before claiming.' };
  }
  if (!tx.payluk_tx_ref || !tx.payluk_escrow_id) {
    return { outcome: 'review', reason: 'Payluk escrow reference is missing.' };
  }

  let escrow = await PaylukService.verifyEscrow(tx.payluk_tx_ref);
  const matches = () => escrow.id === tx.payluk_escrow_id && paylukAmountsMatch(tx, escrow);
  if (!matches()) return { outcome: 'review', reason: 'Payluk escrow identity or amount does not match the order.' };
  if (isPaylukEscrowReleased(escrow)) return { outcome: 'released' };

  if (isPaylukClaimPending(escrow)) {
    const startedAt = tx.payluk_claim_started_at || new Date(now).toISOString();
    if (!tx.payluk_claim_started_at) await checkpoint(tx.id, startedAt);
    return now - Date.parse(startedAt) >= HOLD_MS
      ? { outcome: 'review', reason: 'Payluk claim remains open beyond its 24-hour dispute window.' }
      : { outcome: 'pending', claimStartedAt: startedAt };
  }

  if (escrow.status !== 'ONGOING' || escrow.state !== 'OPENED') {
    return { outcome: 'blocked', reason: `Payluk escrow is ${escrow.status}/${escrow.state}, not claimable.` };
  }

  const availableAt = paylukClaimAvailableAt(escrow);
  if (availableAt === null) return { outcome: 'review', reason: 'Payluk did not provide a valid delivery window.' };
  const availableAtIso = new Date(availableAt).toISOString();
  const { error: windowError } = await supabaseAdmin.from('escrow_transactions')
    .update({ payluk_claim_available_at: availableAtIso })
    .eq('id', tx.id)
    .is('payluk_claim_started_at', null);
  if (windowError) throw new Error(`Could not save Payluk claim window: ${windowError.message}`);

  if (now < availableAt) return { outcome: 'not_ready', claimAvailableAt: availableAtIso };
  if (tx.payluk_claim_started_at) {
    const started = Date.parse(tx.payluk_claim_started_at);
    return Number.isFinite(started) && now - started >= HOLD_MS
      ? { outcome: 'review', reason: 'A previous Payluk claim attempt is unresolved after 24 hours.' }
      : { outcome: 'pending', claimStartedAt: tx.payluk_claim_started_at, claimAvailableAt: availableAtIso };
  }

  let customerId: string;
  try {
    customerId = await getPaylukCustomerId(tx.seller_id);
  } catch (error) {
    if (error instanceof Error && error.message === 'PHONE_VERIFICATION_REQUIRED') {
      return { outcome: 'blocked', reason: 'PHONE_VERIFICATION_REQUIRED' };
    }
    throw error;
  }
  const lockToken = randomUUID();
  let acquired = false;
  for (let attempt = 0; attempt < 20; attempt++) {
    const { data, error } = await supabaseAdmin.rpc('acquire_payluk_customer_operation_lock', {
      p_customer_id: customerId, p_lock_token: lockToken, p_ttl_seconds: 120,
    });
    if (error) throw new Error(`Could not acquire Payluk operation lock: ${error.message}`);
    if (data === true) { acquired = true; break; }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  if (!acquired) return { outcome: 'pending', claimAvailableAt: availableAtIso, reason: 'Another Payluk operation is in progress.' };

  try {
    escrow = await PaylukService.verifyEscrow(tx.payluk_tx_ref);
    if (!matches()) return { outcome: 'review', reason: 'Payluk escrow changed before claim.' };
    if (isPaylukEscrowReleased(escrow)) return { outcome: 'released' };
    if (isPaylukClaimPending(escrow)) {
      const startedAt = new Date(now).toISOString();
      await checkpoint(tx.id, startedAt);
      return { outcome: 'pending', claimStartedAt: startedAt };
    }
    if (escrow.status !== 'ONGOING' || escrow.state !== 'OPENED') {
      return { outcome: 'blocked', reason: `Payluk escrow is ${escrow.status}/${escrow.state}, not claimable.` };
    }
    const refreshedAt = paylukClaimAvailableAt(escrow);
    if (refreshedAt === null) return { outcome: 'review', reason: 'Payluk delivery window is unavailable.' };
    if (now < refreshedAt) return { outcome: 'not_ready', claimAvailableAt: new Date(refreshedAt).toISOString() };

    const startedAt = new Date(now).toISOString();
    if (!await checkpoint(tx.id, startedAt)) return { outcome: 'pending', claimStartedAt: startedAt };
    let claimRequestError: unknown = null;
    try {
      await PaylukService.claimFunds(customerId, tx.payluk_tx_ref);
    } catch (error) {
      claimRequestError = error;
      console.warn('[marketplace-payluk-claim] Claim response needs reconciliation:', error instanceof Error ? error.message : 'provider error');
    }

    escrow = await PaylukService.verifyEscrow(tx.payluk_tx_ref);
    if (!matches()) return { outcome: 'review', reason: 'Payluk claim response does not match the order.' };
    if (isPaylukEscrowReleased(escrow)) return { outcome: 'released' };
    if (isPaylukClaimPending(escrow)) {
      return { outcome: 'pending', claimStartedAt: startedAt, reason: 'Payluk is processing the claim/dispute window.' };
    }
    if (claimRequestError) {
      return { outcome: 'review', reason: 'Payluk rejected the claim and the provider still shows the escrow open. Manual reconciliation is required.' };
    }
    return { outcome: 'pending', claimStartedAt: startedAt, reason: 'Payluk accepted the claim request; waiting for provider status confirmation.' };
  } finally {
    const { error } = await supabaseAdmin.rpc('release_payluk_customer_operation_lock', {
      p_customer_id: customerId, p_lock_token: lockToken,
    });
    if (error) console.error('[marketplace-payluk-claim] Failed to release operation lock:', error.message);
  }
}
