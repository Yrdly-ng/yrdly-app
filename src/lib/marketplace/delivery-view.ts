/**
 * What buyers and sellers see of a courier order. The sealed quote, support notes and
 * provider references stay on the server.
 */
export type CourierDeliveryView = {
  option: 'shipbubble';
  delivery_status: string;
  courier_name: string | null;
  fee_kobo: number | null;
  tracking_url: string | null;
  booked: boolean;
  booked_at: string | null;
  status_updated_at: string | null;
};

const str = (value: unknown) => (typeof value === 'string' && value ? value : null);

export function publicDeliveryDetails(details: unknown): unknown {
  if (!details || typeof details !== 'object') return details;
  const value = details as Record<string, unknown>;
  if (value.option !== 'shipbubble') return details;
  const fee = Number(value.fee_kobo);
  const tracking = str(value.tracking_url);
  const view: CourierDeliveryView = {
    option: 'shipbubble',
    delivery_status: str(value.delivery_status) ?? 'awaiting_seller',
    courier_name: str(value.courier_name),
    fee_kobo: Number.isSafeInteger(fee) && fee > 0 ? fee : null,
    tracking_url: tracking?.startsWith('https://') ? tracking : null,
    booked: Boolean(str(value.shipment_id)),
    booked_at: str(value.booked_at),
    status_updated_at: str(value.status_updated_at),
  };
  return view;
}
