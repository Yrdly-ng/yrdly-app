-- Serialize Payluk operations initiated by the same customer across concurrent requests.
CREATE TABLE IF NOT EXISTS public.payluk_customer_operation_locks (
  customer_id text PRIMARY KEY,
  lock_token uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payluk_customer_operation_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payluk_customer_operation_locks FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.acquire_payluk_customer_operation_lock(
  p_customer_id text,
  p_lock_token uuid,
  p_ttl_seconds integer DEFAULT 30
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_customer_id IS NULL OR length(trim(p_customer_id)) = 0
     OR p_lock_token IS NULL OR p_ttl_seconds < 5 OR p_ttl_seconds > 120 THEN
    RAISE EXCEPTION 'Invalid Payluk operation lock parameters';
  END IF;

  INSERT INTO public.payluk_customer_operation_locks(customer_id, lock_token, expires_at, updated_at)
  VALUES (p_customer_id, p_lock_token, now() + make_interval(secs => p_ttl_seconds), now())
  ON CONFLICT (customer_id) DO UPDATE
    SET lock_token = EXCLUDED.lock_token,
        expires_at = EXCLUDED.expires_at,
        updated_at = now()
    WHERE public.payluk_customer_operation_locks.expires_at <= now();

  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_payluk_customer_operation_lock(
  p_customer_id text,
  p_lock_token uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_deleted integer;
BEGIN
  DELETE FROM public.payluk_customer_operation_locks
  WHERE customer_id = p_customer_id AND lock_token = p_lock_token;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.acquire_payluk_customer_operation_lock(text, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_payluk_customer_operation_lock(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_payluk_customer_operation_lock(text, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_payluk_customer_operation_lock(text, uuid) TO service_role;
