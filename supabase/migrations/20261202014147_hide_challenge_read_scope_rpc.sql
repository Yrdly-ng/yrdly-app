-- Remove the temporary public helper if an earlier preview applied it.
-- Fresh installs already use the private yrdly_internal helper from the prior migration.
DO $cleanup$
BEGIN
  IF to_regprocedure('public.can_view_daily_challenge(text,text,text,text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.can_view_daily_challenge(text,text,text,text) FROM PUBLIC, anon, authenticated';
    EXECUTE 'DROP FUNCTION public.can_view_daily_challenge(text,text,text,text)';
  END IF;
END;
$cleanup$;

REVOKE ALL ON FUNCTION yrdly_internal.can_view_daily_challenge(text,text,text,text)
  FROM PUBLIC;
GRANT USAGE ON SCHEMA yrdly_internal TO anon, authenticated;
GRANT EXECUTE ON FUNCTION yrdly_internal.can_view_daily_challenge(text,text,text,text)
  TO anon, authenticated;
