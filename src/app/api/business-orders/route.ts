import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';

export async function GET(request: NextRequest) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const businessId = request.nextUrl.searchParams.get('businessId');
  if (!businessId) return NextResponse.json({ error: 'businessId is required' }, { status: 400 });
  const { data: business, error: businessError } = await supabaseAdmin
    .from('businesses').select('id,owner_id,name').eq('id', businessId).maybeSingle();
  if (businessError || !business) return NextResponse.json({ error: 'Business not found' }, { status: 404 });
  if (business.owner_id !== user.id) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { data: orders, error: ordersError } = await (supabaseAdmin as any)
    .from('business_orders')
    .select('id,buyer_id,seller_id,status,subtotal,total_amount,escrow_transaction_id,created_at,updated_at,business_order_items(id,product_title,product_image,quantity,unit_price,line_total)')
    .eq('business_id', businessId).eq('seller_id', user.id)
    .order('created_at', { ascending: false }).limit(100);
  if (ordersError) return NextResponse.json({ error: 'Could not load orders' }, { status: 500 });
  return NextResponse.json({ business, orders: orders || [] });
}
