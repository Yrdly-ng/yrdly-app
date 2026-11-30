-- Enforce the authoritative listing price inside the server-only checkout reservation.
-- Never trust the amount supplied by a browser/client. Lock the listing while validating
-- so its price cannot change between validation and reservation.
CREATE OR REPLACE FUNCTION public.create_checkout_reservation(p_payload jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_price numeric;
  v_requested numeric;
BEGIN
  IF p_payload->>'item_type' NOT IN ('post','catalog_item') THEN
    RAISE EXCEPTION 'Invalid item type';
  END IF;

  v_requested := (p_payload->>'amount')::numeric;

  IF p_payload->>'item_type' = 'post' THEN
    SELECT p.price INTO v_price
    FROM public.posts p
    WHERE p.id = (p_payload->>'item_id')::uuid
      AND p.category = 'For Sale'
    FOR UPDATE;
  ELSE
    SELECT c.price INTO v_price
    FROM public.catalog_items c
    WHERE c.id = (p_payload->>'item_id')::uuid
    FOR UPDATE;
  END IF;

  IF v_price IS NULL
     OR v_price::text IN ('NaN','Infinity','-Infinity')
     OR v_price < 1200
     OR v_requested IS DISTINCT FROM v_price
     OR v_requested::text IN ('NaN','Infinity','-Infinity')
     OR round(v_requested,2) <> v_requested THEN
    RAISE EXCEPTION 'Item price must be at least NGN 1200 and match the current listing.'
      USING ERRCODE = '23514';
  END IF;

  IF p_payload->>'item_type' = 'catalog_item'
     AND NOT public.reserve_catalog_stock((p_payload->>'item_id')::uuid,1) THEN
    RAISE EXCEPTION 'Item no longer available' USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.escrow_transactions(
    item_id,buyer_id,seller_id,amount,commission,total_amount,seller_amount,status,
    payment_method,delivery_details,item_type,metadata
  )
  VALUES(
    p_payload->>'item_id',
    (p_payload->>'buyer_id')::uuid,
    (p_payload->>'seller_id')::uuid,
    v_requested,
    (p_payload->>'commission')::numeric,
    (p_payload->>'total_amount')::numeric,
    (p_payload->>'seller_amount')::numeric,
    'pending','card',p_payload->'delivery_details',p_payload->>'item_type',
    coalesce(p_payload->'metadata','{}'::jsonb)
      || jsonb_build_object('inventory_reserved',p_payload->>'item_type' = 'catalog_item')
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_checkout_reservation(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_checkout_reservation(jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
