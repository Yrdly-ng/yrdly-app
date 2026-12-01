-- YRDLY Daily Challenges: additive foundation for multi-format community challenges.
-- Safe alongside legacy daily_prompts; no legacy data or notification settings are changed.
CREATE TABLE IF NOT EXISTS public.daily_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 8 AND 120),
  prompt text NOT NULL CHECK (char_length(btrim(prompt)) BETWEEN 12 AND 500),
  description text,
  category text NOT NULL CHECK (category IN
    ('football','relationships','memes','campus','photography','neighbourhood','business','food','culture','general')),
  format text NOT NULL DEFAULT 'discussion' CHECK (format IN
    ('discussion','photo','video','caption','story','competition')),
  scope text NOT NULL DEFAULT 'national' CHECK (scope IN ('national','state','lga','ward')),
  state text,
  lga text,
  ward text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','scheduled','active','closed','archived','paused')),
  rules text,
  cover_image_url text,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK ((scope = 'national') OR state IS NOT NULL),
  CHECK ((scope NOT IN ('lga','ward')) OR lga IS NOT NULL),
  CHECK ((scope <> 'ward') OR ward IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS daily_challenges_discovery_idx
  ON public.daily_challenges(status, starts_at DESC, ends_at);
CREATE INDEX IF NOT EXISTS daily_challenges_scope_idx
  ON public.daily_challenges(scope, state, lga, ward, status);

ALTER TABLE public.posts ADD COLUMN IF NOT EXISTS daily_challenge_id uuid
  REFERENCES public.daily_challenges(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS posts_daily_challenge_recent_idx
  ON public.posts(daily_challenge_id, created_at DESC) WHERE daily_challenge_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS posts_daily_challenge_one_submission_per_user
  ON public.posts(daily_challenge_id, user_id) WHERE daily_challenge_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.validate_daily_challenge_post()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE challenge public.daily_challenges%ROWTYPE;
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
REVOKE ALL ON FUNCTION public.validate_daily_challenge_post() FROM PUBLIC;
DROP TRIGGER IF EXISTS validate_daily_challenge_post_trigger ON public.posts;
CREATE TRIGGER validate_daily_challenge_post_trigger
  BEFORE INSERT OR UPDATE OF daily_challenge_id,user_id,category,visibility,state,lga,ward
  ON public.posts FOR EACH ROW EXECUTE FUNCTION public.validate_daily_challenge_post();

CREATE TABLE IF NOT EXISTS public.daily_challenge_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id uuid NOT NULL UNIQUE REFERENCES public.daily_challenges(id) ON DELETE CASCADE,
  funding_source text NOT NULL DEFAULT 'yrdly' CHECK (funding_source = 'yrdly'),
  reward_type text NOT NULL CHECK (reward_type IN ('airtime','data')),
  network text CHECK (network IS NULL OR network IN ('MTN','Airtel','Glo','9mobile','any')),
  data_size_mb integer CHECK (data_size_mb IS NULL OR data_size_mb > 0),
  value_kobo integer CHECK (value_kobo IS NULL OR value_kobo > 0),
  winner_count integer NOT NULL DEFAULT 1 CHECK (winner_count BETWEEN 1 AND 100),
  budget_kobo integer NOT NULL CHECK (budget_kobo > 0),
  terms text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','locked','fulfilled','cancelled')),
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((reward_type = 'airtime' AND value_kobo IS NOT NULL AND data_size_mb IS NULL)
      OR (reward_type = 'data' AND data_size_mb IS NOT NULL))
);
ALTER TABLE public.daily_challenge_rewards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenge_rewards FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_challenge_rewards TO service_role;

CREATE TABLE IF NOT EXISTS public.daily_challenge_winners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id uuid NOT NULL REFERENCES public.daily_challenges(id) ON DELETE CASCADE,
  reward_id uuid NOT NULL REFERENCES public.daily_challenge_rewards(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  submission_post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE RESTRICT,
  selection_method text NOT NULL CHECK (selection_method = 'random_draw'),
  eligible_entry_count integer NOT NULL CHECK (eligible_entry_count > 0),
  selection_batch uuid NOT NULL,
  selected_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  selected_at timestamptz NOT NULL DEFAULT now(),
  delivery_status text NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending','verified','delivered','failed','cancelled')),
  delivery_reference text,
  delivery_note text,
  delivery_updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  delivery_updated_at timestamptz,
  delivered_at timestamptz,
  UNIQUE(challenge_id,user_id),
  UNIQUE(challenge_id,submission_post_id)
);
ALTER TABLE public.daily_challenge_winners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenge_winners FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_challenge_winners TO service_role;
CREATE INDEX IF NOT EXISTS daily_challenge_winners_delivery_idx
  ON public.daily_challenge_winners(delivery_status, selected_at DESC);


CREATE TABLE IF NOT EXISTS public.daily_challenge_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id uuid NOT NULL REFERENCES public.daily_challenges(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  post_id uuid REFERENCES public.posts(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN
    ('challenge_viewed','challenge_shared','challenge_submission_started','challenge_submission_created',
     'challenge_liked','challenge_commented','challenge_notification_opened')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS daily_challenge_events_reporting_idx
  ON public.daily_challenge_events(challenge_id,event_type,created_at DESC);
CREATE INDEX IF NOT EXISTS daily_challenge_events_user_idx
  ON public.daily_challenge_events(user_id,created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS daily_challenge_events_rate_limit_idx
  ON public.daily_challenge_events(user_id,challenge_id,created_at DESC) WHERE user_id IS NOT NULL;
ALTER TABLE public.daily_challenge_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenge_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_challenge_events TO service_role;

CREATE TABLE IF NOT EXISTS public.daily_challenge_streaks (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  current_streak integer NOT NULL DEFAULT 0 CHECK (current_streak >= 0),
  longest_streak integer NOT NULL DEFAULT 0 CHECK (longest_streak >= 0),
  last_participation_date date,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.daily_challenge_streaks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenge_streaks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_challenge_streaks TO service_role;

ALTER TABLE public.daily_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenges FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.daily_challenges TO anon, authenticated;
GRANT ALL ON public.daily_challenges TO service_role;
DROP POLICY IF EXISTS daily_challenges_public_read ON public.daily_challenges;
CREATE POLICY daily_challenges_public_read ON public.daily_challenges
  FOR SELECT TO anon, authenticated USING (status IN ('active','closed','archived'));


-- Consecutive Lagos-calendar-day participation streaks. Only approved challenge
-- entries count; ordinary Daily Prompt answers do not alter challenge streaks.
CREATE SCHEMA IF NOT EXISTS yrdly_internal;
REVOKE ALL ON SCHEMA yrdly_internal FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION yrdly_internal.record_daily_challenge_streak()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE today_lagos date := (now() AT TIME ZONE 'Africa/Lagos')::date;
BEGIN
  IF NEW.daily_challenge_id IS NULL OR NEW.moderation_status IS DISTINCT FROM 'approved' THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.daily_challenge_streaks(user_id,current_streak,longest_streak,last_participation_date,updated_at)
  VALUES (NEW.user_id,1,1,today_lagos,now())
  ON CONFLICT (user_id) DO UPDATE SET
    current_streak = CASE
      WHEN daily_challenge_streaks.last_participation_date = today_lagos
        THEN daily_challenge_streaks.current_streak
      WHEN daily_challenge_streaks.last_participation_date = today_lagos - 1
        THEN daily_challenge_streaks.current_streak + 1
      ELSE 1 END,
    longest_streak = GREATEST(daily_challenge_streaks.longest_streak, CASE
      WHEN daily_challenge_streaks.last_participation_date = today_lagos
        THEN daily_challenge_streaks.current_streak
      WHEN daily_challenge_streaks.last_participation_date = today_lagos - 1
        THEN daily_challenge_streaks.current_streak + 1
      ELSE 1 END),
    last_participation_date = GREATEST(daily_challenge_streaks.last_participation_date,today_lagos),
    updated_at = now();
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION yrdly_internal.record_daily_challenge_streak() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS record_daily_challenge_streak_trigger ON public.posts;
CREATE TRIGGER record_daily_challenge_streak_trigger
  AFTER INSERT OR UPDATE OF moderation_status, daily_challenge_id
  ON public.posts FOR EACH ROW EXECUTE FUNCTION yrdly_internal.record_daily_challenge_streak();

COMMENT ON TABLE public.daily_challenges IS 'YRDLY community challenges using existing posts, likes and comments.';
COMMENT ON COLUMN public.posts.daily_challenge_id IS 'Optional challenge context; legacy daily_prompt_id is unchanged.';
COMMENT ON TABLE public.daily_challenge_events IS 'Private product analytics for YRDLY challenge engagement; no direct client access.';
COMMENT ON TABLE public.daily_challenge_rewards IS 'YRDLY-funded airtime/data rewards only; no external sponsors.';
