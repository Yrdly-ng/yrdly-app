-- Ship Bubble delivery orders: one courier quote can fund only one live escrow order,
-- and one booked shipment can belong to only one order. A reservation abandoned before
-- payment (status cancelled) frees its quote so the buyer can retry with it.
create unique index if not exists escrow_transactions_shipbubble_quote_id
  on public.escrow_transactions ((delivery_details ->> 'quote_id'))
  where delivery_details ->> 'option' = 'shipbubble'
    and delivery_details ->> 'quote_id' is not null
    and status <> 'cancelled';

create unique index if not exists escrow_transactions_shipbubble_shipment_id
  on public.escrow_transactions ((delivery_details ->> 'shipment_id'))
  where delivery_details ->> 'option' = 'shipbubble'
    and delivery_details ->> 'shipment_id' is not null;

-- Seller dispatch, webhooks and support look up delivery orders by their state.
create index if not exists escrow_transactions_shipbubble_delivery_status
  on public.escrow_transactions ((delivery_details ->> 'delivery_status'))
  where delivery_details ->> 'option' = 'shipbubble';
