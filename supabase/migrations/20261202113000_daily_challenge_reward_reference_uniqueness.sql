-- Keep manual fulfilment transaction references unique per delivery channel.
-- The main reward-operations migration also creates this index for clean installs;
-- this follow-up covers QA branches that already applied the first migration.
CREATE UNIQUE INDEX IF NOT EXISTS daily_challenge_winners_delivery_reference_unique
  ON public.daily_challenge_winners(delivery_channel,delivery_reference)
  WHERE delivery_reference IS NOT NULL;
