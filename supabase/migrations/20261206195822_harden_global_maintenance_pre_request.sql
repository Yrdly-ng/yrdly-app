-- Keep the PostgREST maintenance hook outside exposed API schemas.
-- The hook still runs for anon/authenticated/service_role requests, but cannot
-- be invoked directly through /rest/v1/rpc by API clients.

CREATE OR REPLACE FUNCTION private.enforce_global_app_access()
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

REVOKE ALL ON FUNCTION private.enforce_global_app_access() FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO anon, authenticated, service_role, authenticator;
GRANT EXECUTE ON FUNCTION private.enforce_global_app_access()
  TO anon, authenticated, service_role, authenticator;

ALTER ROLE authenticator
  SET pgrst.db_pre_request = 'private.enforce_global_app_access';

DROP FUNCTION IF EXISTS public.enforce_global_app_access();

NOTIFY pgrst, 'reload config';
