-- YRDLY Daily Challenge reward operations v2.
-- Adds per-winner approval, cash rewards and two-person cash-transfer confirmation.
-- Bank account numbers are intentionally NOT stored in this application database:
-- cash recipients provide details through YRDLY's approved out-of-band support process.

ALTER TABLE public.daily_challenge_rewards
  DROP CONSTRAINT IF EXISTS daily_challenge_rewards_check,
  DROP CONSTRAINT IF EXISTS daily_challenge_rewards_reward_type_check;

ALTER TABLE public.daily_challenge_rewards
  ADD CONSTRAINT daily_challenge_rewards_reward_type_check
    CHECK (reward_type IN ('airtime','data','cash')),
  ADD CONSTRAINT daily_challenge_rewards_type_details_check
    CHECK (
      (reward_type = 'airtime' AND value_kobo IS NOT NULL AND data_size_mb IS NULL)
      OR (reward_type = 'data' AND value_kobo IS NOT NULL AND data_size_mb IS NOT NULL)
      OR (reward_type = 'cash' AND value_kobo IS NOT NULL AND data_size_mb IS NULL AND network IS NULL)
    );

ALTER TABLE public.daily_challenge_winners
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejected_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS delivery_channel text,
  ADD COLUMN IF NOT EXISTS delivery_amount_kobo integer,
  ADD COLUMN IF NOT EXISTS cash_transfer_confirmed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cash_transfer_confirmed_at timestamptz;

ALTER TABLE public.daily_challenge_winners
  DROP CONSTRAINT IF EXISTS daily_challenge_winners_delivery_status_check,
  ADD CONSTRAINT daily_challenge_winners_delivery_status_check
    CHECK (delivery_status IN ('pending','verified','awaiting_confirmation','delivered','failed','cancelled')),
  ADD CONSTRAINT daily_challenge_winners_approval_status_check
    CHECK (approval_status IN ('pending','approved','rejected')),
  ADD CONSTRAINT daily_challenge_winners_approval_metadata_check
    CHECK (
      (approval_status = 'pending' AND approved_by IS NULL AND approved_at IS NULL AND rejected_by IS NULL AND rejected_at IS NULL)
      OR (approval_status = 'approved' AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND rejected_by IS NULL AND rejected_at IS NULL)
      OR (approval_status = 'rejected' AND rejected_by IS NOT NULL AND rejected_at IS NOT NULL AND rejection_reason IS NOT NULL AND char_length(btrim(rejection_reason)) > 0)
    ),
  ADD CONSTRAINT daily_challenge_winners_delivery_amount_check
    CHECK (delivery_amount_kobo IS NULL OR delivery_amount_kobo > 0),
  ADD CONSTRAINT daily_challenge_winners_delivery_channel_check
    CHECK (delivery_channel IS NULL OR delivery_channel IN ('manual_airtime','manual_data','bank_transfer'));

CREATE INDEX IF NOT EXISTS daily_challenge_winners_approval_idx
  ON public.daily_challenge_winners(approval_status, selected_at DESC);

CREATE TABLE IF NOT EXISTS public.daily_challenge_reward_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id uuid NOT NULL REFERENCES public.daily_challenges(id) ON DELETE CASCADE,
  winner_id uuid REFERENCES public.daily_challenge_winners(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN (
    'winner_approved','winner_rejected','recipient_verified',
    'airtime_data_fulfilled','cash_transfer_submitted','cash_transfer_confirmed',
    'fulfilment_failed','fulfilment_cancelled'
  )),
  reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS daily_challenge_reward_audit_challenge_idx
  ON public.daily_challenge_reward_audit(challenge_id, created_at DESC);
CREATE INDEX IF NOT EXISTS daily_challenge_reward_audit_winner_idx
  ON public.daily_challenge_reward_audit(winner_id, created_at DESC);
ALTER TABLE public.daily_challenge_reward_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenge_reward_audit FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_challenge_reward_audit TO service_role;

