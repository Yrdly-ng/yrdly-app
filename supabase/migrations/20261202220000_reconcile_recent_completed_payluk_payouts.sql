BEGIN;

-- Recheck recently completed Payluk withdrawals for a delayed bank reversal.
-- This only reads provider history; it never creates or verifies a transfer.
CREATE OR REPLACE FUNCTION public.claim_delayed_withdrawal_check()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE v_payout public.payout_requests%ROWTYPE;
BEGIN
 SELECT * INTO v_payout
 FROM public.payout_requests
 WHERE payment_provider='payluk'
   AND execution_stage='submitted'
   AND transaction_reference IS NOT NULL
   AND reconciliation_due_at IS NOT NULL
   AND reconciliation_due_at<=now()
   AND (
     (status='processing' AND coalesce(processed_at,requested_at)<=now()-interval '2 minutes')
     OR
     (status='completed' AND processed_at>=now()-interval '7 days')
   )
 ORDER BY reconciliation_due_at NULLS FIRST, requested_at
 LIMIT 1
 FOR UPDATE SKIP LOCKED;

 IF NOT FOUND THEN RETURN NULL; END IF;

 UPDATE public.payout_requests
 SET reconciliation_due_at=now()+interval '1 day'
 WHERE id=v_payout.id;

 RETURN jsonb_build_object(
   'id',v_payout.id,
   'seller_id',v_payout.seller_id,
   'amount',v_payout.amount,
   'status',v_payout.status,
   'transaction_reference',v_payout.transaction_reference
 );
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_delayed_withdrawal_check() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_delayed_withdrawal_check() TO service_role;

COMMIT;
NOTIFY pgrst,'reload schema';
