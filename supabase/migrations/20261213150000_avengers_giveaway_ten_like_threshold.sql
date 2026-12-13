-- Lower the Avengers: Doomsday giveaway like threshold from 20 to 10.
-- Referrals remain 10 and the first-five winner rule is unchanged.
BEGIN;

ALTER TABLE public.avengers_giveaway_campaign
  DROP CONSTRAINT IF EXISTS avengers_giveaway_campaign_likes_required_check;
ALTER TABLE public.avengers_giveaway_campaign
  ADD CONSTRAINT avengers_giveaway_campaign_likes_required_check CHECK (likes_required = 10);

ALTER TABLE public.avengers_giveaway_completions
  DROP CONSTRAINT IF EXISTS avengers_giveaway_completions_likes_at_completion_check;
ALTER TABLE public.avengers_giveaway_completions
  ADD CONSTRAINT avengers_giveaway_completions_likes_at_completion_check CHECK (likes_at_completion >= 10);

UPDATE public.avengers_giveaway_campaign
SET likes_required = 10, updated_at = clock_timestamp()
WHERE id = true;

COMMIT;
