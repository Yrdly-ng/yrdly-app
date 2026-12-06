-- Enforce the database-backed maintenance switch across every client data path.
-- This does not change the current enabled/disabled value; it only makes the
-- existing switch effective for REST/RPC, Storage and Realtime immediately.

CREATE OR REPLACE FUNCTION public.enforce_global_app_access()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NOT private.app_access_is_enabled() THEN
    RAISE SQLSTATE 'PT503'
      USING MESSAGE = 'YRDLY is temporarily unavailable while we carry out maintenance. Please try again shortly.',
            DETAIL = 'Maintenance is in progress.';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_global_app_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enforce_global_app_access()
  TO anon, authenticated, service_role, authenticator;

-- The private schema is not exposed by PostgREST. These grants only allow the
-- RLS expressions below to evaluate the SECURITY DEFINER boolean function.
GRANT USAGE ON SCHEMA private TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private.app_access_is_enabled() TO anon, authenticated;

-- PostgREST runs this before every Data API request, including RPC calls made
-- with an already-issued access token or the service role.
ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.enforce_global_app_access';
NOTIFY pgrst, 'reload config';

-- Add a restrictive gate to every currently exposed public table with RLS.
-- Restrictive policies are ANDed with existing policies, so when enabled=true
-- they preserve the table's existing authorization rules.
DO $policy$
DECLARE
  target record;
BEGIN
  FOR target IN
    SELECT n.nspname, c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND c.relrowsecurity
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS yrdly_global_app_access_gate ON %I.%I',
      target.nspname,
      target.relname
    );
    EXECUTE format(
      'CREATE POLICY yrdly_global_app_access_gate ON %I.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT private.app_access_is_enabled())) WITH CHECK ((SELECT private.app_access_is_enabled()))',
      target.nspname,
      target.relname
    );
  END LOOP;
END;
$policy$;

-- Supabase Storage and Realtime use separate schemas and do not pass through
-- PostgREST's db_pre_request hook, so protect their client-facing tables too.
DO $storage$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS yrdly_global_app_access_gate ON storage.objects;
    CREATE POLICY yrdly_global_app_access_gate ON storage.objects
      AS RESTRICTIVE FOR ALL TO anon, authenticated
      USING ((SELECT private.app_access_is_enabled()))
      WITH CHECK ((SELECT private.app_access_is_enabled()));
  END IF;

  IF to_regclass('storage.buckets') IS NOT NULL THEN
    DROP POLICY IF EXISTS yrdly_global_app_access_gate ON storage.buckets;
    CREATE POLICY yrdly_global_app_access_gate ON storage.buckets
      AS RESTRICTIVE FOR ALL TO anon, authenticated
      USING ((SELECT private.app_access_is_enabled()))
      WITH CHECK ((SELECT private.app_access_is_enabled()));
  END IF;

  IF to_regclass('realtime.messages') IS NOT NULL THEN
    DROP POLICY IF EXISTS yrdly_global_app_access_gate ON realtime.messages;
    CREATE POLICY yrdly_global_app_access_gate ON realtime.messages
      AS RESTRICTIVE FOR ALL TO anon, authenticated
      USING ((SELECT private.app_access_is_enabled()))
      WITH CHECK ((SELECT private.app_access_is_enabled()));
  END IF;
END;
$storage$;
