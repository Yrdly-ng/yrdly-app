-- Import pre-existing deletion requests into the audited queue and immediately
-- revoke app access for those accounts. These users explicitly requested deletion
-- under the previous client flow, which only set delete_requested and signed out
-- the current device; this closes other active sessions too.
INSERT INTO public.account_deletion_audit (user_id, status, requested_at)
SELECT u.id, 'pending', coalesce(u.delete_requested_at, now())
FROM public.users u
WHERE u.delete_requested IS TRUE
ON CONFLICT (user_id) WHERE status IN ('pending', 'blocked', 'processing')
DO NOTHING;

UPDATE public.users
SET is_suspended = true,
    suspension_reason = 'Account deletion requested',
    suspended_at = coalesce(suspended_at, now()),
    delete_requested_at = coalesce(delete_requested_at, now()),
    updated_at = now()
WHERE delete_requested IS TRUE
  AND coalesce(is_suspended, false) IS FALSE;
