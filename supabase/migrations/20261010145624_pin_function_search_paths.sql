-- Additive hardening. Pin search_path only for legacy functions present in
-- this schema replay; some functions were created manually and are not tracked.
BEGIN;
DO $pin_functions$
DECLARE
  v_signature text;
  v_signatures text[] := ARRAY[
    'public.update_business_staff_updated_at()',
    'public.fn_community_comment_count()',
    'public.fn_auto_join_ward_community()',
    'public.update_quote_requests_updated_at()',
    'public.fn_check_community_post_rate_limit()',
    'public.fn_community_member_count()',
    'public.refresh_seller_review_aggregate(uuid)',
    'public.reset_conversation_deleted_by()',
    'public.scan_ticket(text,uuid,uuid)',
    'public.sync_ticket_checked_in()',
    'public.tr_update_post_comment_count()'
  ];
BEGIN
  FOREACH v_signature IN ARRAY v_signatures LOOP
    IF to_regprocedure(v_signature) IS NOT NULL THEN
      EXECUTE 'ALTER FUNCTION ' || v_signature || ' SET search_path = public, pg_temp';
    END IF;
  END LOOP;
END
$pin_functions$;
COMMIT;
NOTIFY pgrst, 'reload schema';
