BEGIN;

DROP POLICY IF EXISTS communities_admin_insert ON public.communities;
DROP POLICY IF EXISTS communities_verified_submission ON public.communities;
CREATE POLICY communities_insert_authenticated
ON public.communities
FOR INSERT
TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = (SELECT auth.uid())
      AND (u.is_admin = true OR u.role = 'admin')
  )
  OR (
    created_by = (SELECT auth.uid())
    AND type = 'interest'
    AND is_official = false
    AND approval_status = 'pending'
    AND char_length(btrim(name)) BETWEEN 3 AND 60
    AND char_length(btrim(coalesce(description, ''))) BETWEEN 1 AND 500
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = (SELECT auth.uid()) AND u.phone_verified = true
    )
  )
);

DROP POLICY IF EXISTS comm_comments_delete_author ON public.community_comments;
DROP POLICY IF EXISTS comm_comments_delete_mod ON public.community_comments;
CREATE POLICY comm_comments_delete_author_or_mod
ON public.community_comments
FOR DELETE
TO authenticated
USING (
  author_id = (SELECT auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.community_memberships m
    WHERE m.community_id = community_comments.community_id
      AND m.user_id = (SELECT auth.uid())
      AND m.role = ANY (ARRAY['moderator','admin'])
      AND m.status = 'active'
  )
);

DROP POLICY IF EXISTS comm_comments_update_author ON public.community_comments;
DROP POLICY IF EXISTS comm_comments_update_mod ON public.community_comments;
CREATE POLICY comm_comments_update_author_or_mod
ON public.community_comments
FOR UPDATE
TO authenticated
USING (
  author_id = (SELECT auth.uid())
  OR public.is_community_mod_or_admin(community_id, (SELECT auth.uid()))
);

DROP POLICY IF EXISTS memberships_mod_update ON public.community_memberships;
DROP POLICY IF EXISTS memberships_update_own_mute ON public.community_memberships;
CREATE POLICY memberships_update_self_or_mod
ON public.community_memberships
FOR UPDATE
TO authenticated
USING (
  user_id = (SELECT auth.uid())
  OR public.is_community_mod_or_admin(community_id, (SELECT auth.uid()))
);

DROP POLICY IF EXISTS comm_posts_delete_author ON public.community_posts;
DROP POLICY IF EXISTS comm_posts_delete_mod ON public.community_posts;
CREATE POLICY comm_posts_delete_author_or_mod
ON public.community_posts
FOR DELETE
TO authenticated
USING (
  author_id = (SELECT auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.community_memberships m
    WHERE m.community_id = community_posts.community_id
      AND m.user_id = (SELECT auth.uid())
      AND m.role = ANY (ARRAY['moderator','admin'])
      AND m.status = 'active'
  )
);

DROP POLICY IF EXISTS comm_posts_update_author ON public.community_posts;
DROP POLICY IF EXISTS comm_posts_update_mod ON public.community_posts;
CREATE POLICY comm_posts_update_author_or_mod
ON public.community_posts
FOR UPDATE
TO authenticated
USING (
  author_id = (SELECT auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.community_memberships m
    WHERE m.community_id = community_posts.community_id
      AND m.user_id = (SELECT auth.uid())
      AND m.role = ANY (ARRAY['moderator','admin'])
      AND m.status = 'active'
  )
);

COMMIT;
