-- YRDLY Daily Challenge reward operations v2.
-- Adds per-winner approval, cash rewards and two-person cash-transfer confirmation.
-- Bank account numbers are intentionally NOT stored in this application database:
-- cash recipients provide details through YRDLY's approved out-of-band support process.

ALTER TABLE public.daily_challenge_rewards
  DROP CONSTRAINT IF EXISTS daily_challenge_rewards_check,
  DROP CONSTRAINT IF EXISTS daily_challenge_rewards_reward_type_check,
  DROP CONSTRAINT IF EXISTS daily_challenge_rewards_type_details_check;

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
  DROP CONSTRAINT IF EXISTS daily_challenge_winners_approval_status_check,
  DROP CONSTRAINT IF EXISTS daily_challenge_winners_approval_metadata_check,
  DROP CONSTRAINT IF EXISTS daily_challenge_winners_delivery_amount_check,
  DROP CONSTRAINT IF EXISTS daily_challenge_winners_delivery_channel_check,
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

CREATE UNIQUE INDEX IF NOT EXISTS daily_challenge_winners_delivery_reference_unique
  ON public.daily_challenge_winners(delivery_channel,delivery_reference)
  WHERE delivery_reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.daily_challenge_reward_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id uuid NOT NULL REFERENCES public.daily_challenges(id) ON DELETE CASCADE,
  winner_id uuid REFERENCES public.daily_challenge_winners(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN (
    'challenge_reward_approved','winner_approved','winner_rejected','recipient_verified',
    'airtime_data_fulfilled','cash_transfer_submitted','cash_transfer_confirmed',
    'fulfilment_failed','fulfilment_cancelled'
  )),
  reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.daily_challenge_reward_audit
  DROP CONSTRAINT IF EXISTS daily_challenge_reward_audit_action_check;
ALTER TABLE public.daily_challenge_reward_audit
  ADD CONSTRAINT daily_challenge_reward_audit_action_check CHECK (action IN (
    'challenge_reward_approved','winner_approved','winner_rejected','recipient_verified',
    'airtime_data_fulfilled','cash_transfer_submitted','cash_transfer_confirmed',
    'fulfilment_failed','fulfilment_cancelled'
  ));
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


CREATE OR REPLACE FUNCTION public.guard_approved_daily_challenge_reward_immutability()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
    NEW.status = 'draft' OR
    NEW.challenge_id IS DISTINCT FROM OLD.challenge_id OR
    NEW.funding_source IS DISTINCT FROM OLD.funding_source OR
    NEW.reward_type IS DISTINCT FROM OLD.reward_type OR
    NEW.network IS DISTINCT FROM OLD.network OR
    NEW.data_size_mb IS DISTINCT FROM OLD.data_size_mb OR
    NEW.value_kobo IS DISTINCT FROM OLD.value_kobo OR
    NEW.winner_count IS DISTINCT FROM OLD.winner_count OR
    NEW.budget_kobo IS DISTINCT FROM OLD.budget_kobo OR
    NEW.terms IS DISTINCT FROM OLD.terms OR
    NEW.budget_period IS DISTINCT FROM OLD.budget_period
  ) THEN
    RAISE EXCEPTION 'An approved or committed reward cannot be edited or reset to draft' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_approved_daily_challenge_reward_immutability() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_approved_daily_challenge_reward_immutability_trigger ON public.daily_challenge_rewards;
CREATE TRIGGER guard_approved_daily_challenge_reward_immutability_trigger
  BEFORE UPDATE ON public.daily_challenge_rewards
  FOR EACH ROW EXECUTE FUNCTION public.guard_approved_daily_challenge_reward_immutability();
CREATE OR REPLACE FUNCTION public.audit_daily_challenge_reward_approval()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status='approved' THEN
    INSERT INTO public.daily_challenge_reward_audit(challenge_id,actor_id,action,metadata)
    VALUES (NEW.challenge_id,NEW.approved_by,'challenge_reward_approved',
      jsonb_build_object('reward_type',NEW.reward_type,'value_kobo',NEW.value_kobo,
        'winner_count',NEW.winner_count,'budget_kobo',NEW.budget_kobo,'budget_period',NEW.budget_period));
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_daily_challenge_reward_approval() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS audit_daily_challenge_reward_approval_trigger ON public.daily_challenge_rewards;
CREATE TRIGGER audit_daily_challenge_reward_approval_trigger
  AFTER UPDATE ON public.daily_challenge_rewards
  FOR EACH ROW EXECUTE FUNCTION public.audit_daily_challenge_reward_approval();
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

