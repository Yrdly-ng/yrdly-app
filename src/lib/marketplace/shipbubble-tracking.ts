import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { NotificationService } from '@/lib/notifications/server-notification-service';
import { isShipmentStatus, type Shipment, type ShipmentStatus } from './shipbubble-shipments';

/**
 * Our delivery states, in order. A courier order starts as awaiting_seller, is claimed as
 * booking while the label is bought, then follows Ship Bubble's shipment statuses.
 * cancelled and needs_review are off the main path and only support moves an order out.
 */
const PROGRESS = ['awaiting_seller', 'booking', 'pending', 'confirmed', 'picked_up', 'in_transit', 'completed'];

/** True when `incoming` moves the delivery forward. Late or repeated events never move it back. */
export function advancesDelivery(current: unknown, incoming: ShipmentStatus): boolean {
  const from = PROGRESS.indexOf(String(current));
  if (from < 2) return false; // not booked yet, or cancelled / needs_review
  if (incoming === 'cancelled') return current !== 'completed';
  return PROGRESS.indexOf(incoming) > from;
}

const COLLECTED = new Set(['picked_up', 'in_transit', 'completed']);

export type SyncResult = 'updated' | 'unchanged' | 'not_found' | 'failed';

/** Applies a shipment's latest status to its escrow order. Safe to call repeatedly and concurrently. */
export async function syncShipment(shipment: Pick<Shipment, 'orderId' | 'status' | 'trackingUrl'>): Promise<SyncResult> {
  if (!isShipmentStatus(shipment.status)) return 'unchanged';
  const status = shipment.status;
  const table = supabaseAdmin.from('escrow_transactions');
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: tx, error } = await table.select('id,status,buyer_id,seller_id,item_id,item_type,delivery_details')
      .eq('delivery_details->>option', 'shipbubble').eq('delivery_details->>shipment_id', shipment.orderId).maybeSingle();
    if (error) return 'failed';
    if (!tx) return 'not_found';
    const details = tx.delivery_details ?? {};
    if (!advancesDelivery(details.delivery_status, status)) {
      // A newer tracking link can still arrive without a status change.
      if (shipment.trackingUrl && !details.tracking_url && details.delivery_status === status) {
        await table.update({ delivery_details: { ...details, tracking_url: shipment.trackingUrl } })
          .eq('id', tx.id).eq('delivery_details->>delivery_status', status);
      }
      return 'unchanged';
    }
    const now = new Date().toISOString();
    // "Shipped" means handed to the buyer: it starts the seller's claim window (claim route,
    // Payluk claim and auto-release all count from shipped_at), so only courier delivery sets it.
    const markShipped = status === 'completed' && tx.status === 'paid';
    const { data: updated, error: updateError } = await table.update({
      delivery_details: {
        ...details,
        delivery_status: status,
        status_updated_at: now,
        ...(shipment.trackingUrl ? { tracking_url: shipment.trackingUrl } : {}),
        ...(status === 'cancelled' ? { review_reason: 'courier_cancelled' } : {}),
      },
      updated_at: now,
      ...(markShipped ? { status: 'shipped', shipped_at: now } : {}),
    }).eq('id', tx.id).eq('status', tx.status)
      .eq('delivery_details->>shipment_id', shipment.orderId)
      .eq('delivery_details->>delivery_status', details.delivery_status)
      .select('id').maybeSingle();
    if (updateError) return 'failed';
    if (updated) {
      await notifyBuyer(tx, details.delivery_status, status);
      return 'updated';
    }
  }
  return 'failed';
}

async function notifyBuyer(
  tx: { id: string; buyer_id: string; item_id: string; item_type: string },
  previous: unknown, status: ShipmentStatus,
) {
  const firstCollected = COLLECTED.has(status) && !COLLECTED.has(String(previous));
  const message = status === 'completed'
    ? 'was delivered. Check it, then confirm receipt to release payment to the seller.'
    : status === 'cancelled'
      ? 'delivery was cancelled by the courier. YRDLY support will contact you.'
      : firstCollected ? 'was collected by the courier and is on its way.' : null;
  if (!message) return;
  try {
    const { data: item } = tx.item_type === 'catalog_item'
      ? await supabaseAdmin.from('catalog_items').select('title').eq('id', tx.item_id).maybeSingle()
      : { data: null };
    const title = item?.title ? `"${item.title}"` : 'Your order';
    await NotificationService.createNotification({
      userId: tx.buyer_id,
      type: 'item_shipped',
      relatedId: tx.id,
      relatedType: 'transaction',
      title: status === 'completed' ? 'Order delivered' : status === 'cancelled' ? 'Delivery cancelled' : 'Order on its way',
      message: `${title} ${message}`,
      data: { transactionId: tx.id, deliveryStatus: status },
    });
  } catch (error) {
    console.error('[ShipbubbleTracking] Buyer notification failed:', error);
  }
}
