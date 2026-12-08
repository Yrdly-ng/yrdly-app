import { createHmac, timingSafeEqual } from 'node:crypto';
import type { DeliveryQuote, QuoteConfig } from './shipbubble-quote';

const LABELS_URL = 'https://api.shipbubble.com/v1/shipping/labels';

/** Ship Bubble's documented shipment statuses, in the order a shipment moves through them. */
export const SHIPMENT_STATUSES = ['pending', 'confirmed', 'picked_up', 'in_transit', 'completed', 'cancelled'] as const;
export type ShipmentStatus = typeof SHIPMENT_STATUSES[number];

export function isShipmentStatus(value: unknown): value is ShipmentStatus {
  return typeof value === 'string' && (SHIPMENT_STATUSES as readonly string[]).includes(value);
}

const ORDER_ID = /^[A-Za-z0-9_-]{1,100}$/;
export const isShipmentOrderId = (value: unknown): value is string => typeof value === 'string' && ORDER_ID.test(value);

/** Only public HTTPS tracking pages are shown; the sandbox returns localhost links. */
export function safeTrackingUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password ||
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export type Shipment = {
  orderId: string;
  status: ShipmentStatus | null;
  trackingUrl: string | null;
  courierName: string | null;
  trackingCode: string | null;
  /** Codes some couriers ask for: the buyer gives the delivery PIN, the seller the pickup PIN. */
  deliveryPin: string | null;
  pickupPin: string | null;
  /** What Ship Bubble charged the wallet, when it says. */
  shippingFeeKobo: number | null;
};

const text = (value: unknown, max = 120) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

const pin = (value: unknown) =>
  (typeof value === 'string' || typeof value === 'number') && /^[A-Za-z0-9-]{1,20}$/.test(String(value)) ? String(value) : null;

export function parseShipment(raw: unknown): Shipment | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, any>;
  if (!isShipmentOrderId(value.order_id)) return null;
  const status = typeof value.status === 'string' ? value.status.trim().toLowerCase() : null;
  const fee = Number(value.payment?.shipping_fee);
  return {
    orderId: value.order_id,
    status: isShipmentStatus(status) ? status : null,
    trackingUrl: safeTrackingUrl(value.tracking_url),
    courierName: text(value.courier?.name, 80),
    trackingCode: text(value.courier?.tracking_code, 80),
    deliveryPin: pin(value.courier?.delivery_pin),
    pickupPin: pin(value.courier?.pickup_pin),
    shippingFeeKobo: Number.isFinite(fee) && fee > 0 ? Math.round(fee * 100) : null,
  };
}

/**
 * `definite` means Ship Bubble answered and refused, so nothing was booked. Otherwise the
 * outcome is unknown (timeout, server error, unreadable reply) and a shipment may exist.
 */
export class ShipbubbleBookingError extends Error {
  constructor(public readonly definite: boolean, message: string) {
    super(message);
  }
}

/** Books the courier the buyer chose and paid for. The wallet is debited on success. */
export async function bookShipment(config: QuoteConfig, quote: DeliveryQuote): Promise<Shipment> {
  let response: Response;
  try {
    response = await fetch(LABELS_URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + config.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        request_token: quote.provider.requestToken,
        service_code: quote.provider.serviceCode,
        courier_id: quote.provider.courierId,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ShipbubbleBookingError(false, 'No reply from Ship Bubble');
  }
  const envelope = await response.json().catch(() => null);
  if (response.status >= 400 && response.status < 500) {
    throw new ShipbubbleBookingError(true, text(envelope?.message, 200) ?? 'Ship Bubble refused the booking');
  }
  const shipment = response.ok && envelope?.status === 'success' ? parseShipment(envelope.data) : null;
  if (!shipment) throw new ShipbubbleBookingError(false, 'Unreadable booking reply from Ship Bubble');
  return shipment;
}

/** Current state of up to 50 shipments, by Ship Bubble order id. */
export async function getShipments(config: QuoteConfig, orderIds: string[]): Promise<Shipment[]> {
  const ids = [...new Set(orderIds)].filter(isShipmentOrderId).slice(0, 50);
  if (!ids.length) return [];
  const response = await fetch(`${LABELS_URL}/list/${ids.join(',')}`, {
    headers: { Authorization: 'Bearer ' + config.key },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  const envelope = response.ok ? await response.json().catch(() => null) : null;
  // The live API returns the list as `data`; the docs show `data.results`. Accept both.
  const results: unknown = Array.isArray(envelope?.data) ? envelope.data : envelope?.data?.results;
  if (envelope?.status !== 'success' || !Array.isArray(results)) throw new Error('Ship Bubble tracking is unavailable');
  return results.flatMap(raw => {
    const shipment = parseShipment(raw);
    return shipment && ids.includes(shipment.orderId) ? [shipment] : [];
  });
}

/** HMAC-SHA512 of the raw body with the API key. The docs do not say hex or base64, so accept either. */
export function validShipbubbleSignature(key: string, body: Buffer, signature: string | null): boolean {
  if (!signature) return false;
  const expected = createHmac('sha512', key).update(body).digest();
  const value = signature.trim();
  const given = /^[0-9a-f]{128}$/i.test(value) ? Buffer.from(value, 'hex')
    : /^[A-Za-z0-9+/]{86}==$/.test(value) ? Buffer.from(value, 'base64') : null;
  return Boolean(given && given.length === expected.length && timingSafeEqual(given, expected));
}