ALTER TABLE public.daily_challenge_rewards ADD COLUMN IF NOT EXISTS budget_period date;
UPDATE public.daily_challenge_rewards r
SET budget_period = date_trunc('month', c.starts_at AT TIME ZONE 'Africa/Lagos')::date
FROM public.daily_challenges c WHERE c.id = r.challenge_id AND r.budget_period IS NULL;
ALTER TABLE public.daily_challenge_rewards ALTER COLUMN budget_period SET NOT NULL;

CREATE OR REPLACE FUNCTION public.set_daily_challenge_reward_budget_period()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  SELECT date_trunc('month', c.starts_at AT TIME ZONE 'Africa/Lagos')::date
    INTO NEW.budget_period FROM public.daily_challenges c WHERE c.id = NEW.challenge_id;
  IF NEW.budget_period IS NULL THEN
    RAISE EXCEPTION 'Challenge start date is required to allocate its reward budget' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.set_daily_challenge_reward_budget_period() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS set_daily_challenge_reward_budget_period_trigger ON public.daily_challenge_rewards;
CREATE TRIGGER set_daily_challenge_reward_budget_period_trigger
  BEFORE INSERT OR UPDATE OF challenge_id ON public.daily_challenge_rewards
  FOR EACH ROW EXECUTE FUNCTION public.set_daily_challenge_reward_budget_period();

CREATE OR REPLACE FUNCTION public.guard_daily_challenge_reward_budget_month_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  old_period date;
  new_period date;
BEGIN
  old_period := date_trunc('month',OLD.starts_at AT TIME ZONE 'Africa/Lagos')::date;
  new_period := date_trunc('month',NEW.starts_at AT TIME ZONE 'Africa/Lagos')::date;
  IF old_period IS DISTINCT FROM new_period THEN
    IF EXISTS (SELECT 1 FROM public.daily_challenge_rewards r
      WHERE r.challenge_id=NEW.id AND r.status IN ('approved','locked','fulfilled')) THEN
      RAISE EXCEPTION 'A challenge cannot move to another budget month after its reward is approved' USING ERRCODE='23514';
    END IF;
    UPDATE public.daily_challenge_rewards SET budget_period=new_period
      WHERE challenge_id=NEW.id AND status='draft';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_daily_challenge_reward_budget_month_change() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_daily_challenge_reward_budget_month_change_trigger ON public.daily_challenges;
CREATE TRIGGER guard_daily_challenge_reward_budget_month_change_trigger
  BEFORE UPDATE OF starts_at ON public.daily_challenges
  FOR EACH ROW EXECUTE FUNCTION public.guard_daily_challenge_reward_budget_month_change();
CREATE TABLE IF NOT EXISTS public.daily_challenge_reward_monthly_budgets (
  period_start date PRIMARY KEY CHECK (extract(day FROM period_start) = 1),
  budget_kobo bigint NOT NULL CHECK (budget_kobo >= 10000),
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  updated_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.daily_challenge_reward_monthly_budgets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenge_reward_monthly_budgets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_challenge_reward_monthly_budgets TO service_role;

CREATE TABLE IF NOT EXISTS public.daily_challenge_reward_budget_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_start date NOT NULL,
  previous_budget_kobo bigint,
  new_budget_kobo bigint NOT NULL,
  actor_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.daily_challenge_reward_budget_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenge_reward_budget_audit FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_challenge_reward_budget_audit TO service_role;

CREATE OR REPLACE FUNCTION public.audit_daily_challenge_monthly_budget_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.daily_challenge_reward_budget_audit(period_start,previous_budget_kobo,new_budget_kobo,actor_id)
  VALUES (NEW.period_start,CASE WHEN TG_OP='UPDATE' THEN OLD.budget_kobo ELSE NULL END,NEW.budget_kobo,NEW.updated_by);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_daily_challenge_monthly_budget_change() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS audit_daily_challenge_monthly_budget_change_trigger ON public.daily_challenge_reward_monthly_budgets;
CREATE TRIGGER audit_daily_challenge_monthly_budget_change_trigger
  AFTER INSERT OR UPDATE ON public.daily_challenge_reward_monthly_budgets
  FOR EACH ROW EXECUTE FUNCTION public.audit_daily_challenge_monthly_budget_change();

CREATE OR REPLACE FUNCTION public.prevent_daily_challenge_reward_budget_audit_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'Monthly reward budget audit records are append-only' USING ERRCODE='42501';
END;
$$;
REVOKE ALL ON FUNCTION public.prevent_daily_challenge_reward_budget_audit_mutation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS prevent_daily_challenge_reward_budget_audit_mutation_trigger ON public.daily_challenge_reward_budget_audit;
CREATE TRIGGER prevent_daily_challenge_reward_budget_audit_mutation_trigger
  BEFORE UPDATE OR DELETE ON public.daily_challenge_reward_budget_audit
  FOR EACH ROW EXECUTE FUNCTION public.prevent_daily_challenge_reward_budget_audit_mutation();
CREATE OR REPLACE FUNCTION public.set_daily_challenge_monthly_budget(
  p_period_start date, p_budget_kobo bigint, p_admin_id uuid
) RETURNS TABLE(period_start date, budget_kobo bigint, committed_budget_kobo bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  committed bigint;
BEGIN
  IF p_period_start IS NULL OR extract(day FROM p_period_start) <> 1 OR p_budget_kobo < 10000 THEN
    RAISE EXCEPTION 'Monthly reward budget must be at least ₦100 and start on the first day of a month' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=p_admin_id AND u.is_admin IS TRUE) THEN
    RAISE EXCEPTION 'Only an administrator can set the monthly reward budget' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_period_start::text,0));
  SELECT COALESCE(sum(r.budget_kobo),0)::bigint INTO committed
    FROM public.daily_challenge_rewards r
    WHERE r.budget_period=p_period_start AND r.status IN ('approved','locked','fulfilled');
  IF p_budget_kobo < committed THEN
    RAISE EXCEPTION 'Monthly budget cannot be lower than already committed rewards' USING ERRCODE='23514';
  END IF;
  INSERT INTO public.daily_challenge_reward_monthly_budgets(period_start,budget_kobo,created_by,updated_by)
    VALUES (p_period_start,p_budget_kobo,p_admin_id,p_admin_id)
    ON CONFLICT ON CONSTRAINT daily_challenge_reward_monthly_budgets_pkey DO UPDATE SET budget_kobo=EXCLUDED.budget_kobo,updated_by=EXCLUDED.updated_by,updated_at=now();
  RETURN QUERY SELECT p_period_start,p_budget_kobo,committed;
