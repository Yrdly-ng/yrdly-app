-- Cash rewards use a manual, privacy-minimising bank-detail confirmation step.
-- YRDLY stores only the bank name and last four digits, never the full account number.
ALTER TABLE public.daily_challenge_winners
  ADD COLUMN IF NOT EXISTS cash_recipient_bank_name text,
  ADD COLUMN IF NOT EXISTS cash_recipient_account_last4 text,
  ADD COLUMN IF NOT EXISTS cash_recipient_details_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS cash_recipient_details_confirmed_by uuid REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE public.daily_challenge_winners
  DROP CONSTRAINT IF EXISTS daily_challenge_winners_cash_recipient_details_check;
ALTER TABLE public.daily_challenge_winners
  ADD CONSTRAINT daily_challenge_winners_cash_recipient_details_check CHECK (
    (cash_recipient_details_confirmed_at IS NULL
      AND cash_recipient_details_confirmed_by IS NULL
      AND cash_recipient_bank_name IS NULL
      AND cash_recipient_account_last4 IS NULL)
    OR
    (cash_recipient_details_confirmed_at IS NOT NULL
      AND cash_recipient_details_confirmed_by IS NOT NULL
      AND NULLIF(btrim(cash_recipient_bank_name),'') IS NOT NULL
      AND char_length(cash_recipient_bank_name) <= 80
      AND cash_recipient_account_last4 ~ '^[0-9]{4}
  );

ALTER TABLE public.daily_challenge_reward_audit
  DROP CONSTRAINT IF EXISTS daily_challenge_reward_audit_action_check;
ALTER TABLE public.daily_challenge_reward_audit
  ADD CONSTRAINT daily_challenge_reward_audit_action_check CHECK (action IN (
    'challenge_reward_approved','winner_approved','winner_rejected','recipient_verified',
    'cash_recipient_details_confirmed','airtime_data_fulfilled','cash_transfer_submitted',
    'cash_transfer_confirmed','fulfilment_failed','fulfilment_cancelled'
  ));

CREATE OR REPLACE FUNCTION public.guard_daily_challenge_reward_winner_transition()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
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
    IF NEW.cash_recipient_details_confirmed_at IS NOT NULL AND (
      configured_reward_type <> 'cash' OR NEW.approval_status <> 'approved'
    ) THEN
      RAISE EXCEPTION 'Only approved cash winners can have confirmed bank details' USING ERRCODE='23514';
    END IF;

    IF OLD.cash_recipient_details_confirmed_at IS NOT NULL AND (
      NEW.cash_recipient_details_confirmed_at IS DISTINCT FROM OLD.cash_recipient_details_confirmed_at OR
      NEW.cash_recipient_details_confirmed_by IS DISTINCT FROM OLD.cash_recipient_details_confirmed_by OR
      NEW.cash_recipient_bank_name IS DISTINCT FROM OLD.cash_recipient_bank_name OR
      NEW.cash_recipient_account_last4 IS DISTINCT FROM OLD.cash_recipient_account_last4
    ) THEN
      RAISE EXCEPTION 'Confirmed cash recipient details cannot be edited' USING ERRCODE='23514';
    END IF;

    IF NEW.delivery_status = 'verified' AND configured_reward_type = 'cash' THEN
      IF NEW.approval_status <> 'approved'
         OR NEW.cash_recipient_details_confirmed_at IS NULL
         OR NEW.cash_recipient_details_confirmed_by IS NULL
         OR NULLIF(btrim(NEW.cash_recipient_bank_name),'') IS NULL
         OR NEW.cash_recipient_account_last4 !~ '^[0-9]{4}$' THEN
        RAISE EXCEPTION 'Cash recipient bank details must be confirmed before fulfilment' USING ERRCODE='23514';
      END IF;
    END IF;

    IF NEW.delivery_status = 'awaiting_confirmation' THEN
      IF configured_reward_type <> 'cash'
         OR NEW.approval_status <> 'approved'
         OR NEW.cash_recipient_details_confirmed_at IS NULL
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
         OR NEW.cash_recipient_details_confirmed_at IS NULL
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

CREATE OR REPLACE FUNCTION public.audit_daily_challenge_reward_winner_transition()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  configured_reward_type text;
  actor uuid;
  audit_action text;
BEGIN
  SELECT reward_type INTO configured_reward_type
    FROM public.daily_challenge_rewards WHERE id=NEW.reward_id;

  IF OLD.approval_status IS DISTINCT FROM NEW.approval_status THEN
    actor := CASE WHEN NEW.approval_status='approved' THEN NEW.approved_by ELSE NEW.rejected_by END;
    audit_action := CASE WHEN NEW.approval_status='approved' THEN 'winner_approved' ELSE 'winner_rejected' END;
    INSERT INTO public.daily_challenge_reward_audit(challenge_id,winner_id,actor_id,action,reason,metadata)
    VALUES (NEW.challenge_id,NEW.id,actor,audit_action,NEW.rejection_reason,
      jsonb_build_object('approval_status',NEW.approval_status));
  END IF;

  IF OLD.cash_recipient_details_confirmed_at IS DISTINCT FROM NEW.cash_recipient_details_confirmed_at
     AND NEW.cash_recipient_details_confirmed_at IS NOT NULL THEN
    INSERT INTO public.daily_challenge_reward_audit(challenge_id,winner_id,actor_id,action,metadata)
    VALUES (NEW.challenge_id,NEW.id,NEW.cash_recipient_details_confirmed_by,'cash_recipient_details_confirmed',
      jsonb_build_object('bank_name',NEW.cash_recipient_bank_name,'account_last4',NEW.cash_recipient_account_last4));
  END IF;

  IF OLD.delivery_status IS DISTINCT FROM NEW.delivery_status THEN
    actor := NEW.delivery_updated_by;
    audit_action := NULL;
    IF NEW.delivery_status='verified' THEN audit_action := 'recipient_verified';
    ELSIF NEW.delivery_status='awaiting_confirmation' THEN audit_action := 'cash_transfer_submitted';
    ELSIF NEW.delivery_status='delivered' AND configured_reward_type='cash' THEN
      audit_action := 'cash_transfer_confirmed'; actor := NEW.cash_transfer_confirmed_by;
    ELSIF NEW.delivery_status='delivered' THEN audit_action := 'airtime_data_fulfilled';
    ELSIF NEW.delivery_status='failed' THEN audit_action := 'fulfilment_failed';
    ELSIF NEW.delivery_status='cancelled' THEN audit_action := 'fulfilment_cancelled';
    END IF;
    IF audit_action IS NOT NULL THEN
      INSERT INTO public.daily_challenge_reward_audit(challenge_id,winner_id,actor_id,action,reason,metadata)
      VALUES (NEW.challenge_id,NEW.id,actor,audit_action,NEW.delivery_note,
        jsonb_build_object('reward_type',configured_reward_type,'delivery_status',NEW.delivery_status,
          'delivery_channel',NEW.delivery_channel,'delivery_amount_kobo',NEW.delivery_amount_kobo));
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_daily_challenge_reward_winner_transition() FROM PUBLIC, anon, authenticated;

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
)
  );