CREATE OR REPLACE FUNCTION public.guard_daily_challenge_reward_winner_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  configured_reward_type text;
  configured_reward_value_kobo integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.approval_status <> 'pending' AND NEW.approval_status IS DISTINCT FROM OLD.approval_status THEN
      RAISE EXCEPTION 'Winner approval is final once decided' USING ERRCODE='23514';
    END IF;
    IF OLD.approval_status = 'pending' AND NEW.approval_status = 'approved'
       AND (NEW.approved_by IS NULL OR NEW.approved_at IS NULL) THEN
      RAISE EXCEPTION 'Winner approval requires an authorised approver and timestamp' USING ERRCODE='23514';
    END IF;
    IF OLD.approval_status = 'pending' AND NEW.approval_status = 'rejected'
       AND (NEW.rejected_by IS NULL OR NEW.rejected_at IS NULL OR NULLIF(btrim(NEW.rejection_reason),'') IS NULL) THEN
      RAISE EXCEPTION 'Winner rejection requires an actor, timestamp and reason' USING ERRCODE='23514';
    END IF;

    SELECT r.reward_type,r.value_kobo INTO configured_reward_type,configured_reward_value_kobo
      FROM public.daily_challenge_rewards r WHERE r.id = NEW.reward_id;

    IF NEW.delivery_status = 'awaiting_confirmation' THEN
      IF configured_reward_type <> 'cash'
         OR NEW.approval_status <> 'approved'
         OR NEW.delivery_channel IS DISTINCT FROM 'bank_transfer'
         OR NEW.delivery_amount_kobo IS NULL
         OR NEW.delivery_amount_kobo <> configured_reward_value_kobo
         OR NEW.delivery_reference IS NULL
         OR NULLIF(btrim(NEW.delivery_reference),'') IS NULL
         OR NEW.delivery_updated_by IS NULL THEN
        RAISE EXCEPTION 'Cash transfer submission is incomplete or not approved' USING ERRCODE='23514';
      END IF;
    END IF;

    IF NEW.delivery_status = 'delivered' AND configured_reward_type = 'cash' THEN
      IF OLD.delivery_status <> 'awaiting_confirmation'
         OR NEW.cash_transfer_confirmed_by IS NULL
         OR NEW.cash_transfer_confirmed_at IS NULL
         OR NEW.cash_transfer_confirmed_by = NEW.delivery_updated_by THEN
        RAISE EXCEPTION 'Cash transfer must be confirmed by a different administrator' USING ERRCODE='23514';
      END IF;
    END IF;

    IF NEW.delivery_status = 'delivered' AND configured_reward_type IN ('airtime','data') THEN
      IF NEW.approval_status <> 'approved'
         OR NEW.delivery_reference IS NULL
         OR NULLIF(btrim(NEW.delivery_reference),'') IS NULL
         OR NEW.delivery_channel IS NULL
         OR NEW.delivery_channel NOT IN ('manual_airtime','manual_data') THEN
        RAISE EXCEPTION 'Airtime/data fulfilment requires approval, channel and transaction reference' USING ERRCODE='23514';
      END IF;
    END IF;

    IF NEW.delivery_status IN ('verified','awaiting_confirmation','delivered')
       AND NEW.approval_status <> 'approved' THEN
      RAISE EXCEPTION 'A winner must be approved before fulfilment' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_daily_challenge_reward_winner_transition() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_daily_challenge_reward_winner_transition_trigger ON public.daily_challenge_winners;
CREATE TRIGGER guard_daily_challenge_reward_winner_transition_trigger
  BEFORE UPDATE ON public.daily_challenge_winners
  FOR EACH ROW EXECUTE FUNCTION public.guard_daily_challenge_reward_winner_transition();


CREATE OR REPLACE FUNCTION public.audit_daily_challenge_reward_winner_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  configured_reward_type text;
  actor uuid;
  audit_action text;
