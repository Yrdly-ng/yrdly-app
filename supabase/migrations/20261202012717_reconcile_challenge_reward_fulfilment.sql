-- Serialize reward fulfilment reconciliation so concurrent final deliveries cannot
-- leave a fully delivered giveaway permanently marked as locked.
CREATE OR REPLACE FUNCTION public.reconcile_daily_challenge_reward_fulfilment(p_challenge_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  reward_state text;
  total_winners integer;
  outstanding_winners integer;
BEGIN
  SELECT status INTO reward_state
  FROM public.daily_challenge_rewards
  WHERE challenge_id = p_challenge_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'no_reward';
  END IF;

  SELECT count(*)::integer,
         count(*) FILTER (WHERE delivery_status <> 'delivered')::integer
  INTO total_winners, outstanding_winners
  FROM public.daily_challenge_winners
  WHERE challenge_id = p_challenge_id;

  IF total_winners = 0 THEN
    RETURN reward_state;
  END IF;

  IF outstanding_winners = 0 AND reward_state = 'locked' THEN
    UPDATE public.daily_challenge_rewards
    SET status = 'fulfilled'
    WHERE challenge_id = p_challenge_id
      AND status = 'locked';
    RETURN 'fulfilled';
  END IF;

  RETURN reward_state;
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_daily_challenge_reward_fulfilment(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_daily_challenge_reward_fulfilment(uuid)
  TO service_role;