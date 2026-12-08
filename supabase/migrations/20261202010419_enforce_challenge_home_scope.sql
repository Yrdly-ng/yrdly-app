-- Enforce the authenticated account's saved home area as well as post fields.
-- API routes also validate scope, but direct Supabase inserts must not be able to spoof
-- state/LGA/ward to enter a local challenge from outside that area.
CREATE OR REPLACE FUNCTION public.validate_daily_challenge_post()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE
  challenge public.daily_challenges%ROWTYPE;
  authenticated_user uuid := auth.uid();
  actor_home record;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.daily_challenge_id IS NOT NULL THEN
    IF NEW.daily_challenge_id IS DISTINCT FROM OLD.daily_challenge_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.category IS DISTINCT FROM OLD.category
       OR NEW.visibility IS DISTINCT FROM OLD.visibility
       OR NEW.state IS DISTINCT FROM OLD.state
       OR NEW.lga IS DISTINCT FROM OLD.lga
       OR NEW.ward IS DISTINCT FROM OLD.ward THEN
      RAISE EXCEPTION 'Challenge submission context cannot be changed' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.daily_challenge_id IS NULL THEN RETURN NEW; END IF;

  SELECT * INTO challenge FROM public.daily_challenges
   WHERE id = NEW.daily_challenge_id AND status = 'active'
     AND starts_at <= now() AND ends_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Challenge is not accepting submissions' USING ERRCODE='23514';
  END IF;

  IF NEW.category::text <> 'General' OR lower(COALESCE(NEW.visibility::text,'public')) <> 'public' THEN
    RAISE EXCEPTION 'Challenge submissions must be public General posts' USING ERRCODE='23514';
  END IF;

  -- A direct authenticated client insert must match both auth.uid() and the
  -- account's stored home area. Server-side service-role writes have no auth.uid()
  -- and are validated against the same profile by the authenticated API route.
  IF authenticated_user IS NOT NULL THEN
    IF authenticated_user IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'Challenge submission account does not match the signed-in user' USING ERRCODE='23514';
    END IF;
    IF challenge.scope <> 'national' THEN
      SELECT home_state,home_lga,home_ward INTO actor_home
        FROM public.users WHERE id = authenticated_user;
      IF NOT FOUND OR actor_home.home_state IS DISTINCT FROM challenge.state THEN
        RAISE EXCEPTION 'Challenge is outside this account home area' USING ERRCODE='23514';
      END IF;
      IF challenge.scope IN ('lga','ward') AND actor_home.home_lga IS DISTINCT FROM challenge.lga THEN
        RAISE EXCEPTION 'Challenge is outside this account home area' USING ERRCODE='23514';
      END IF;
      IF challenge.scope = 'ward' AND actor_home.home_ward IS DISTINCT FROM challenge.ward THEN
        RAISE EXCEPTION 'Challenge is outside this account home area' USING ERRCODE='23514';
      END IF;
    END IF;
  END IF;

  IF challenge.scope <> 'national' AND NEW.state IS DISTINCT FROM challenge.state THEN
    RAISE EXCEPTION 'Submission is outside this challenge area' USING ERRCODE='23514';
  END IF;
  IF challenge.scope IN ('lga','ward') AND NEW.lga IS DISTINCT FROM challenge.lga THEN
    RAISE EXCEPTION 'Submission is outside this challenge area' USING ERRCODE='23514';
  END IF;
  IF challenge.scope = 'ward' AND NEW.ward IS DISTINCT FROM challenge.ward THEN
    RAISE EXCEPTION 'Submission is outside this challenge ward' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_daily_challenge_post() FROM PUBLIC, anon, authenticated;