BEGIN
  SELECT reward_type INTO configured_reward_type
    FROM public.daily_challenge_rewards WHERE id = NEW.reward_id;

  IF OLD.approval_status IS DISTINCT FROM NEW.approval_status THEN
    IF NEW.approval_status = 'approved' THEN
      actor := NEW.approved_by;
      audit_action := 'winner_approved';
    ELSIF NEW.approval_status = 'rejected' THEN
      actor := NEW.rejected_by;
      audit_action := 'winner_rejected';
    END IF;
    INSERT INTO public.daily_challenge_reward_audit(challenge_id,winner_id,actor_id,action,reason,metadata)
    VALUES (NEW.challenge_id,NEW.id,actor,audit_action,NEW.rejection_reason,
      jsonb_build_object('approval_status',NEW.approval_status));
  END IF;

  IF OLD.delivery_status IS DISTINCT FROM NEW.delivery_status THEN
    audit_action := NULL;
    actor := NEW.delivery_updated_by;
    IF NEW.delivery_status = 'verified' THEN
      audit_action := 'recipient_verified';
    ELSIF NEW.delivery_status = 'awaiting_confirmation' THEN
      audit_action := 'cash_transfer_submitted';
    ELSIF NEW.delivery_status = 'delivered' AND configured_reward_type = 'cash' THEN
      audit_action := 'cash_transfer_confirmed';
      actor := NEW.cash_transfer_confirmed_by;
    ELSIF NEW.delivery_status = 'delivered' THEN
      audit_action := 'airtime_data_fulfilled';
    ELSIF NEW.delivery_status = 'failed' THEN
      audit_action := 'fulfilment_failed';
    ELSIF NEW.delivery_status = 'cancelled' THEN
      audit_action := 'fulfilment_cancelled';
    END IF;
    IF audit_action IS NOT NULL THEN
      INSERT INTO public.daily_challenge_reward_audit(challenge_id,winner_id,actor_id,action,reason,metadata)
      VALUES (NEW.challenge_id,NEW.id,actor,
        audit_action,NEW.delivery_note,
        jsonb_build_object('reward_type',configured_reward_type,
          'delivery_status',NEW.delivery_status,'delivery_channel',NEW.delivery_channel,
          'delivery_amount_kobo',NEW.delivery_amount_kobo));
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_daily_challenge_reward_winner_transition() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS audit_daily_challenge_reward_winner_transition_trigger ON public.daily_challenge_winners;
CREATE TRIGGER audit_daily_challenge_reward_winner_transition_trigger
  AFTER UPDATE ON public.daily_challenge_winners
  FOR EACH ROW EXECUTE FUNCTION public.audit_daily_challenge_reward_winner_transition();

CREATE OR REPLACE FUNCTION public.prevent_daily_challenge_reward_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Reward audit records are append-only' USING ERRCODE='42501';
END;
$$;
REVOKE ALL ON FUNCTION public.prevent_daily_challenge_reward_audit_mutation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS prevent_daily_challenge_reward_audit_mutation_trigger ON public.daily_challenge_reward_audit;
CREATE TRIGGER prevent_daily_challenge_reward_audit_mutation_trigger
  BEFORE UPDATE OR DELETE ON public.daily_challenge_reward_audit
  FOR EACH ROW EXECUTE FUNCTION public.prevent_daily_challenge_reward_audit_mutation();

COMMENT ON TABLE public.daily_challenge_reward_audit IS
  'Private immutable-style audit trail for per-winner approval and manual reward fulfilment actions.';
COMMENT ON COLUMN public.daily_challenge_winners.approval_status IS
  'Per-winner admin decision. A selected winner cannot be fulfilled until explicitly approved.';
COMMENT ON COLUMN public.daily_challenge_winners.cash_transfer_confirmed_by IS
  'Second administrator confirming a manually executed cash transfer; must differ from the submitting operator.';
