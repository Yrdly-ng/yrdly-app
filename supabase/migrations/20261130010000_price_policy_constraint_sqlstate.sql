-- Return a consistent constraint-violation SQLSTATE for paid-price policy failures.
CREATE OR REPLACE FUNCTION public.guard_paid_price_minimum() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE amount numeric; allow_free boolean := false; fields text[];
BEGIN
  fields := CASE TG_TABLE_NAME
    WHEN 'posts' THEN ARRAY['category','price']
    WHEN 'service_offerings' THEN ARRAY['price','deposit_required','deposit_amount','deposit_percent','requires_full_payment','escrow_enabled']
    WHEN 'quote_requests' THEN ARRAY['estimated_price'] ELSE ARRAY['price'] END;
  IF TG_OP = 'UPDATE' AND NOT EXISTS (
    SELECT 1 FROM unnest(fields) AS field
    WHERE to_jsonb(NEW)->field IS DISTINCT FROM to_jsonb(OLD)->field
  ) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'posts' THEN
    IF NEW.category IS DISTINCT FROM 'For Sale' THEN RETURN NEW; END IF;
    amount := NEW.price;
  ELSIF TG_TABLE_NAME = 'quote_requests' THEN
    amount := NEW.estimated_price;
    IF amount IS NULL THEN RETURN NEW; END IF;
  ELSIF TG_TABLE_NAME = 'service_offerings' THEN
    amount := NEW.price;
    IF NEW.deposit_amount IS NOT NULL AND (NEW.deposit_amount::text IN ('NaN','Infinity','-Infinity') OR NEW.deposit_amount < 0 OR round(NEW.deposit_amount,2) <> NEW.deposit_amount) THEN
      RAISE EXCEPTION 'Enter a valid deposit amount with at most two decimal places.' USING ERRCODE = '23514';
    END IF;
    IF NEW.deposit_percent IS NOT NULL AND NEW.deposit_percent NOT BETWEEN 0 AND 100 THEN
      RAISE EXCEPTION 'Deposit percentage must be between 0 and 100.' USING ERRCODE = '23514';
    END IF;
    IF amount IS NOT NULL AND (amount::text IN ('NaN','Infinity','-Infinity') OR amount < 0 OR (amount > 0 AND amount < 1200)) THEN
      RAISE EXCEPTION 'Paid service prices must be at least NGN 1200.' USING ERRCODE = '23514';
    END IF;
    IF NEW.deposit_required AND NOT coalesce(NEW.escrow_enabled,false) AND NOT coalesce(NEW.requires_full_payment,false) THEN
      amount := CASE WHEN NEW.deposit_amount > 0 THEN NEW.deposit_amount
        WHEN NEW.deposit_percent > 0 THEN round(NEW.price * NEW.deposit_percent / 100,2)
        ELSE NEW.price END;
    ELSE RETURN NEW;
    END IF;
  ELSE
    amount := NEW.price;
    allow_free := TG_TABLE_NAME = 'ticket_tiers';
  END IF;
  IF amount IS NULL OR amount::text IN ('NaN','Infinity','-Infinity') OR round(amount,2) <> amount
    OR (amount < 1200 AND NOT (allow_free AND amount = 0)) THEN
    RAISE EXCEPTION 'Paid prices and booking payments must be at least NGN 1200, with at most two decimal places.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
