-- The reward budget must cover the estimated cost of every configured winner.
-- Keep this invariant in Postgres as well as the admin API.
ALTER TABLE public.daily_challenge_rewards
  ADD CONSTRAINT daily_challenge_reward_budget_covers_winners
  CHECK (
    value_kobo IS NOT NULL
    AND value_kobo >= 10000
    AND budget_kobo::bigint >= value_kobo::bigint * winner_count::bigint
  );
