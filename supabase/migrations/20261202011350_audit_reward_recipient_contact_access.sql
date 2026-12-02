-- Keep the winner's phone out of the ordinary admin queue response. Record
-- each explicit, admin-only reveal so fulfilment access is auditable.
CREATE TABLE IF NOT EXISTS public.daily_challenge_reward_contact_access_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  winner_id uuid NOT NULL REFERENCES public.daily_challenge_winners(id) ON DELETE CASCADE,
  admin_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  purpose text NOT NULL DEFAULT 'reward_fulfilment' CHECK (purpose = 'reward_fulfilment'),
  accessed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.daily_challenge_reward_contact_access_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenge_reward_contact_access_logs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_challenge_reward_contact_access_logs TO service_role;
CREATE INDEX IF NOT EXISTS daily_challenge_reward_contact_access_logs_winner_idx
  ON public.daily_challenge_reward_contact_access_logs(winner_id, accessed_at DESC);