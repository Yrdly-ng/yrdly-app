-- The reward budget must cover the estimated cost of every configured winner.
-- Keep this invariant in Postgres as well as the admin API; guard the constraint so
-- this migration remains safe if an environment has already received the rule.
DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'daily_challenge_reward_budget_covers_winners'
       AND conrelid = 'public.daily_challenge_rewards'::regclass
  ) THEN
    ALTER TABLE public.daily_challenge_rewards
      ADD CONSTRAINT daily_challenge_reward_budget_covers_winners
      CHECK (
        value_kobo IS NOT NULL
        AND value_kobo >= 10000
        AND budget_kobo::bigint >= value_kobo::bigint * winner_count::bigint
      );
  END IF;
END;
$migration$;
