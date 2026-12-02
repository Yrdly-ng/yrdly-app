BEGIN;

-- Ownership recovery and transfer must never install an inactive account as
-- the owner. The lifecycle RPC updates owner_id before it promotes the target
-- membership, so this guard validates active membership and account status.
CREATE OR REPLACE FUNCTION private.guard_community_owner_successor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.type = 'interest'
     AND (
       NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.type IS DISTINCT FROM OLD.type
     ) THEN
    IF NEW.owner_id IS NULL THEN
      RAISE EXCEPTION 'Interest communities must retain an active owner';
    END IF;

    IF NOT EXISTS (
       SELECT 1
       FROM public.community_memberships m
       JOIN public.users u ON u.id = m.user_id
       WHERE m.community_id = NEW.id
         AND m.user_id = NEW.owner_id
         AND m.status = 'active'
         AND coalesce(u.status, 'active') = 'active'
         AND NOT coalesce(u.is_suspended, false)
         AND NOT coalesce(u.is_banned, false)
         AND NOT coalesce(u.delete_requested, false)
     ) THEN
      RAISE EXCEPTION 'Choose an active member with an active account as community owner';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_community_owner_successor ON public.communities;
CREATE TRIGGER guard_community_owner_successor
  BEFORE UPDATE OF owner_id, type ON public.communities
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_community_owner_successor();

REVOKE ALL ON FUNCTION private.guard_community_owner_successor() FROM PUBLIC, anon, authenticated;

-- Community configuration and ownership changes must use community_action().
-- Staff moderation retains only the columns used by reviewCommunity().
REVOKE UPDATE ON TABLE public.communities FROM PUBLIC, anon, authenticated;
GRANT UPDATE (approval_status, reviewed_by, reviewed_at, rejection_reason)
  ON TABLE public.communities TO authenticated;

COMMIT;
