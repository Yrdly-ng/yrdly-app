import { NextRequest, NextResponse } from 'next/server';
import { publicDeliveryDetails } from '@/lib/marketplace/delivery-view';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: transactionId } = await params;

    const { data:{ user },error:authError } = await getAuthenticatedUser(request);
    if (authError || !user) return NextResponse.json({ error:'Invalid session' },{ status:authError?.status === 403 ? 403 : authError?.status === 503 ? 503 : 401 });

    // Fetch transaction with admin client to bypass RLS
    const { data: transaction, error: txError } = await supabaseAdmin
      .from('escrow_transactions')
      .select('*, disputes:disputes!disputes_transaction_id_fkey(refund_amount, status, resolved_at, created_at)')
      .eq('id', transactionId)
      .single();

    if (txError || !transaction) {
      console.error(`[TransactionAPI] Transaction not found: ${transactionId}`, txError);
      return NextResponse.json(
        { error: 'Transaction not found' },
        { status: 404 }
      );
    }

    // Verify user is either buyer or seller
    if (user.id !== transaction.buyer_id && user.id !== transaction.seller_id) {
      console.warn(`[TransactionAPI] User ${user.id} unauthorized to view transaction ${transactionId}`);
      return NextResponse.json(
        { error: 'Unauthorized to view this transaction' },
        { status: 403 }
      );
    }

    // Fetch related user data
    const { data: buyer } = await supabaseAdmin
      .from('users')
      .select('id, name, avatar_url')
      .eq('id', transaction.buyer_id)
      .single();

    const { data: seller } = await supabaseAdmin
      .from('users')
      .select('id, name, avatar_url')
      .eq('id', transaction.seller_id)
      .single();

    // Fetch related item data (check catalog_items first, then posts)
    let itemData: any = null;
    if (transaction.item_id) {
      const { data: catItem } = await supabaseAdmin
        .from('catalog_items')
        .select('id, title, description, images, price')
        .eq('id', transaction.item_id)
        .maybeSingle();

      if (catItem) {
        const imgs = Array.isArray(catItem.images)
          ? catItem.images
          : typeof catItem.images === 'string'
          ? [catItem.images]
          : [];
        itemData = {
          id: catItem.id,
          title: catItem.title || 'Item',
          description: catItem.description,
          image_urls: imgs,
          images: imgs,
          price: catItem.price,
        };
      } else {
        const { data: postItem } = await supabaseAdmin
          .from('posts')
          .select('id, title, text, description, image_urls, image_url, price')
          .eq('id', transaction.item_id)
          .maybeSingle();

        if (postItem) {
          const imgs = Array.isArray(postItem.image_urls)
            ? postItem.image_urls
            : postItem.image_url
            ? [postItem.image_url]
            : [];
          itemData = {
            id: postItem.id,
            title: postItem.title || postItem.text || 'Item',
            description: postItem.description,
            image_urls: imgs,
            images: imgs,
            price: postItem.price,
          };
        }
      }
    }

    let orderItems: any[] = [];
    if (transaction.item_type === 'business_order') {
      const { data: lines, error: linesError } = await (supabaseAdmin as any)
        .from('business_order_items')
        .select('id,catalog_item_id,product_title,product_description,product_image,quantity,unit_price,line_total')
        .eq('order_id', transaction.item_id)
        .order('created_at', { ascending: true });
      if (linesError) throw linesError;
      orderItems = lines || [];
      const { data: order } = await (supabaseAdmin as any)
        .from('business_orders').select('business_id').eq('id', transaction.item_id).maybeSingle();
      const { data: business } = order
        ? await supabaseAdmin.from('businesses').select('name').eq('id', order.business_id).maybeSingle()
        : { data: null };
      itemData = {
        id: transaction.item_id,
        title: business?.name ? `Order from ${business.name}` : 'Business order',
        price: transaction.amount,
        image_urls: orderItems.map((line) => line.product_image).filter(Boolean),
        order_items: orderItems,
      };
    }

    const disputesList = Array.isArray(transaction.disputes) ? transaction.disputes : [];
    const resolvedDispute = disputesList
      .filter((d: any) => d.status === 'resolved' && Number(d.refund_amount) > 0)
      .sort((a: any, b: any) => new Date(b.resolved_at || b.created_at || 0).getTime() - new Date(a.resolved_at || a.created_at || 0).getTime())[0];
    const refundAmount = resolvedDispute ? Number(resolvedDispute.refund_amount) : null;

    console.log(`[TransactionAPI] Successfully fetched transaction ${transactionId} for user ${user.id}`);

    return NextResponse.json({
      ...transaction,
      delivery_details: publicDeliveryDetails(transaction.delivery_details),
      refund_amount: refundAmount,
      buyer: buyer || { id: transaction.buyer_id, name: 'Unknown', email: '' },
      seller: seller || { id: transaction.seller_id, name: 'Unknown', email: '' },
      item: itemData || { id: transaction.item_id, title: 'Item', price: transaction.amount || 0 },
      order_items: orderItems,
    });
  } catch (error) {
    console.error('[TransactionAPI] Error fetching transaction:', error);
    return NextResponse.json(
      { error: 'Failed to fetch transaction details' },
      { status: 500 }
    );
  }
}