ALTER TABLE public.daily_challenge_reward_audit
  DROP CONSTRAINT IF EXISTS daily_challenge_reward_audit_action_check;
ALTER TABLE public.daily_challenge_reward_audit
  ADD CONSTRAINT daily_challenge_reward_audit_action_check CHECK (action IN (
    'challenge_reward_approved','winner_approved','winner_rejected','recipient_verified',
    'cash_recipient_details_confirmed','airtime_data_fulfilled','cash_transfer_submitted',
    'cash_transfer_confirmed','fulfilment_failed','fulfilment_cancelled'
  ));

CREATE OR REPLACE FUNCTION public.guard_daily_challenge_reward_winner_transition()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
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

    IF OLD.cash_recipient_details_confirmed_at IS NOT NULL AND (
      NEW.cash_recipient_details_confirmed_at IS DISTINCT FROM OLD.cash_recipient_details_confirmed_at OR
      NEW.cash_recipient_details_confirmed_by IS DISTINCT FROM OLD.cash_recipient_details_confirmed_by OR
      NEW.cash_recipient_bank_name IS DISTINCT FROM OLD.cash_recipient_bank_name OR
      NEW.cash_recipient_account_last4 IS DISTINCT FROM OLD.cash_recipient_account_last4
    ) THEN
      RAISE EXCEPTION 'Confirmed cash recipient details cannot be edited' USING ERRCODE='23514';
    END IF;

    IF NEW.delivery_status = 'verified' AND configured_reward_type = 'cash' THEN
      IF NEW.approval_status <> 'approved'
         OR NEW.cash_recipient_details_confirmed_at IS NULL
         OR NEW.cash_recipient_details_confirmed_by IS NULL
         OR NULLIF(btrim(NEW.cash_recipient_bank_name),'') IS NULL
         OR NEW.cash_recipient_account_last4 !~ '^[0-9]{4}$' THEN
        RAISE EXCEPTION 'Cash recipient bank details must be confirmed before fulfilment' USING ERRCODE='23514';
      END IF;
    END IF;

    IF NEW.delivery_status = 'awaiting_confirmation' THEN
      IF configured_reward_type <> 'cash'
         OR NEW.approval_status <> 'approved'
         OR NEW.cash_recipient_details_confirmed_at IS NULL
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
         OR NEW.cash_recipient_details_confirmed_at IS NULL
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

