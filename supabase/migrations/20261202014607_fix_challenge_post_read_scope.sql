-- Challenge-linked public posts inherit the geographic visibility of their challenge.
-- Preserve the production account-visibility, moderation, owner, friend and admin
-- semantics while adding the local challenge scope predicate.
DROP POLICY IF EXISTS posts_visible ON public.posts;
CREATE POLICY posts_visible ON public.posts
  FOR SELECT TO anon, authenticated
  USING (
    (SELECT public.audit_is_admin())
    OR (
      public.is_account_publicly_visible(user_id)
      AND (
        user_id = (SELECT auth.uid())
        OR (
          moderation_status = 'approved'
          AND (
            COALESCE(visibility, 'public') ILIKE 'public'
            OR (
              visibility ILIKE 'friends'
              AND EXISTS (
                SELECT 1 FROM public.followers
                 WHERE followers.follower_id = auth.uid()
                   AND followers.following_id = posts.user_id
              )
              AND EXISTS (
                SELECT 1 FROM public.followers
                 WHERE followers.follower_id = posts.user_id
                   AND followers.following_id = auth.uid()
              )
            )
          )
          AND (
            daily_challenge_id IS NULL
            OR EXISTS (
              SELECT 1
                FROM public.daily_challenges c
               WHERE c.id = posts.daily_challenge_id
                 AND yrdly_internal.can_view_daily_challenge(c.scope,c.state,c.lga,c.ward)
            )
          )
        )
      )
    )
  );
