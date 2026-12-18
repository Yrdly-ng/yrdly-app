-- Bookings for services with payment options (deposit, full payment or escrow) move to the
-- staged 50/50 flow when the business accepts them. If staged checkout is switched off in the
-- app (PAYLUK_STAGED_BOOKINGS_ENABLED and its PAYLUK_STAGED_* checks), those bookings could never
-- be paid, so they could never be completed or reviewed.
--
-- This adds one database switch for online booking payments. It starts on, which keeps today's
-- behaviour (production has staged booking payments on). Turn it off in the same release that
-- turns staged checkout off: accepting such a booking then keeps it on the legacy flow and
-- confirming it no longer requires a payment, so the customer pays the business directly, as for
-- services without payment options. Existing reservations and payments keep their contract.
--
--   UPDATE private.booking_payment_settings SET online_payments_enabled = false, updated_at = now();

CREATE TABLE IF NOT EXISTS private.booking_payment_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  online_payments_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO private.booking_payment_settings (singleton, online_payments_enabled)
VALUES (true, true)
ON CONFLICT (singleton) DO NOTHING;
REVOKE ALL ON TABLE private.booking_payment_settings FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.booking_online_payments_enabled()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT online_payments_enabled FROM private.booking_payment_settings WHERE singleton), true)
$$;
REVOKE ALL ON FUNCTION private.booking_online_payments_enabled() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.guard_booking_acceptance_price()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE service public.service_offerings; quote public.quote_requests; price numeric;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status='confirmed' OR NEW.agreed_price IS NOT NULL OR NEW.accepted_at IS NOT NULL OR NEW.accepted_by IS NOT NULL OR NEW.payment_flow<>'legacy' THEN
   RAISE EXCEPTION 'Create a booking request before provider acceptance'; END IF;
  RETURN NEW;
 END IF;
 IF (NEW.agreed_price,NEW.accepted_at,NEW.accepted_by,NEW.payment_flow) IS DISTINCT FROM (OLD.agreed_price,OLD.accepted_at,OLD.accepted_by,OLD.payment_flow) THEN
  RAISE EXCEPTION 'The accepted booking price and payment terms cannot be changed'; END IF;
 IF OLD.agreed_price IS NOT NULL AND (NEW.business_id,NEW.service_id,NEW.customer_id,NEW.staff_id,NEW.quote_id) IS DISTINCT FROM
 (OLD.business_id,OLD.service_id,OLD.customer_id,OLD.staff_id,OLD.quote_id) THEN RAISE EXCEPTION 'Accepted booking details cannot be changed'; END IF;
 IF OLD.status='confirmed' AND NEW.status='requested' THEN RAISE EXCEPTION 'An accepted booking cannot return to requested'; END IF;
 IF NEW.status='confirmed' AND OLD.status IS DISTINCT FROM NEW.status THEN
  IF OLD.accepted_at IS NOT NULL THEN RAISE EXCEPTION 'An accepted booking cannot be accepted again'; END IF;
  IF (NEW.business_id,NEW.service_id,NEW.customer_id,NEW.staff_id,NEW.quote_id) IS DISTINCT FROM
   (OLD.business_id,OLD.service_id,OLD.customer_id,OLD.staff_id,OLD.quote_id) THEN RAISE EXCEPTION 'Accept the existing booking details without changing them'; END IF;
  IF OLD.status<>'requested' OR OLD.appointment_time<=now() THEN RAISE EXCEPTION 'Only upcoming booking requests can be accepted'; END IF;
  IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.businesses WHERE id=OLD.business_id AND owner_id=auth.uid()) THEN
   RAISE EXCEPTION 'Only the business owner can accept a booking'; END IF;
  -- Existing financial reservations retain their original contract, including legacy requested checkouts.
  IF OLD.payment_status::text IN ('deposit_pending','deposit_paid','fully_paid','escrow_held','escrow_released') OR EXISTS(
   SELECT 1 FROM public.booking_payments WHERE booking_id=OLD.id AND status::text IN ('deposit_pending','deposit_paid','fully_paid','escrow_held','escrow_released')) THEN RETURN NEW; END IF;
  SELECT * INTO service FROM public.service_offerings WHERE id=OLD.service_id AND business_id=OLD.business_id AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service is unavailable'; END IF;
  -- Online booking payments are off: the customer pays the business directly, on the legacy flow.
  IF NOT private.booking_online_payments_enabled() THEN RETURN NEW; END IF;
  IF OLD.quote_id IS NULL AND NOT coalesce(service.deposit_required,false) AND NOT coalesce(service.requires_full_payment,false)
   AND NOT coalesce(service.escrow_enabled,false) THEN RETURN NEW; END IF;
  IF OLD.quote_id IS NOT NULL THEN
   SELECT * INTO quote FROM public.quote_requests WHERE id=OLD.quote_id AND customer_id=OLD.customer_id AND business_id=OLD.business_id
    AND status='converted' AND converted_booking_id=OLD.id AND (expires_at IS NULL OR expires_at>now());
   IF NOT FOUND THEN RAISE EXCEPTION 'An accepted customer quote is required to agree the final price'; END IF;
   price:=quote.estimated_price;
  ELSE
   IF service.price_is_from THEN RAISE EXCEPTION 'Agree the final price through an accepted customer quote before accepting this booking'; END IF;
   price:=service.price;
  END IF;
  IF price IS NULL OR price::text IN ('NaN','Infinity','-Infinity') OR price<1200 OR round(price,2)<>price THEN
   RAISE EXCEPTION 'An agreed price of at least NGN 1,200 is required'; END IF;
  NEW.agreed_price:=price; NEW.accepted_at:=now(); NEW.accepted_by:=auth.uid(); NEW.payment_flow:='staged_50_50';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.guard_booking_payment_and_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor_id uuid := auth.uid();
  provider_id uuid;
  requires_payment boolean;
  has_legacy_reservation boolean := false;