CREATE OR REPLACE FUNCTION public.audit_daily_challenge_reward_winner_transition()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  configured_reward_type text;
  actor uuid;
  audit_action text;
BEGIN
  SELECT reward_type INTO configured_reward_type
    FROM public.daily_challenge_rewards WHERE id=NEW.reward_id;

  IF OLD.approval_status IS DISTINCT FROM NEW.approval_status THEN
    actor := CASE WHEN NEW.approval_status='approved' THEN NEW.approved_by ELSE NEW.rejected_by END;
    audit_action := CASE WHEN NEW.approval_status='approved' THEN 'winner_approved' ELSE 'winner_rejected' END;
    INSERT INTO public.daily_challenge_reward_audit(challenge_id,winner_id,actor_id,action,reason,metadata)
    VALUES (NEW.challenge_id,NEW.id,actor,audit_action,NEW.rejection_reason,
      jsonb_build_object('approval_status',NEW.approval_status));
  END IF;

  IF OLD.cash_recipient_details_confirmed_at IS DISTINCT FROM NEW.cash_recipient_details_confirmed_at
     AND NEW.cash_recipient_details_confirmed_at IS NOT NULL THEN
    INSERT INTO public.daily_challenge_reward_audit(challenge_id,winner_id,actor_id,action,metadata)
    VALUES (NEW.challenge_id,NEW.id,NEW.cash_recipient_details_confirmed_by,'cash_recipient_details_confirmed',
      jsonb_build_object('bank_name',NEW.cash_recipient_bank_name,'account_last4',NEW.cash_recipient_account_last4));
  END IF;

  IF OLD.delivery_status IS DISTINCT FROM NEW.delivery_status THEN
    actor := NEW.delivery_updated_by;
    audit_action := NULL;
    IF NEW.delivery_status='verified' THEN audit_action := 'recipient_verified';
    ELSIF NEW.delivery_status='awaiting_confirmation' THEN audit_action := 'cash_transfer_submitted';
    ELSIF NEW.delivery_status='delivered' AND configured_reward_type='cash' THEN
      audit_action := 'cash_transfer_confirmed'; actor := NEW.cash_transfer_confirmed_by;
    ELSIF NEW.delivery_status='delivered' THEN audit_action := 'airtime_data_fulfilled';
    ELSIF NEW.delivery_status='failed' THEN audit_action := 'fulfilment_failed';
    ELSIF NEW.delivery_status='cancelled' THEN audit_action := 'fulfilment_cancelled';
    END IF;
    IF audit_action IS NOT NULL THEN
      INSERT INTO public.daily_challenge_reward_audit(challenge_id,winner_id,actor_id,action,reason,metadata)
      VALUES (NEW.challenge_id,NEW.id,actor,audit_action,NEW.delivery_note,
        jsonb_build_object('reward_type',configured_reward_type,'delivery_status',NEW.delivery_status,
          'delivery_channel',NEW.delivery_channel,'delivery_amount_kobo',NEW.delivery_amount_kobo));
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_daily_challenge_reward_winner_transition() FROM PUBLIC, anon, authenticated;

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
