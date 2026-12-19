-- A tiny probe the web middleware and the mobile app call to learn whether YRDLY
-- is in maintenance. It reads nothing: PostgREST runs
-- private.enforce_global_app_access() before every Data API request, so while
-- private.app_access_control.enabled is false this call fails with HTTP 503 and
-- code PT503, and while the app is open it returns true.
CREATE OR REPLACE FUNCTION public.app_status_ping()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$ SELECT true $function$;

REVOKE ALL ON FUNCTION public.app_status_ping() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_status_ping() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
