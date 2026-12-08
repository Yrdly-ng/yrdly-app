import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { shipbubbleQuoteConfig } from '@/lib/marketplace/shipbubble-quote';
import { getShipments } from '@/lib/marketplace/shipbubble-shipments';
import { syncShipment } from '@/lib/marketplace/shipbubble-tracking';

/**
 * Buyer or seller refreshes courier tracking when a webhook seems late. Courier PINs are
 * never stored; each party gets only its own, live: the buyer the delivery PIN, the seller
 * the pickup PIN.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const config = shipbubbleQuoteConfig();
  if (!config) return NextResponse.json({ error: 'Delivery tracking is unavailable.' }, { status: 404 });
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) {
    return NextResponse.json({ error: 'Sign in to refresh tracking.' }, { status: error?.status === 503 ? 503 : error?.status === 403 ? 403 : 401 });
  }
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: 'Invalid order reference.' }, { status: 400 });

  const { data: tx, error: txError } = await supabaseAdmin.from('escrow_transactions')
    .select('buyer_id,seller_id,delivery_details').eq('id', id.data).maybeSingle();
  if (txError) return NextResponse.json({ error: 'Could not load tracking.' }, { status: 503 });
  if (!tx || (tx.buyer_id !== user.id && tx.seller_id !== user.id) || tx.delivery_details?.option !== 'shipbubble') {
    return NextResponse.json({ error: 'Delivery order not found.' }, { status: 404 });
  }
  const shipmentId = tx.delivery_details.shipment_id;
  if (typeof shipmentId !== 'string') return NextResponse.json({ error: 'The courier has not been booked yet.' }, { status: 409 });

  const limit = await supabaseAdmin.rpc('consume_rate_limit', {
    p_user_id: user.id, p_endpoint: '/api/transactions/delivery', p_max_requests: 2, p_window_seconds: 60,
  });
  if (limit.error) return NextResponse.json({ error: 'Tracking refresh is temporarily unavailable.' }, { status: 503 });
  if (!limit.data) return NextResponse.json({ error: 'Wait a minute before refreshing again.' }, { status: 429 });

  try {
    const [shipment] = await getShipments(config, [shipmentId]);
    if (shipment && await syncShipment(shipment) !== 'failed') {
      const pin = user.id === tx.buyer_id ? shipment.deliveryPin : shipment.pickupPin;
      return NextResponse.json({ ok: true, pin }, { headers: { 'Cache-Control': 'no-store' } });
    }
  } catch { /* keep the last known status */ }
  return NextResponse.json({ error: 'Could not refresh tracking. The last known status is still shown.' }, { status: 503 });
}
