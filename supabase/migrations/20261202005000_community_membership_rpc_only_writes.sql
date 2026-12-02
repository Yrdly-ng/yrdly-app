BEGIN;

-- Membership lifecycle is owned by the SECURITY DEFINER community action RPC.
-- The clients use that RPC for join, leave, mute, bans, invitations and role changes.
-- Direct table writes let a member bypass those checks (including the last-admin guard).
DROP POLICY IF EXISTS memberships_update_self_or_mod ON public.community_memberships;
DROP POLICY IF EXISTS memberships_update_own_mute ON public.community_memberships;
DROP POLICY IF EXISTS memberships_mod_update ON public.community_memberships;
DROP POLICY IF EXISTS memberships_delete_own ON public.community_memberships;
DROP POLICY IF EXISTS memberships_insert_open ON public.community_memberships;
DROP POLICY IF EXISTS memberships_insert_invite ON public.community_memberships;
DROP POLICY IF EXISTS memberships_insert_mod ON public.community_memberships;

REVOKE INSERT, UPDATE, DELETE ON public.community_memberships FROM anon, authenticated;

-- Keep moderation authority consistent for owners, staff, admins and moderators.
DROP POLICY IF EXISTS comm_comments_delete_author_or_mod ON public.community_comments;
CREATE POLICY comm_comments_delete_author_or_mod
ON public.community_comments
FOR DELETE TO authenticated
USING (
  author_id = (SELECT auth.uid())
  OR public.is_community_mod_or_admin(community_id, (SELECT auth.uid()))
);

DROP POLICY IF EXISTS comm_posts_delete_author_or_mod ON public.community_posts;
CREATE POLICY comm_posts_delete_author_or_mod
ON public.community_posts
FOR DELETE TO authenticated
USING (
  author_id = (SELECT auth.uid())
  OR public.is_community_mod_or_admin(community_id, (SELECT auth.uid()))
);

COMMIT;
