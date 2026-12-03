import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { MARKETPLACE_CONSTANTS } from '@/lib/shared/constants';

export async function GET(request: NextRequest) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const businessId = request.nextUrl.searchParams.get('businessId');
  if (!businessId) return NextResponse.json({ error: 'businessId is required' }, { status: 400 });

  const { data: cart, error: cartError } = await (supabaseAdmin as any)
    .from('business_carts').select('id,business_id,buyer_id,updated_at,cart_version')
    .eq('buyer_id', user.id).eq('business_id', businessId).maybeSingle();
  if (cartError) return NextResponse.json({ error: 'Could not load cart' }, { status: 500 });
  if (!cart) return NextResponse.json({ cart: null, items: [] });

  const { data: items, error: itemsError } = await (supabaseAdmin as any)
    .from('business_cart_items')
    .select('id,quantity,catalog_item_id,catalog_items(id,business_id,title,description,price,images,in_stock,quantity,inventory_count,moderation_status)')
    .eq('cart_id', cart.id).order('created_at', { ascending: true });
  if (itemsError) return NextResponse.json({ error: 'Could not load cart items' }, { status: 500 });
  return NextResponse.json({ cart, items: items || [] });
}

export async function POST(request: NextRequest) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await request.json();
    const { businessId, itemId, action = 'add' } = body || {};
    const quantity = Number(body?.quantity ?? 1);
    if (!businessId || !itemId || !['add', 'set', 'remove'].includes(action)) {
      return NextResponse.json({ error: 'Invalid cart request' }, { status: 400 });
    }
    const { data: business, error: businessError } = await supabaseAdmin
      .from('businesses').select('id,owner_id,is_active,moderation_status,is_flagged')
      .eq('id', businessId).maybeSingle();
    if (businessError || !business) return NextResponse.json({ error: 'Business unavailable' }, { status: 404 });
    if (action !== 'remove' && (!business.is_active || business.moderation_status !== 'approved' || business.is_flagged)) {
      return NextResponse.json({ error: 'Business unavailable' }, { status: 404 });
    }
    if (action !== 'remove' && business.owner_id === user.id) {
      return NextResponse.json({ error: 'You cannot add products from your own business' }, { status: 403 });
    }

    const { data: cart, error: cartError } = action === 'remove'
      ? await (supabaseAdmin as any).from('business_carts').select('id')
          .eq('buyer_id', user.id).eq('business_id', businessId).maybeSingle()
      : await (supabaseAdmin as any).from('business_carts')
          .upsert({ buyer_id: user.id, business_id: businessId }, { onConflict: 'buyer_id,business_id' })
          .select('id').single();
    if (cartError) throw cartError;
    if (!cart) return GET(new NextRequest(new URL(`/api/business-cart?businessId=${encodeURIComponent(businessId)}`, request.url), {
      headers: { authorization: request.headers.get('authorization') || '' },
    }));

    const { data: existing, error: existingError } = await (supabaseAdmin as any).from('business_cart_items')
      .select('id,quantity').eq('cart_id', cart.id).eq('catalog_item_id', itemId).maybeSingle();
    if (existingError) throw existingError;

    if (action === 'remove') {
      if (existing) {
        const { error: deleteError } = await (supabaseAdmin as any).from('business_cart_items').delete().eq('id', existing.id);
        if (deleteError) throw deleteError;
      }
    } else {
      const { data: product, error: productError } = await supabaseAdmin
        .from('catalog_items').select('id,business_id,price,in_stock,quantity,inventory_count,moderation_status')
        .eq('id', itemId).eq('business_id', businessId).maybeSingle();
      if (productError || !product || product.moderation_status !== 'approved') {
        return NextResponse.json({ error: 'Product unavailable' }, { status: 404 });
      }
      if (Number(product.price) < MARKETPLACE_CONSTANTS.MIN_PRICE) {
        return NextResponse.json({ error: `Products must be at least ₦${MARKETPLACE_CONSTANTS.MIN_PRICE.toLocaleString()} to use escrow checkout.` }, { status: 409 });
      }
      const nextQuantity = action === 'add' ? Number(existing?.quantity || 0) + quantity : quantity;
      const stock = Number(product.quantity ?? product.inventory_count ?? (product.in_stock ? 1 : 0));
      const increasing = nextQuantity > Number(existing?.quantity || 0);
      if (!Number.isInteger(nextQuantity) || nextQuantity < 1 || nextQuantity > 99 ||
          (increasing && (nextQuantity > stock || !product.in_stock))) {
        return NextResponse.json({ error: 'Requested quantity is not available' }, { status: 409 });
      }
      const { error: saveError } = await (supabaseAdmin as any).from('business_cart_items').upsert(
        { cart_id: cart.id, catalog_item_id: itemId, quantity: nextQuantity },
        { onConflict: 'cart_id,catalog_item_id' }
      );
      if (saveError) throw saveError;
    }
    await (supabaseAdmin as any).from('business_carts').update({ updated_at: new Date().toISOString(), cart_version: randomUUID() }).eq('id', cart.id);
    return GET(new NextRequest(new URL(`/api/business-cart?businessId=${encodeURIComponent(businessId)}`, request.url), {
      headers: { authorization: request.headers.get('authorization') || '' },
    }));
  } catch (e) {
    console.error('[BusinessCart] update failed', e);
    return NextResponse.json({ error: 'Could not update your cart' }, { status: 500 });
  }
}
