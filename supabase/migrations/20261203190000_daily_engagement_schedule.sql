-- One admin-selected featured activity per Nigeria-local calendar date.
-- Existing prompt/challenge records and participation tables remain unchanged.
CREATE TABLE IF NOT EXISTS public.daily_engagement_schedule (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  engagement_date date NOT NULL UNIQUE,
  activity_type text NOT NULL CHECK (activity_type IN ('prompt','challenge')),
  prompt_id uuid REFERENCES public.daily_prompts(id) ON DELETE RESTRICT,
  challenge_id uuid REFERENCES public.daily_challenges(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','cancelled')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT daily_engagement_one_content CHECK (
    (activity_type = 'prompt' AND prompt_id IS NOT NULL AND challenge_id IS NULL) OR
    (activity_type = 'challenge' AND challenge_id IS NOT NULL AND prompt_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS daily_engagement_schedule_date_status_idx
  ON public.daily_engagement_schedule(engagement_date,status);
ALTER TABLE public.daily_engagement_schedule ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_engagement_schedule FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.daily_engagement_schedule TO anon, authenticated;
GRANT ALL ON public.daily_engagement_schedule TO service_role;
DROP POLICY IF EXISTS daily_engagement_schedule_public_read ON public.daily_engagement_schedule;
CREATE POLICY daily_engagement_schedule_public_read ON public.daily_engagement_schedule
  FOR SELECT TO anon, authenticated USING (status = 'scheduled');

-- Preserve existing editorial calendars. Prompt rows are seeded first; a same-day
-- conflict is intentionally left for an admin to resolve in the new calendar.
INSERT INTO public.daily_engagement_schedule
  (engagement_date,activity_type,prompt_id,status)
SELECT prompt_date,'prompt',id,'scheduled'
FROM public.daily_prompts
WHERE status='approved'
ON CONFLICT (engagement_date) DO NOTHING;

INSERT INTO public.daily_engagement_schedule
  (engagement_date,activity_type,challenge_id,status)
SELECT (starts_at AT TIME ZONE 'Africa/Lagos')::date,'challenge',id,'scheduled'
FROM public.daily_challenges
WHERE status IN ('scheduled','active') AND scope='national'
ON CONFLICT (engagement_date) DO NOTHING;

-- Once a Lagos calendar day has begun, its selected activity is immutable.
-- An admin may still cancel today's slot as an emergency stop, but cannot swap
-- a Prompt for a Challenge (or vice versa) after the day has started.
CREATE OR REPLACE FUNCTION public.guard_daily_engagement_schedule_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.engagement_date <= (now() AT TIME ZONE 'Africa/Lagos')::date
     AND (
       NEW.engagement_date IS DISTINCT FROM OLD.engagement_date OR
       NEW.activity_type IS DISTINCT FROM OLD.activity_type OR
       NEW.prompt_id IS DISTINCT FROM OLD.prompt_id OR
       NEW.challenge_id IS DISTINCT FROM OLD.challenge_id
     ) THEN
    RAISE EXCEPTION 'Daily engagement selection is locked for this date'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_daily_engagement_schedule_update() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_daily_engagement_schedule_update_trigger ON public.daily_engagement_schedule;
CREATE TRIGGER guard_daily_engagement_schedule_update_trigger
  BEFORE UPDATE ON public.daily_engagement_schedule
  FOR EACH ROW EXECUTE FUNCTION public.guard_daily_engagement_schedule_update();

COMMENT ON TABLE public.daily_engagement_schedule IS
  'Admin-controlled national featured engagement calendar; at most one prompt or challenge per Africa/Lagos date.';
