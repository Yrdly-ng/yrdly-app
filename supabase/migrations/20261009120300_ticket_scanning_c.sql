-- Apply only after the matching scanner code is deployed.
BEGIN;
DO $scan_rpc_acl$
BEGIN
  IF to_regprocedure('public.scan_ticket(text,uuid,uuid)') IS NOT NULL THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.scan_ticket(text, uuid, uuid) FROM PUBLIC, anon, authenticated';
  END IF;
  IF to_regprocedure('public.scan_ticket(uuid,uuid,uuid)') IS NOT NULL THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.scan_ticket(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated';
  END IF;
END
$scan_rpc_acl$;
NOTIFY pgrst, 'reload schema';
COMMIT;