END;
$$;
REVOKE ALL ON FUNCTION public.set_daily_challenge_monthly_budget(date,bigint,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_daily_challenge_monthly_budget(date,bigint,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_daily_challenge_monthly_reward_budgets()
RETURNS TABLE(period_start date,budget_kobo bigint,committed_budget_kobo bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT b.period_start,b.budget_kobo,
    COALESCE(sum(r.budget_kobo) FILTER (WHERE r.status IN ('approved','locked','fulfilled')),0)::bigint
  FROM public.daily_challenge_reward_monthly_budgets b
  LEFT JOIN public.daily_challenge_rewards r ON r.budget_period=b.period_start
  GROUP BY b.period_start,b.budget_kobo
  ORDER BY b.period_start DESC LIMIT 12;
$$;
REVOKE ALL ON FUNCTION public.get_daily_challenge_monthly_reward_budgets() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_daily_challenge_monthly_reward_budgets() TO service_role;
CREATE OR REPLACE FUNCTION public.approve_daily_challenge_reward(
  p_challenge_id uuid, p_admin_id uuid
) RETURNS TABLE(reward_id uuid, status text, budget_period date, challenge_budget_kobo bigint, monthly_budget_kobo bigint, committed_budget_kobo bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  reward_row public.daily_challenge_rewards%ROWTYPE;
  monthly_cap bigint;
  committed bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=p_admin_id AND u.is_admin IS TRUE) THEN
    RAISE EXCEPTION 'Only an administrator can approve a reward' USING ERRCODE='42501';
  END IF;
  SELECT r.* INTO reward_row FROM public.daily_challenge_rewards r
    WHERE r.challenge_id=p_challenge_id FOR UPDATE;
  IF NOT FOUND OR reward_row.status <> 'draft' THEN
    RAISE EXCEPTION 'A draft reward is required before approval' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.daily_challenges c WHERE c.id=p_challenge_id AND c.status IN ('draft','scheduled')) THEN
    RAISE EXCEPTION 'Reward approval is only available before publication' USING ERRCODE='23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(reward_row.budget_period::text,0));
  SELECT b.budget_kobo INTO monthly_cap
    FROM public.daily_challenge_reward_monthly_budgets b
    WHERE b.period_start=reward_row.budget_period FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Set the YRDLY monthly giveaway budget before approving this reward' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(sum(r.budget_kobo),0)::bigint INTO committed
    FROM public.daily_challenge_rewards r
    WHERE r.budget_period=reward_row.budget_period
      AND r.status IN ('approved','locked','fulfilled') AND r.id<>reward_row.id;
  IF committed + reward_row.budget_kobo > monthly_cap THEN
    RAISE EXCEPTION 'This reward exceeds the remaining YRDLY monthly giveaway budget' USING ERRCODE='23514';
  END IF;
  UPDATE public.daily_challenge_rewards r
    SET status='approved',approved_by=p_admin_id,approved_at=now()
    WHERE r.id=reward_row.id;
  RETURN QUERY SELECT reward_row.id,'approved'::text,reward_row.budget_period,
    reward_row.budget_kobo::bigint,monthly_cap,committed+reward_row.budget_kobo;
END;
$$;
REVOKE ALL ON FUNCTION public.approve_daily_challenge_reward(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_daily_challenge_reward(uuid,uuid) TO service_role;

DO $$
DECLARE
  existing_check text;
  existing_expression text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO existing_check
    FROM pg_constraint
    WHERE conrelid='public.notifications'::regclass AND conname='notifications_type_check';
  IF existing_check IS NULL THEN
    RAISE EXCEPTION 'The notifications type allowlist constraint was not found';
  ELSIF position('daily_challenge_reward' IN existing_check) = 0 THEN
    existing_expression := substring(existing_check FROM 8 FOR char_length(existing_check)-8);
    ALTER TABLE public.notifications DROP CONSTRAINT notifications_type_check;
    EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK ((%s) OR type = %L)',
      existing_expression,'daily_challenge_reward');
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_daily_challenge_reward_winner_transition()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  configured_reward_type text;
  notification_title text;
  notification_message text;
  notification_status text;
BEGIN
  SELECT reward_type INTO configured_reward_type
    FROM public.daily_challenge_rewards WHERE id=NEW.reward_id;
  IF OLD.approval_status IS DISTINCT FROM NEW.approval_status THEN
    notification_status := NEW.approval_status;
    IF NEW.approval_status = 'approved' THEN
      notification_title := 'You won a YRDLY Daily Challenge';
      notification_message := 'You have been selected as a winner. YRDLY is preparing your reward.';
    ELSIF NEW.approval_status = 'rejected' THEN
      notification_title := 'Daily Challenge reward update';
      notification_message := 'We could not approve this reward. Please contact YRDLY support if you need help.';
    END IF;
    IF notification_title IS NOT NULL THEN
      BEGIN
        INSERT INTO public.notifications(user_id,type,title,message,related_id,related_type,data)
        VALUES (NEW.user_id,'daily_challenge_reward',notification_title,notification_message,
          NEW.challenge_id,'daily_challenge',jsonb_build_object('challengeId',NEW.challenge_id,
          'winnerId',NEW.id,'rewardType',configured_reward_type,'status',notification_status,
          'url','/challenges/'||NEW.challenge_id::text));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'Daily Challenge approval notification could not be recorded for winner %: %',NEW.id,SQLERRM;
      END;
    END IF;
  END IF;
  notification_title := NULL;
  notification_message := NULL;
  IF OLD.delivery_status IS DISTINCT FROM NEW.delivery_status THEN
    IF NEW.delivery_status = 'delivered' THEN
      notification_title := 'Your YRDLY reward has been fulfilled';
      notification_message := 'Your reward has been sent. Check the phone number or bank account you confirmed with YRDLY.';
    ELSIF NEW.delivery_status = 'failed' THEN
      notification_title := 'Your YRDLY reward needs attention';
      notification_message := 'We are reviewing a problem with delivering your reward. Our team will follow up.';
    END IF;
    IF notification_title IS NOT NULL THEN
      BEGIN
        INSERT INTO public.notifications(user_id,type,title,message,related_id,related_type,data)
        VALUES (NEW.user_id,'daily_challenge_reward',notification_title,notification_message,
          NEW.challenge_id,'daily_challenge',jsonb_build_object('challengeId',NEW.challenge_id,
          'winnerId',NEW.id,'rewardType',configured_reward_type,'status',NEW.delivery_status,
          'url','/challenges/'||NEW.challenge_id::text));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'Daily Challenge fulfilment notification could not be recorded for winner %: %',NEW.id,SQLERRM;
      END;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_daily_challenge_reward_winner_transition() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS notify_daily_challenge_reward_winner_transition_trigger ON public.daily_challenge_winners;
CREATE TRIGGER notify_daily_challenge_reward_winner_transition_trigger
  AFTER UPDATE ON public.daily_challenge_winners
  FOR EACH ROW EXECUTE FUNCTION public.notify_daily_challenge_reward_winner_transition();

COMMENT ON TABLE public.daily_challenge_reward_audit IS
  'Private immutable-style audit trail for per-winner approval and manual reward fulfilment actions.';
COMMENT ON COLUMN public.daily_challenge_winners.approval_status IS
  'Per-winner admin decision. A selected winner cannot be fulfilled until explicitly approved.';
COMMENT ON COLUMN public.daily_challenge_winners.cash_transfer_confirmed_by IS
  'Second administrator confirming a manually executed cash transfer; must differ from the submitting operator.';
