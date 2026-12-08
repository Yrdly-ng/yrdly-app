-- A live challenge is eligible only on dates where the admin calendar selects it.
-- This database guard complements the HTTP validation and prevents direct API/DB bypasses.
CREATE OR REPLACE FUNCTION public.validate_daily_challenge_post()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE
  challenge public.daily_challenges%ROWTYPE;
  lagos_date date := (now() AT TIME ZONE 'Africa/Lagos')::date;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.daily_challenge_id IS NULL
     AND NEW.daily_challenge_id IS NOT NULL THEN
    RAISE EXCEPTION 'A post cannot be converted into a challenge entry after creation'
      USING ERRCODE='23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.daily_challenge_id IS NOT NULL THEN
    IF NEW.daily_challenge_id IS DISTINCT FROM OLD.daily_challenge_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.category IS DISTINCT FROM OLD.category
       OR NEW.visibility IS DISTINCT FROM OLD.visibility
       OR NEW.state IS DISTINCT FROM OLD.state
       OR NEW.lga IS DISTINCT FROM OLD.lga
       OR NEW.ward IS DISTINCT FROM OLD.ward
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.text IS DISTINCT FROM OLD.text
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.image_url IS DISTINCT FROM OLD.image_url
       OR NEW.image_urls IS DISTINCT FROM OLD.image_urls
       OR NEW.video_urls IS DISTINCT FROM OLD.video_urls
       OR NEW.video_thumbnail_url IS DISTINCT FROM OLD.video_thumbnail_url THEN
      RAISE EXCEPTION 'Challenge submission is locked after the first entry'
        USING ERRCODE='23514';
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
  IF NOT EXISTS (
    SELECT 1 FROM public.daily_engagement_schedule s
    WHERE s.engagement_date = lagos_date
      AND s.activity_type = 'challenge'
      AND s.challenge_id = NEW.daily_challenge_id
      AND s.status = 'scheduled'
  ) THEN
    RAISE EXCEPTION 'This challenge is not the selected activity for today'
      USING ERRCODE='23514';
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
