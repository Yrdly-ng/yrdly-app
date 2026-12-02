BEGIN;

-- All membership lifecycle changes go through public.community_action(), which
-- delegates to the SECURITY DEFINER private.run_community_action() transaction.
-- Direct authenticated table writes would allow members to alter their own
-- role/status or bypass the last-admin guard, even with row-level policies.
DROP POLICY IF EXISTS memberships_update_self_or_mod ON public.community_memberships;
DROP POLICY IF EXISTS memberships_update_own_mute ON public.community_memberships;
DROP POLICY IF EXISTS memberships_mod_update ON public.community_memberships;
DROP POLICY IF EXISTS memberships_delete_own ON public.community_memberships;
DROP POLICY IF EXISTS memberships_insert_open ON public.community_memberships;
DROP POLICY IF EXISTS memberships_insert_invite ON public.community_memberships;
DROP POLICY IF EXISTS memberships_insert_mod ON public.community_memberships;
DROP POLICY IF EXISTS memberships_insert_via_command ON public.community_memberships;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.community_memberships FROM anon, authenticated;

COMMIT;
