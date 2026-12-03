-- A challenge entry is a one-time, locked participation record.
-- The foundation migration already enforces one post per (challenge,user); this
-- migration additionally prevents edits to the submitted answer while allowing
-- normal engagement metadata (likes/comments) to continue changing.
CREATE UNIQUE INDEX IF NOT EXISTS posts_daily_challenge_one_submission_per_user
  ON public.posts(daily_challenge_id,user_id)
  WHERE daily_challenge_id IS NOT NULL;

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
REVOKE ALL ON FUNCTION public.validate_daily_challenge_post() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS validate_daily_challenge_post_trigger ON public.posts;
CREATE TRIGGER validate_daily_challenge_post_trigger
  BEFORE INSERT OR UPDATE OF title,text,description,image_url,image_urls,video_urls,video_thumbnail_url,
    daily_challenge_id,user_id,category,visibility,state,lga,ward
  ON public.posts FOR EACH ROW EXECUTE FUNCTION public.validate_daily_challenge_post();

COMMENT ON INDEX public.posts_daily_challenge_one_submission_per_user IS
  'Enforces exactly one challenge entry per user per challenge; challenge entry content is immutable after insert.';

-- A participant cannot delete the entry to evade the one-entry-per-challenge
-- rule. Moderation/account maintenance through the trusted service role may.
CREATE OR REPLACE FUNCTION public.guard_daily_challenge_submission_delete()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.daily_challenge_id IS NOT NULL
     AND COALESCE(auth.role(),'') <> 'service_role' THEN
    RAISE EXCEPTION 'A submitted challenge entry cannot be deleted'
      USING ERRCODE='23514';
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_daily_challenge_submission_delete() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_daily_challenge_submission_delete_trigger ON public.posts;
CREATE TRIGGER guard_daily_challenge_submission_delete_trigger
  BEFORE DELETE ON public.posts FOR EACH ROW
  EXECUTE FUNCTION public.guard_daily_challenge_submission_delete();
