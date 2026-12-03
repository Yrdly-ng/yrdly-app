-- Multi-item business catalogue checkout lifecycle.
-- This migration is additive and preserves the existing post/catalog_item checkout contract.
BEGIN;

ALTER TABLE public.business_carts
  ADD COLUMN IF NOT EXISTS cart_version uuid NOT NULL DEFAULT gen_random_uuid();

CREATE OR REPLACE FUNCTION public.create_business_order_reservation(
  p_cart_id uuid,
  p_buyer_id uuid,
  p_delivery_details jsonb DEFAULT '{}'::jsonb,
  p_commission_rate numeric DEFAULT 0.05
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_cart public.business_carts%ROWTYPE;
  v_business public.businesses%ROWTYPE;
  v_item record;
  v_order_id uuid;
  v_tx_id uuid;
  v_subtotal numeric(12,2) := 0;
  v_commission numeric(12,2);
  v_count integer := 0;
  v_cart_count integer := 0;
  v_quantity integer;
  v_unit_price numeric(12,2);
  v_line_total numeric(12,2);
BEGIN
  IF p_buyer_id IS NULL OR p_cart_id IS NULL THEN
    RAISE EXCEPTION 'Cart and buyer are required' USING ERRCODE = '22023';
  END IF;
  IF p_commission_rate IS NULL OR p_commission_rate < 0 OR p_commission_rate > 0.5 THEN
    RAISE EXCEPTION 'Invalid commission rate' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_cart
    FROM public.business_carts
   WHERE id = p_cart_id AND buyer_id = p_buyer_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cart not found' USING ERRCODE = 'P0002'; END IF;

  SELECT b.* INTO v_business
    FROM public.businesses b
   WHERE b.id = v_cart.business_id
     AND b.is_active = true
     AND b.moderation_status = 'approved'
     AND b.is_flagged = false
   FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Business unavailable' USING ERRCODE = '23514'; END IF;
  IF v_business.owner_id = p_buyer_id THEN
    RAISE EXCEPTION 'You cannot buy from your own business' USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO v_cart_count FROM public.business_cart_items WHERE cart_id = v_cart.id;
  IF v_cart_count = 0 THEN
    RAISE EXCEPTION 'Your cart is empty' USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.business_orders(
    business_id, buyer_id, seller_id, status, currency, subtotal,
    delivery_fee, total_amount, delivery_details, metadata
  ) VALUES (
    v_business.id, p_buyer_id, v_business.owner_id, 'pending', 'NGN',
    0, 0, 0, coalesce(p_delivery_details, '{}'::jsonb),
    jsonb_build_object('source', 'business_cart_v1', 'inventory_reserved', false)
  ) RETURNING id INTO v_order_id;

  -- Lock catalogue rows in stable ID order to avoid deadlocks between carts.
  FOR v_item IN
    SELECT ci.id, ci.title, ci.description, ci.images, ci.price,
           ci.in_stock, ci.quantity, ci.inventory_count, ci.moderation_status,
           b.id AS business_id
      FROM public.business_cart_items c
      JOIN public.catalog_items ci ON ci.id = c.catalog_item_id
      JOIN public.businesses b ON b.id = ci.business_id
     WHERE c.cart_id = v_cart.id
       AND b.id = v_business.id
       AND ci.moderation_status = 'approved'
     ORDER BY ci.id
     FOR UPDATE OF ci
  LOOP
    SELECT c.quantity INTO v_quantity
      FROM public.business_cart_items c
     WHERE c.cart_id = v_cart.id AND c.catalog_item_id = v_item.id;
    v_unit_price := round(v_item.price::numeric, 2);
    IF v_unit_price < 1200 OR v_unit_price::text IN ('NaN','Infinity','-Infinity') THEN
      RAISE EXCEPTION 'A cart item has an invalid or unavailable price' USING ERRCODE = '23514';
    END IF;
    IF NOT public.reserve_catalog_stock(v_item.id, v_quantity) THEN
      RAISE EXCEPTION 'Insufficient stock for %', v_item.title USING ERRCODE = '23514';
    END IF;
    v_line_total := round(v_unit_price * v_quantity, 2);
    v_subtotal := v_subtotal + v_line_total;
    v_count := v_count + 1;

    INSERT INTO public.business_order_items(
      order_id, catalog_item_id, product_title, product_description,
      product_image, quantity, unit_price, line_total
    ) VALUES (
      v_order_id, v_item.id, v_item.title, v_item.description,
      v_item.images[1], v_quantity, v_unit_price, v_line_total
    );
  END LOOP;

  IF v_count = 0 OR v_count <> v_cart_count THEN
    RAISE EXCEPTION 'One or more cart products are no longer eligible. Review your cart and retry.' USING ERRCODE = '23514';
  END IF;

  v_commission := round(v_subtotal * p_commission_rate, 2);
  UPDATE public.business_orders
     SET subtotal = v_subtotal, total_amount = v_subtotal,
         metadata = metadata || jsonb_build_object('inventory_reserved', true),
         updated_at = now()
   WHERE id = v_order_id;

  INSERT INTO public.escrow_transactions(
    item_id, buyer_id, seller_id, amount, commission, total_amount,
    seller_amount, status, payment_method, delivery_details, item_type, metadata
  ) VALUES (
    v_order_id::text, p_buyer_id, v_business.owner_id, v_subtotal,
    v_commission, v_subtotal, v_subtotal, 'pending', 'card',
    coalesce(p_delivery_details, '{}'::jsonb), 'business_order',
    jsonb_build_object(
      'payluk_fee_mode', 'native_commission_v1',
      'inventory_reserved', true,
      'business_order_id', v_order_id,
      'business_id', v_business.id,
      'cart_id', v_cart.id,
      'cart_version', v_cart.cart_version
    )
  ) RETURNING id INTO v_tx_id;

  UPDATE public.business_orders SET escrow_transaction_id = v_tx_id, updated_at = now()
   WHERE id = v_order_id;

  DELETE FROM public.business_cart_items WHERE cart_id = v_cart.id;
  UPDATE public.business_carts SET updated_at = now() WHERE id = v_cart.id;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'transaction_id', v_tx_id,
    'business_id', v_business.id,
    'seller_id', v_business.owner_id,
    'subtotal', v_subtotal,
    'commission', v_commission,
    'total_amount', v_subtotal,
    'item_count', v_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_business_order_reservation(uuid, uuid, jsonb, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_business_order_reservation(uuid, uuid, jsonb, numeric) TO service_role;

CREATE OR REPLACE FUNCTION public.apply_escrow_payment(
  p_transaction_id uuid,
  p_provider text,
  p_reference text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  tx public.escrow_transactions%ROWTYPE;
BEGIN
  SELECT * INTO tx FROM public.escrow_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown transaction'; END IF;
  IF tx.status IN ('paid','shipped','delivered','completed') THEN RETURN 'replay'; END IF;
  IF tx.status NOT IN ('pending','creating_escrow','reconciling') THEN
    INSERT INTO public.payment_reconciliation_flags(provider,reference,transaction_id,reason)
    VALUES(p_provider,p_reference,tx.id,'late_success') ON CONFLICT DO NOTHING;
    RETURN 'review';
  END IF;

  IF tx.item_type = 'business_order' THEN
    IF coalesce(tx.metadata->>'inventory_reserved','false') <> 'true' THEN
      INSERT INTO public.payment_reconciliation_flags(provider,reference,transaction_id,reason)
      VALUES(p_provider,p_reference,tx.id,'business_order_inventory_not_reserved') ON CONFLICT DO NOTHING;
      UPDATE public.escrow_transactions SET status = 'reconciling', updated_at = now() WHERE id = tx.id;
      RETURN 'review';
    END IF;
    UPDATE public.business_orders
       SET status = 'paid', updated_at = now()
     WHERE id = tx.item_id::uuid
       AND escrow_transaction_id = tx.id
       AND status = 'pending';
    IF NOT FOUND THEN
      INSERT INTO public.payment_reconciliation_flags(provider,reference,transaction_id,reason)
      VALUES(p_provider,p_reference,tx.id,'business_order_state_mismatch') ON CONFLICT DO NOTHING;
      UPDATE public.escrow_transactions SET status = 'reconciling', updated_at = now() WHERE id = tx.id;
      RETURN 'review';
    END IF;
  ELSIF tx.item_type = 'catalog_item' AND coalesce(tx.metadata->>'inventory_reserved','false') <> 'true' THEN
    IF NOT public.reserve_catalog_stock(tx.item_id::uuid,1) THEN
      INSERT INTO public.payment_reconciliation_flags(provider,reference,transaction_id,reason)
      VALUES(p_provider,p_reference,tx.id,'paid_without_stock') ON CONFLICT DO NOTHING;
      UPDATE public.escrow_transactions SET status = 'reconciling',updated_at = now() WHERE id = tx.id;
      RETURN 'review';
    END IF;
    tx.metadata := coalesce(tx.metadata,'{}'::jsonb) || '{"inventory_reserved":true}'::jsonb;
  END IF;

  UPDATE public.escrow_transactions SET status = 'paid', payment_provider = p_provider,
    payment_reference = p_reference, paid_at = now(), updated_at = now(), metadata = tx.metadata
   WHERE id = tx.id;

  IF coalesce(tx.item_type,'post') = 'post' THEN
    UPDATE public.posts SET is_sold = true,sold_to_user_id = tx.buyer_id,sold_at = now(),transaction_id = tx.id,updated_at = now()
     WHERE id::text = tx.item_id AND (is_sold = false OR transaction_id = tx.id);
    IF NOT FOUND THEN RAISE EXCEPTION 'Listing changed before payment'; END IF;
  END IF;
  RETURN 'applied';
END;
$function$;

CREATE OR REPLACE FUNCTION public.apply_escrow_refund(
  p_transaction_id uuid,
  p_provider_reference text,
  p_refund_amount numeric
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  tx public.escrow_transactions%ROWTYPE;
  line record;
BEGIN
  SELECT * INTO tx FROM public.escrow_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown transaction'; END IF;
  IF tx.status = 'cancelled' THEN RETURN false; END IF;
  IF tx.status = 'completed' THEN
    INSERT INTO public.payment_reconciliation_flags(provider,reference,transaction_id,reason)
    VALUES ('payluk',p_provider_reference,tx.id,'refund_after_completion') ON CONFLICT DO NOTHING;
    RETURN false;
  END IF;
  IF p_refund_amount IS NULL OR p_refund_amount < 0 OR p_refund_amount > tx.amount THEN
    RAISE EXCEPTION 'Invalid refund amount';
  END IF;
  IF p_refund_amount <> tx.amount THEN
    INSERT INTO public.payment_reconciliation_flags(provider,reference,transaction_id,reason)
    VALUES('payluk',p_provider_reference,tx.id,'partial_refund_requires_resolution') ON CONFLICT DO NOTHING;
    RETURN false;
  END IF;

  UPDATE public.escrow_transactions SET status = 'cancelled',
    metadata = CASE WHEN item_type = 'business_order'
      THEN coalesce(metadata,'{}'::jsonb) || '{"inventory_reserved":false}'::jsonb
      ELSE metadata END,
    updated_at = now()
   WHERE id = tx.id;
  UPDATE public.disputes SET refund_amount = p_refund_amount, status = 'resolved', resolution = 'refund',
    resolved_at = now(), updated_at = now() WHERE transaction_id = tx.id;
  IF NOT FOUND THEN
    INSERT INTO public.disputes(transaction_id,opened_by,dispute_reason,status,resolution,refund_amount,resolved_at)
    VALUES(tx.id,tx.buyer_id,'Provider refund','resolved','refund',p_refund_amount,now());
  END IF;

  IF tx.item_type = 'ticket' OR tx.metadata ? 'event_id' THEN
    UPDATE public.tickets SET status = 'REFUNDED', refund_status = 'processed', updated_at = now()
     WHERE payment_tx_ref = tx.id::text OR payment_provider_ref = p_provider_reference;
  ELSIF tx.item_type = 'catalog_item' THEN
    IF tx.metadata->>'inventory_reserved' = 'true' THEN
      PERFORM public.release_catalog_stock(tx.item_id::uuid,1);
    ELSE
      INSERT INTO public.payment_reconciliation_flags(provider,reference,transaction_id,reason)
      VALUES('payluk',p_provider_reference,tx.id,'legacy_stock_refund') ON CONFLICT DO NOTHING;
    END IF;
  ELSIF tx.item_type = 'business_order' THEN
    IF tx.metadata->>'inventory_reserved' = 'true' THEN
      FOR line IN
        SELECT catalog_item_id, quantity
          FROM public.business_order_items
         WHERE order_id = tx.item_id::uuid AND catalog_item_id IS NOT NULL
      LOOP
        PERFORM public.release_catalog_stock(line.catalog_item_id, line.quantity);
      END LOOP;
    ELSE
      INSERT INTO public.payment_reconciliation_flags(provider,reference,transaction_id,reason)
      VALUES('payluk',p_provider_reference,tx.id,'business_order_refund_inventory_state_unknown') ON CONFLICT DO NOTHING;
    END IF;
    UPDATE public.business_orders SET status = 'cancelled', updated_at = now()
     WHERE id = tx.item_id::uuid;
  ELSE
    UPDATE public.posts SET is_sold = false,sold_to_user_id = NULL,sold_at = NULL,transaction_id = NULL
     WHERE id::text = tx.item_id AND transaction_id = tx.id;
  END IF;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.abandon_checkout_reservation(p_transaction_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  tx public.escrow_transactions%ROWTYPE;
  line record;
BEGIN
  SELECT * INTO tx FROM public.escrow_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND OR tx.status NOT IN ('pending','creating_escrow') OR tx.payluk_escrow_id IS NOT NULL THEN RETURN; END IF;

  IF tx.item_type = 'catalog_item' AND tx.metadata->>'inventory_reserved' = 'true' THEN
    PERFORM public.release_catalog_stock(tx.item_id::uuid,1);
  ELSIF tx.item_type = 'business_order' AND tx.metadata->>'inventory_reserved' = 'true' THEN
    FOR line IN
      SELECT catalog_item_id, quantity
        FROM public.business_order_items
       WHERE order_id = tx.item_id::uuid AND catalog_item_id IS NOT NULL
    LOOP
      PERFORM public.release_catalog_stock(line.catalog_item_id, line.quantity);
    END LOOP;
    IF tx.metadata ? 'cart_id' THEN
      INSERT INTO public.business_cart_items(cart_id, catalog_item_id, quantity)
      SELECT (tx.metadata->>'cart_id')::uuid, catalog_item_id, quantity
        FROM public.business_order_items
       WHERE order_id = tx.item_id::uuid AND catalog_item_id IS NOT NULL
      ON CONFLICT (cart_id, catalog_item_id)
      DO UPDATE SET quantity = LEAST(99, public.business_cart_items.quantity + EXCLUDED.quantity),
                    updated_at = now();
    END IF;
    UPDATE public.business_orders SET status = 'cancelled', updated_at = now()
     WHERE id = tx.item_id::uuid AND status = 'pending';
  END IF;

  UPDATE public.escrow_transactions
     SET status = 'cancelled',
         metadata = coalesce(metadata,'{}'::jsonb) || '{"inventory_reserved":false}'::jsonb,
         updated_at = now()
   WHERE id = tx.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.expire_checkout_reservation(
  p_transaction_id uuid,
  p_expected_escrow_id text,
  p_expected_token text,
  p_provider_invalidated boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  tx public.escrow_transactions%ROWTYPE;
  lifetime interval;
  line record;
BEGIN
  SELECT * INTO tx FROM public.escrow_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND OR tx.item_type NOT IN ('post','catalog_item','business_order')
     OR tx.status NOT IN ('pending','creating_escrow','reconciling')
     OR tx.payluk_escrow_id IS DISTINCT FROM p_expected_escrow_id
     OR tx.payluk_tx_ref IS DISTINCT FROM p_expected_token THEN
    RETURN false;
  END IF;

  IF tx.payluk_escrow_id IS NOT NULL OR tx.payluk_tx_ref IS NOT NULL THEN
    IF tx.payluk_escrow_id IS NULL OR tx.payluk_tx_ref IS NULL
       OR p_provider_invalidated IS DISTINCT FROM true THEN RETURN false; END IF;
    lifetime := interval '2 hours';
  ELSE
    IF tx.status <> 'pending' THEN RETURN false; END IF;
    lifetime := interval '10 minutes';
  END IF;
  IF tx.created_at > now() - lifetime THEN RETURN false; END IF;

  IF tx.metadata->>'inventory_reserved' = 'true' THEN
    IF tx.item_type = 'catalog_item' THEN
      PERFORM public.release_catalog_stock(tx.item_id::uuid,1);
    ELSIF tx.item_type = 'business_order' THEN
      FOR line IN
        SELECT catalog_item_id, quantity
          FROM public.business_order_items
         WHERE order_id = tx.item_id::uuid AND catalog_item_id IS NOT NULL
      LOOP
        PERFORM public.release_catalog_stock(line.catalog_item_id, line.quantity);
      END LOOP;
      IF tx.metadata ? 'cart_id' THEN
        INSERT INTO public.business_cart_items(cart_id, catalog_item_id, quantity)
        SELECT (tx.metadata->>'cart_id')::uuid, catalog_item_id, quantity
          FROM public.business_order_items
         WHERE order_id = tx.item_id::uuid AND catalog_item_id IS NOT NULL
        ON CONFLICT (cart_id, catalog_item_id)
        DO UPDATE SET quantity = LEAST(99, public.business_cart_items.quantity + EXCLUDED.quantity),
                      updated_at = now();
      END IF;
      UPDATE public.business_orders SET status = 'cancelled', updated_at = now()
       WHERE id = tx.item_id::uuid AND status = 'pending';
    END IF;
  END IF;

  UPDATE public.escrow_transactions
     SET status = 'cancelled',
         metadata = coalesce(metadata,'{}'::jsonb)
           || jsonb_build_object('inventory_reserved',false,'expired_at',now()),
         updated_at = now()
   WHERE id = tx.id;
  RETURN true;
END;
$function$;


CREATE OR REPLACE FUNCTION public.expire_stale_checkout_reservations(p_ttl_minutes integer DEFAULT 10)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE tx public.escrow_transactions%ROWTYPE; cnt integer := 0;
BEGIN
  IF p_ttl_minutes IS DISTINCT FROM 10 THEN
    RAISE EXCEPTION 'Checkout reservations expire after exactly 10 minutes';
  END IF;
  FOR tx IN
    SELECT * FROM public.escrow_transactions
     WHERE item_type IN ('post','catalog_item','business_order')
       AND status = 'pending'
       AND payluk_escrow_id IS NULL AND payluk_tx_ref IS NULL
       AND created_at <= now() - interval '10 minutes'
     FOR UPDATE SKIP LOCKED
  LOOP
    IF public.expire_checkout_reservation(tx.id, NULL, NULL, false) THEN
      cnt := cnt + 1;
    END IF;
  END LOOP;
  RETURN cnt;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_business_order_escrow_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NEW.item_type = 'business_order' AND NEW.item_id IS NOT NULL
     AND NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE public.business_orders
       SET status = CASE
         WHEN NEW.status::text IN ('paid','processing','shipped','delivered','completed','disputed','cancelled','reconciling')
           THEN NEW.status::text
         ELSE status
       END,
       updated_at = now()
     WHERE id = NEW.item_id::uuid;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS sync_business_order_escrow_status ON public.escrow_transactions;
CREATE TRIGGER sync_business_order_escrow_status
AFTER UPDATE OF status ON public.escrow_transactions
FOR EACH ROW
EXECUTE FUNCTION public.sync_business_order_escrow_status();

REVOKE ALL ON FUNCTION public.sync_business_order_escrow_status() FROM PUBLIC, anon, authenticated;

-- Checkout lifecycle functions are service-role only. In particular, clients
-- must never be able to expire another buyer's escrow reservation or restore
-- inventory by calling the SECURITY DEFINER expiry RPC directly.
REVOKE ALL ON FUNCTION public.create_business_order_reservation(uuid, uuid, jsonb, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_escrow_payment(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_escrow_refund(uuid, text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.abandon_checkout_reservation(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_checkout_reservation(uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_stale_checkout_reservations(integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_business_order_reservation(uuid, uuid, jsonb, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_escrow_payment(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_escrow_refund(uuid, text, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.abandon_checkout_reservation(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_checkout_reservation(uuid, text, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_stale_checkout_reservations(integer) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
