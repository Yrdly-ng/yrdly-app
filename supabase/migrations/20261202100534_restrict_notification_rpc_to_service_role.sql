-- Notification creation is a server-only operation. All application call sites use
-- the service-role client; exposing this SECURITY DEFINER RPC to authenticated
-- callers permits arbitrary cross-user notification forgery.
REVOKE ALL ON FUNCTION public.create_notification(uuid, character varying, character varying, text, uuid, uuid, character varying, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_notification(uuid, character varying, character varying, text, uuid, uuid, character varying, jsonb)
  TO service_role;
