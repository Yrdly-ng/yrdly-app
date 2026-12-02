-- Keep the home-area predicate out of the public PostgREST RPC surface.
-- The RLS policy can call this helper, but clients cannot invoke it directly to
-- probe whether arbitrary state/LGA/ward values match their saved home location.
CREATE OR REPLACE FUNCTION yrdly_internal.can_view_daily_challenge(
  p_scope text,
  p_state text,
  p_lga text,
  p_ward text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $scope$
  SELECT CASE
    WHEN p_scope = 'national' THEN true
    WHEN auth.uid() IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
        FROM public.users u
       WHERE u.id = auth.uid()
         AND u.home_state IS NOT DISTINCT FROM p_state
         AND (p_scope = 'state' OR u.home_lga IS NOT DISTINCT FROM p_lga)
         AND (p_scope IN ('state','lga') OR u.home_ward IS NOT DISTINCT FROM p_ward)
    )
  END;
$scope$;

REVOKE ALL ON FUNCTION yrdly_internal.can_view_daily_challenge(text,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA yrdly_internal TO anon, authenticated;
GRANT EXECUTE ON FUNCTION yrdly_internal.can_view_daily_challenge(text,text,text,text)
  TO anon, authenticated;

DROP POLICY IF EXISTS daily_challenges_public_read ON public.daily_challenges;
CREATE POLICY daily_challenges_public_read ON public.daily_challenges
  FOR SELECT TO anon, authenticated
  USING (
    status IN ('active','closed','archived')
    AND yrdly_internal.can_view_daily_challenge(scope,state,lga,ward)
  );

REVOKE ALL ON FUNCTION public.can_view_daily_challenge(text,text,text,text)
  FROM PUBLIC, anon, authenticated;
DROP FUNCTION public.can_view_daily_challenge(text,text,text,text);
