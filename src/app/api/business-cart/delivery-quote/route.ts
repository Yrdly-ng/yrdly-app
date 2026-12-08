import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { shipbubbleQuoteConfig } from '@/lib/marketplace/shipbubble-quote';
import { deliveryQuoteResponse } from '@/lib/marketplace/delivery-quote-response';
import { cartQuoteKey, loadCartParcel } from '@/lib/marketplace/business-cart-delivery';

const quoteRequest = z.object({
  cartId: z.string().uuid(),
  name: z.string().trim().min(3).max(100),
  phone: z.string().trim().regex(/^(?:\+234|0)[789][01]\d{8}$/),
  address: z.string().trim().min(12).max(300),
});

/** Courier options for a whole business cart, sent as one parcel. */
export async function POST(request: Request) {
  const config = shipbubbleQuoteConfig();
  if (!config) return NextResponse.json({ error: 'Delivery is unavailable.' }, { status: 404 });

  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (!user || error) return NextResponse.json({ error: 'Sign in to get a delivery quote.' }, { status: error?.status === 503 ? 503 : error?.status === 403 ? 403 : 401 });

  const parsed = quoteRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !user.email) {
    return NextResponse.json({ error: 'Enter your name, a valid Nigerian mobile number, and the full Lagos delivery address.' }, { status: 400 });
  }
  const { cartId, ...recipient } = parsed.data;

  // Shares the item quote limit: each quote is several Ship Bubble calls.
  const { data: withinLimit, error: rateError } = await supabaseAdmin.rpc('consume_rate_limit', {
    p_user_id: user.id,
    p_endpoint: '/api/marketplace/delivery-quote',
    p_max_requests: 4,
    p_window_seconds: 60,
  });
  if (rateError) return NextResponse.json({ error: 'Delivery quotes are temporarily unavailable.' }, { status: 503 });
  if (!withinLimit) return NextResponse.json({ error: 'Wait a minute before requesting another quote.' }, { status: 429 });

  const parcel = await loadCartParcel(cartId, user.id);
  if (!parcel.ok) return NextResponse.json({ error: parcel.error }, { status: parcel.status });

  return deliveryQuoteResponse(config, {
    buyerId: user.id, itemId: cartQuoteKey(cartId, parcel.cartVersion), priceKobo: parcel.subtotalKobo,
    sender: parcel.sender, receiver: { ...recipient, email: user.email }, parcel: { lines: parcel.lines },
  });
}
