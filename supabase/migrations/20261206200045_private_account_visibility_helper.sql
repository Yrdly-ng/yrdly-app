-- Keep the account visibility predicate private while preserving its RLS behavior.
CREATE OR REPLACE FUNCTION private.is_account_publicly_visible(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = p_user_id
      AND NOT coalesce(u.is_suspended, false)
      AND NOT coalesce(u.is_banned, false)
      AND coalesce(u.status, '') NOT IN ('suspended', 'banned')
  );
$function$;

REVOKE ALL ON FUNCTION private.is_account_publicly_visible(uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private.is_account_publicly_visible(uuid) TO anon, authenticated;

ALTER POLICY public_profile_data_read ON public.public_profile_data
  USING ((SELECT private.is_account_publicly_visible(id)));

ALTER POLICY posts_visible ON public.posts
  USING ((SELECT audit_is_admin()) OR (
    (SELECT private.is_account_publicly_visible(user_id))
    AND (
      user_id = (SELECT auth.uid())
      OR (
        moderation_status = 'approved'
        AND (
          COALESCE(visibility, 'public') ILIKE 'public'
          OR (
            visibility ILIKE 'friends'
            AND EXISTS (SELECT 1 FROM public.followers f WHERE f.follower_id = auth.uid() AND f.following_id = posts.user_id)
            AND EXISTS (SELECT 1 FROM public.followers f WHERE f.follower_id = posts.user_id AND f.following_id = auth.uid())
          )
        )
      )
    )
  ));

ALTER POLICY comments_moderation_visibility ON public.comments
  USING ((SELECT audit_is_admin()) OR (
    NOT COALESCE(moderation_hidden, false)
    AND (SELECT private.is_account_publicly_visible(user_id))
  ));

ALTER POLICY comments_moderation_visibility_anon ON public.comments
  USING (NOT COALESCE(moderation_hidden, false)
    AND (SELECT private.is_account_publicly_visible(user_id)));

DROP FUNCTION public.is_account_publicly_visible(uuid);
