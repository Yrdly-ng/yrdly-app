import { NextResponse } from 'next/server';
import { shipbubbleQuoteConfig } from '@/lib/marketplace/shipbubble-quote';
import { parseShipment, validShipbubbleSignature } from '@/lib/marketplace/shipbubble-shipments';
import { syncShipment } from '@/lib/marketplace/shipbubble-tracking';

export const maxDuration = 15;

/**
 * Ship Bubble shipment events. Must answer within 15 seconds; Ship Bubble retries a failed
 * delivery every 5 minutes, 5 times. Every status change is applied idempotently.
 */
export async function POST(request: Request) {
  const config = shipbubbleQuoteConfig();
  if (!config) return new Response(null, { status: 404 });

  const body = Buffer.from(await request.arrayBuffer());
  if (body.length > 64 * 1024) return new Response(null, { status: 413 });
  if (!validShipbubbleSignature(config.key, body, request.headers.get('x-ship-signature'))) {
    return new Response(null, { status: 401 });
  }

  let event: Record<string, unknown>;
  try {
    event = JSON.parse(body.toString('utf8'));
  } catch {
    return new Response(null, { status: 400 });
  }
  const type = typeof event?.event === 'string' ? event.event : '';

  if (type.startsWith('wallet.')) {
    // Low balance or auto top-up: quotes already stop offering couriers the wallet cannot pay.
    // A low balance is logged as an error so log alerts can page someone to top up.
    const log = type === 'wallet.threshold.alert' ? console.error : console.warn;
    log(type === 'wallet.threshold.alert' ? '[ShipbubbleWebhook] Wallet balance low: top up Ship Bubble' : '[ShipbubbleWebhook] Wallet event',
      { type, amount: event.amount, reason: event.reason });
    return NextResponse.json({ ok: true });
  }
  if (!type.startsWith('shipment.')) return NextResponse.json({ ok: true });

  const shipment = parseShipment(event);
  if (!shipment) return new Response(null, { status: 400 });
  if (!shipment.status) return NextResponse.json({ ok: true });

  // not_found can mean the booking is still being saved; a retry in 5 minutes will find it.
  const result = await syncShipment(shipment);
  return result === 'failed' || result === 'not_found'
    ? new Response(null, { status: 503 })
    : NextResponse.json({ ok: true });
}
