BEGIN;

CREATE OR REPLACE FUNCTION private.guard_community_admin_successor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.status = 'active'
     AND OLD.role = 'admin'
     AND (NEW.status IS DISTINCT FROM 'active' OR NEW.role IS DISTINCT FROM 'admin') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.community_memberships m
      JOIN public.communities c ON c.id = m.community_id
      WHERE m.community_id = OLD.community_id
        AND m.user_id <> OLD.user_id
        AND m.status = 'active'
        AND (m.role = 'admin' OR c.owner_id = m.user_id)
    ) THEN
      RAISE EXCEPTION 'Assign another active admin before removing or changing the last admin';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_community_admin_successor() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_guard_community_admin_successor ON public.community_memberships;
CREATE TRIGGER tr_guard_community_admin_successor
BEFORE UPDATE OF status, role ON public.community_memberships
FOR EACH ROW
EXECUTE FUNCTION private.guard_community_admin_successor();

CREATE OR REPLACE FUNCTION public.is_community_mod_or_admin(
  p_community_id uuid,
  p_user_id uuid
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT coalesce(
    private.community_role(p_community_id, p_user_id)
      IN ('staff', 'owner', 'admin', 'moderator'),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.is_community_mod_or_admin(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_community_mod_or_admin(uuid, uuid) TO authenticated, service_role;

COMMIT;
