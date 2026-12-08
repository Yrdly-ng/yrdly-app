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
      JOIN public.users u ON u.id = m.user_id
      WHERE m.community_id = OLD.community_id
        AND m.user_id <> OLD.user_id
        AND m.status = 'active'
        AND coalesce(u.status, 'active') = 'active'
        AND NOT coalesce(u.is_suspended, false)
        AND NOT coalesce(u.is_banned, false)
        AND NOT coalesce(u.delete_requested, false)
        AND (m.role = 'admin' OR c.owner_id = m.user_id)
    ) THEN
      RAISE EXCEPTION 'Assign another active admin before removing or changing the last admin';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
