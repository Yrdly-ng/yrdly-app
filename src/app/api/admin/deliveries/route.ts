import { NextRequest, NextResponse } from 'next/server';
import { requireReportAdmin } from '@/lib/moderation/report-review-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { getShipbubbleWalletKobo, shipbubbleQuoteConfig } from '@/lib/marketplace/shipbubble-quote';
import { STALLED_BOOKING_MS, SUPPORT_COLUMNS, supportActions } from '@/lib/marketplace/shipbubble-support';

export const dynamic = 'force-dynamic';

/** Courier orders waiting on support: held bookings, cancellations, flags and stalled bookings. */
export async function GET(request: NextRequest) {
  const auth = await requireReportAdmin(request);
  if (auth.response) return auth.response;

  const stalledBefore = new Date(Date.now() - STALLED_BOOKING_MS).toISOString();
  const { data, error } = await supabaseAdmin.from('escrow_transactions').select(SUPPORT_COLUMNS)
    .eq('delivery_details->>option', 'shipbubble')
    .or(`delivery_details->>review_reason.not.is.null,and(delivery_details->>delivery_status.eq.booking,delivery_details->>booking_started_at.lt.${stalledBefore})`)
    .order('updated_at', { ascending: true })
    .limit(100);
  if (error) return NextResponse.json({ error: 'Could not load deliveries.' }, { status: 503 });

  const rows = data ?? [];
  const ids = (key: 'buyer_id' | 'seller_id' | 'item_id') => [...new Set(rows.map(row => row[key]).filter(Boolean))];
  const [people, items] = await Promise.all([
    supabaseAdmin.from('users').select('id,name').in('id', [...ids('buyer_id'), ...ids('seller_id')]),
    supabaseAdmin.from('catalog_items').select('id,title').in('id', ids('item_id')),
  ]);
  const name = new Map((people.data ?? []).map(p => [p.id, p.name]));
  const title = new Map((items.data ?? []).map(i => [i.id, i.title]));

  const config = shipbubbleQuoteConfig();
  const walletKobo = config ? await getShipbubbleWalletKobo(config).catch(() => null) : null;

  return NextResponse.json({
    walletKobo,
    deliveries: rows.map(row => {
      const d = row.delivery_details ?? {};
      return {
        id: row.id,
        orderStatus: row.status,
        deliveryStatus: d.delivery_status ?? null,
        item: title.get(row.item_id) ?? 'Item',
        buyer: name.get(row.buyer_id) ?? 'Buyer',
        seller: name.get(row.seller_id) ?? 'Seller',
        courier: d.courier_name ?? null,
        paidKobo: Number(row.metadata?.delivery_fee_kobo) || null,
        chargedKobo: Number(d.charged_kobo) || null,
        shipmentId: d.shipment_id ?? d.shipment_id_unsaved ?? null,
        note: typeof d.review_note === 'string' ? d.review_note : null,
        updatedAt: row.updated_at,
        actions: supportActions(row),
      };
    }),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
