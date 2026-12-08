import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import {
  DELIVERY_QUOTE_TTL_MS,
  getShipbubblePickupOptions,
  getShipbubbleWalletKobo,
  sealDeliveryQuote,
  ShipbubbleQuoteError,
  shipbubbleQuoteConfig,
} from '@/lib/marketplace/shipbubble-quote';
import { isPackageSize } from '@/lib/marketplace/package-sizes';

const quoteRequest = z.object({
  itemId: z.string().uuid(),
  name: z.string().trim().min(3).max(100),
  phone: z.string().trim().regex(/^(?:\+234|0)[789][01]\d{8}$/),
  address: z.string().trim().min(12).max(300),
});

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
  const config = shipbubbleQuoteConfig();
  if (!config) return NextResponse.json({ error: 'Delivery is unavailable.' }, { status: 404 });

  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (!user || error) return NextResponse.json({ error: 'Sign in to get a delivery quote.' }, { status: error?.status === 503 ? 503 : error?.status === 403 ? 403 : 401 });

  const parsed = quoteRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !user.email) {
    return NextResponse.json({ error: 'Enter your name, a valid Nigerian mobile number, and the full Lagos delivery address.' }, { status: 400 });
  }
  const { itemId, ...recipient } = parsed.data;

  const { data: withinLimit, error: rateError } = await supabaseAdmin.rpc('consume_rate_limit', {
    p_user_id: user.id,
    p_endpoint: '/api/marketplace/delivery-quote',
    p_max_requests: 4,
    p_window_seconds: 60,
  });
  if (rateError) return NextResponse.json({ error: 'Delivery quotes are temporarily unavailable.' }, { status: 503 });
  if (!withinLimit) return NextResponse.json({ error: 'Wait a minute before requesting another quote.' }, { status: 429 });

  const { data: item, error: itemError } = await supabaseAdmin.from('catalog_items')
    .select('title, price, category, in_stock, moderation_status, delivery_package_size, businesses!inner(owner_id, name, phone, email, location, is_active)')
    .eq('id', itemId).maybeSingle();
  if (itemError) return NextResponse.json({ error: 'Delivery quotes are temporarily unavailable.' }, { status: 503 });
  const business = Array.isArray(item?.businesses) ? item.businesses[0] : item?.businesses;
  if (!item || !business || !item.in_stock || item.moderation_status !== 'approved' || !business.is_active ||
    business.owner_id === user.id || !Number.isFinite(Number(item.price)) || Number(item.price) <= 0) {
    return NextResponse.json({ error: 'This product is unavailable for delivery.' }, { status: 404 });
  }

  if (!isPackageSize(item.delivery_package_size)) {
    return NextResponse.json({ error: 'This item is not available for delivery yet.' }, { status: 422 });
  }
  const size = item.delivery_package_size;

  const sellerAddress = typeof business.location?.address === 'string' ? business.location.address : '';
  if (!business.phone || !business.email || !sellerAddress) {
    return NextResponse.json({ error: 'This seller cannot offer delivery yet.' }, { status: 422 });
  }
  const sender = { name: business.name, email: business.email, phone: business.phone, address: sellerAddress };

  try {
    const receiver = { ...recipient, email: user.email };
    const [options, walletKobo] = await Promise.all([
      getShipbubblePickupOptions(config, sender, receiver,
        { name: item.title, price: Number(item.price), size, category: item.category }),
      getShipbubbleWalletKobo(config),
    ]);
    // Only offer couriers the shipping wallet can pay for now, keeping the configured reserve.
    const affordable = options.filter(option => option.feeKobo + config.walletReserveKobo <= walletKobo);
    if (!options.length) {
      return NextResponse.json({ error: 'No courier can collect from this seller to your address.' }, { status: 422 });
    }
    if (!affordable.length) {
      return NextResponse.json({ error: 'Delivery is temporarily unavailable.' }, { status: 503 });
    }
    const expiresAt = Date.now() + DELIVERY_QUOTE_TTL_MS;
    const priceKobo = Math.round(Number(item.price) * 100);
    return NextResponse.json({
      expiresAt,
      options: affordable.map(({ provider, ...option }) => ({
        ...option,
        token: sealDeliveryQuote(config, {
          buyerId: user.id, itemId, priceKobo, feeKobo: option.feeKobo,
          courierName: option.courierName, expiresAt, provider, recipient: receiver,
        }),
      })),
    }, { headers: noStore });
  } catch (error) {
    if (error instanceof ShipbubbleQuoteError && error.reason === 'invalid_address') {
      return NextResponse.json({ error: 'Enter a verifiable Lagos delivery address.' }, { status: 422 });
    }
    if (error instanceof ShipbubbleQuoteError && error.reason === 'seller_address') {
      return NextResponse.json({ error: 'This seller cannot offer delivery yet.' }, { status: 422 });
    }
    return NextResponse.json({ error: 'Delivery quotes are temporarily unavailable.' }, { status: 503 });
  }
}
