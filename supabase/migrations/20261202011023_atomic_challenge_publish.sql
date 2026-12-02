-- Publish the challenge and lock its approved YRDLY reward budget in one transaction.
-- This prevents a live giveaway from being published with an unlocked reward budget.
CREATE OR REPLACE FUNCTION public.publish_daily_challenge(
  p_challenge_id uuid,
  p_admin_id uuid
)
RETURNS TABLE(challenge_id uuid, status text, reward_status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $publish$
DECLARE
  challenge_row public.daily_challenges%ROWTYPE;
  reward_row public.daily_challenge_rewards%ROWTYPE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
     WHERE id = p_admin_id AND is_admin IS TRUE
  ) THEN
    RAISE EXCEPTION 'Only an administrator can publish challenges' USING ERRCODE='42501';
  END IF;

  SELECT * INTO challenge_row
    FROM public.daily_challenges
   WHERE id = p_challenge_id
   FOR UPDATE;
  IF NOT FOUND OR challenge_row.status NOT IN ('draft','scheduled')
     OR challenge_row.ends_at <= now() THEN
    RAISE EXCEPTION 'Challenge cannot be published from its current state' USING ERRCODE='23514';
  END IF;

  SELECT * INTO reward_row
    FROM public.daily_challenge_rewards
   WHERE daily_challenge_rewards.challenge_id = p_challenge_id
   FOR UPDATE;
  IF FOUND THEN
    IF reward_row.status <> 'approved' THEN
      RAISE EXCEPTION 'Approve the YRDLY-funded reward before publishing this giveaway' USING ERRCODE='23514';
    END IF;
    UPDATE public.daily_challenge_rewards
       SET status = 'locked'
     WHERE id = reward_row.id;
    reward_row.status := 'locked';
  END IF;

  UPDATE public.daily_challenges
     SET status = CASE WHEN starts_at <= now() THEN 'active' ELSE 'scheduled' END,
         approved_by = p_admin_id,
         approved_at = now(),
         updated_at = now()
   WHERE id = p_challenge_id
   RETURNING * INTO challenge_row;

  RETURN QUERY SELECT challenge_row.id, challenge_row.status, reward_row.status;
END;
$publish$;

REVOKE ALL ON FUNCTION public.publish_daily_challenge(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_daily_challenge(uuid,uuid) TO service_role;
