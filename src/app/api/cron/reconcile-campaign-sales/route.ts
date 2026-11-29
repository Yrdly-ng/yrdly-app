import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { PaylukService } from '@/lib/payments/payluk-service';
import { finishCampaignReceipt } from '@/lib/campaigns/order-evidence';

/**
 * Daily recovery for buyer-confirmed campaign receipts whose Payluk release
 * evidence was not persisted during the synchronous request or webhook.
 * Seller-initiated claims without buyer receipt confirmation are excluded.
 */
async function handler(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { data: campaign, error: campaignError } = await supabaseAdmin
      .from('sales_campaigns')
      .select('id')
      .eq('slug', 'small-businesses')
      .maybeSingle();
    if (campaignError) throw campaignError;
    if (!campaign) return NextResponse.json({ recovered: 0, checked: 0 });

    const { data: evidenceRows, error: evidenceError } = await supabaseAdmin
      .from('campaign_sale_evidence')
      .select('transaction_id,buyer_id,receipt_confirmed_at')
      .eq('campaign_id', campaign.id)
      .not('receipt_confirmed_at', 'is', null)
      .is('completed_at', null)
      .limit(100);
    if (evidenceError) throw evidenceError;
    if (!evidenceRows?.length) {
      return NextResponse.json({ recovered: 0, checked: 0 });
    }

    const transactionIds = evidenceRows.map((row) => row.transaction_id);
    const { data: transactions, error: transactionError } = await supabaseAdmin
      .from('escrow_transactions')
      .select('id,buyer_id,item_type,amount,payment_provider,payluk_escrow_id,payluk_tx_ref')
      .in('id', transactionIds);
    if (transactionError) throw transactionError;

    const byId = new Map((transactions || []).map((tx) => [tx.id, tx] as const));
    let recovered = 0;
    let pending = 0;
    const failures: string[] = [];

    for (const evidence of evidenceRows) {
      const tx = byId.get(evidence.transaction_id);
      if (!tx || tx.buyer_id !== evidence.buyer_id ||
          typeof tx.item_type !== 'string' || !['post', 'catalog_item'].includes(tx.item_type) ||
          tx.payment_provider !== 'payluk' ||
          !tx.payluk_escrow_id || !tx.payluk_tx_ref) {
        pending++;
        continue;
      }

      try {
        const verified = await PaylukService.verifyEscrow(tx.payluk_tx_ref);
        const completed = await finishCampaignReceipt(
          tx.id,
          evidence.buyer_id,
          tx.payluk_escrow_id,
          verified,
          Number(tx.amount),
        );
        if (completed) recovered++;
        else pending++;
      } catch (error) {
        pending++;
        failures.push(tx.id);
        console.error('[CampaignReceiptRecovery] Could not verify pending receipt', {
          transactionId: tx.id,
          error: error instanceof Error ? error.message : 'unknown',
        });
      }
    }

    return NextResponse.json({
      recovered,
      pending,
      checked: evidenceRows.length,
      ...(failures.length ? { failures } : {}),
    });
  } catch (error) {
    console.error('[CampaignReceiptRecovery] Recovery run failed', error);
    return NextResponse.json({ error: 'Campaign receipt recovery failed' }, { status: 500 });
  }
}

export { handler as GET, handler as POST };