BEGIN
  IF actor_id IS NULL THEN RETURN NEW; END IF;

  SELECT owner_id INTO provider_id FROM public.businesses WHERE id = OLD.business_id;
  IF actor_id IS DISTINCT FROM OLD.customer_id AND actor_id IS DISTINCT FROM provider_id THEN
    RAISE EXCEPTION 'Only the booking parties may change this booking';
  END IF;

  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR NEW.service_id IS DISTINCT FROM OLD.service_id
     OR NEW.quote_id IS DISTINCT FROM OLD.quote_id THEN
    RAISE EXCEPTION 'Booking identity and payment state cannot be changed by a user';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status NOT IN ('confirmed', 'completed', 'no_show', 'cancelled', 'late_cancelled')
       OR (NEW.status = 'confirmed' AND OLD.status <> 'requested')
       OR (NEW.status IN ('completed', 'no_show') AND OLD.status <> 'confirmed')
       OR (NEW.status IN ('cancelled', 'late_cancelled') AND OLD.status NOT IN ('requested', 'confirmed')) THEN
      RAISE EXCEPTION 'Invalid booking status transition';
    END IF;

    IF NEW.status IN ('cancelled', 'late_cancelled')
       AND OLD.payment_status IN ('deposit_paid', 'fully_paid', 'escrow_held', 'escrow_released') THEN
      RAISE EXCEPTION 'Paid booking cancellation requires assisted refund';
    END IF;

    IF NEW.status IN ('confirmed', 'completed') AND actor_id IS DISTINCT FROM provider_id THEN
      RAISE EXCEPTION 'Only the provider may confirm or complete a booking';
    END IF;

    -- While online booking payments are off the customer pays the business directly, so
    -- confirming does not wait for a payment through YRDLY.
    IF NEW.status = 'confirmed'
       AND private.booking_online_payments_enabled()
       AND NOT (NEW.payment_flow = 'staged_50_50'
                AND NEW.accepted_at IS NOT NULL
                AND NEW.accepted_by = actor_id
                AND NEW.agreed_price >= 1200) THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.booking_payments bp
        JOIN public.escrow_transactions et
          ON et.id = bp.escrow_transaction_id
        WHERE bp.booking_id = OLD.id
          AND bp.status::text = 'deposit_pending'
          AND bp.escrow_hold = true
          AND bp.payluk_reference = et.payment_reference
          AND et.item_type = 'booking'
          AND et.item_id = OLD.id::text
          AND et.buyer_id = OLD.customer_id
          AND et.seller_id = provider_id
          AND et.payment_provider = 'payluk'
          AND et.status::text IN ('pending', 'creating_escrow', 'reconciling')
          AND et.metadata->>'booking_payment_flow' IS DISTINCT FROM 'staged_50_50'
      ) INTO has_legacy_reservation;

      IF NOT has_legacy_reservation THEN
        SELECT (deposit_required OR requires_full_payment OR escrow_enabled)
          INTO requires_payment
        FROM public.service_offerings
        WHERE id = OLD.service_id;

        IF (requires_payment OR OLD.quote_id IS NOT NULL)
           AND OLD.payment_status NOT IN ('deposit_paid', 'fully_paid', 'escrow_held', 'escrow_released') THEN
          RAISE EXCEPTION 'Payment is required before confirming this booking';
        END IF;
      END IF;
    END IF;
  END IF;

  IF NEW.status = 'completed'
     AND OLD.status IS DISTINCT FROM NEW.status
     AND OLD.payment_flow = 'staged_50_50' THEN
    IF OLD.payment_status NOT IN ('fully_paid','escrow_held','escrow_released')
       OR NOT EXISTS (
         SELECT 1 FROM public.booking_milestone_releases
         WHERE booking_id = OLD.id AND position = 1 AND status = 'released'
       ) THEN
      RAISE EXCEPTION 'Fund the service and verify the first release before completion';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
