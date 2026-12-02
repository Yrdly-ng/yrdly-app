BEGIN;

-- Membership changes are exposed only through the guarded community_action RPC.
-- Keep SELECT available to the authenticated directory/workspace UI.
DROP POLICY IF EXISTS memberships_delete_own ON public.community_memberships;
DROP POLICY IF EXISTS memberships_update_self_or_mod ON public.community_memberships;
DROP POLICY IF EXISTS memberships_update_own_mute ON public.community_memberships;
DROP POLICY IF EXISTS memberships_mod_update ON public.community_memberships;
DROP POLICY IF EXISTS memberships_insert_open ON public.community_memberships;
DROP POLICY IF EXISTS memberships_insert_invite ON public.community_memberships;
DROP POLICY IF EXISTS memberships_insert_mod ON public.community_memberships;
DROP POLICY IF EXISTS memberships_insert_via_command ON public.community_memberships;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.community_memberships FROM anon, authenticated;

COMMIT;
