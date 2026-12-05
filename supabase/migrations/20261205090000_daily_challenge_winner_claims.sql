-- Secure winner claim details and recipient receipt acknowledgement.
-- Bank details are application-encrypted with a Vercel server-only AES-256-GCM key.
ALTER TABLE public.daily_challenge_winners
  ADD COLUMN IF NOT EXISTS recipient_confirmed_received_at timestamptz;

ALTER TABLE public.daily_challenge_reward_audit
  DROP CONSTRAINT IF EXISTS daily_challenge_reward_audit_action_check;
ALTER TABLE public.daily_challenge_reward_audit
  ADD CONSTRAINT daily_challenge_reward_audit_action_check CHECK (action IN (
    'challenge_reward_approved','winner_approved','winner_rejected','recipient_verified',
    'cash_recipient_details_confirmed','airtime_data_fulfilled','cash_transfer_submitted',
    'cash_transfer_confirmed','fulfilment_failed','fulfilment_cancelled',
    'payout_claim_submitted','payout_details_accessed','payout_details_erased',
    'recipient_confirmed_received'
  ));

CREATE TABLE IF NOT EXISTS public.daily_challenge_reward_claims (
  winner_id uuid PRIMARY KEY REFERENCES public.daily_challenge_winners(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  reward_type text NOT NULL CHECK (reward_type IN ('airtime','data','cash')),
  network text CHECK (network IS NULL OR network IN ('MTN','Airtel','Glo','9mobile')),
  phone_confirmed_at timestamptz,
  bank_payload_ciphertext text,
  account_last4 text CHECK (account_last4 IS NULL OR account_last4 ~ '^[0-9]{4}
  claimed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (reward_type IN ('airtime','data') AND network IS NOT NULL AND phone_confirmed_at IS NOT NULL
      AND bank_payload_ciphertext IS NULL AND account_last4 IS NULL)
    OR
    (reward_type = 'cash' AND network IS NULL AND phone_confirmed_at IS NULL
      AND ((bank_payload_ciphertext IS NOT NULL AND account_last4 IS NOT NULL AND bank_payload_erased_at IS NULL)
        OR (bank_payload_ciphertext IS NULL AND account_last4 IS NULL AND bank_payload_erased_at IS NOT NULL)))
  )
);
CREATE INDEX IF NOT EXISTS daily_challenge_reward_claims_user_idx
  ON public.daily_challenge_reward_claims(user_id, claimed_at DESC);
ALTER TABLE public.daily_challenge_reward_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenge_reward_claims FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_challenge_reward_claims TO service_role;

CREATE TABLE IF NOT EXISTS public.daily_challenge_reward_claim_access_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  winner_id uuid NOT NULL REFERENCES public.daily_challenge_winners(id) ON DELETE CASCADE,
  admin_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  purpose text NOT NULL CHECK (purpose IN ('cash_payout_review')),
  accessed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.daily_challenge_reward_claim_access_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenge_reward_claim_access_logs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_challenge_reward_claim_access_logs TO service_role;

COMMENT ON TABLE public.daily_challenge_reward_claims IS
  'Private winner payout claims. Bank beneficiary details are AES-256-GCM encrypted by the application; only masked account suffix is stored separately. Access is server-mediated and audited.';
COMMENT ON COLUMN public.daily_challenge_reward_claims.bank_payload_ciphertext IS
  'AES-256-GCM encrypted JSON containing bank name, beneficiary name and account number. Never expose via ordinary APIs.';
COMMENT ON COLUMN public.daily_challenge_winners.recipient_confirmed_received_at IS
  'Timestamp when the winner personally acknowledged receipt of their reward.';

CREATE OR REPLACE FUNCTION public.notify_daily_challenge_reward_winner_transition()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  configured_reward_type text;
  notification_title text;
  notification_message text;
  notification_status text;
  notification_url text;
BEGIN
  SELECT reward_type INTO configured_reward_type
    FROM public.daily_challenge_rewards WHERE id=NEW.reward_id;
  IF OLD.approval_status IS DISTINCT FROM NEW.approval_status THEN
    notification_status := NEW.approval_status;
    IF NEW.approval_status = 'approved' THEN
      notification_title := 'You won a YRDLY Daily Challenge';
      notification_message := 'You have been selected as a winner. Confirm your reward details to receive your prize.';
      notification_url := '/challenges/claim/'||NEW.id::text;
    ELSIF NEW.approval_status = 'rejected' THEN
      notification_title := 'Daily Challenge reward update';
      notification_message := 'We could not approve this reward. Please contact YRDLY support if you need help.';
      notification_url := '/challenges/'||NEW.challenge_id::text;
    END IF;
    IF notification_title IS NOT NULL THEN
      BEGIN
        INSERT INTO public.notifications(user_id,type,title,message,related_id,related_type,data)
        VALUES (NEW.user_id,'daily_challenge_reward',notification_title,notification_message,
          NEW.challenge_id,'daily_challenge',jsonb_build_object('challengeId',NEW.challenge_id,
          'winnerId',NEW.id,'rewardType',configured_reward_type,'status',notification_status,
          'url',notification_url));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'Daily Challenge approval notification could not be recorded for winner %: %',NEW.id,SQLERRM;
      END;
    END IF;
  END IF;
  notification_title := NULL;
  notification_message := NULL;
  notification_url := NULL;
  IF OLD.delivery_status IS DISTINCT FROM NEW.delivery_status THEN
    IF NEW.delivery_status = 'delivered' THEN
      notification_title := 'Your YRDLY reward has been sent';
      notification_message := 'YRDLY has recorded your reward as sent. Open the claim page to confirm you received it.';
      notification_url := '/challenges/claim/'||NEW.id::text;
    ELSIF NEW.delivery_status = 'failed' THEN
      notification_title := 'Your YRDLY reward needs attention';
      notification_message := 'We are reviewing a problem with delivering your reward. Our team will follow up.';
      notification_url := '/challenges/claim/'||NEW.id::text;
    END IF;
    IF notification_title IS NOT NULL THEN
      BEGIN
        INSERT INTO public.notifications(user_id,type,title,message,related_id,related_type,data)
        VALUES (NEW.user_id,'daily_challenge_reward',notification_title,notification_message,
          NEW.challenge_id,'daily_challenge',jsonb_build_object('challengeId',NEW.challenge_id,
          'winnerId',NEW.id,'rewardType',configured_reward_type,'status',NEW.delivery_status,
          'url',notification_url));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'Daily Challenge fulfilment notification could not be recorded for winner %: %',NEW.id,SQLERRM;
      END;
    END IF;
  END IF;
  IF OLD.recipient_confirmed_received_at IS DISTINCT FROM NEW.recipient_confirmed_received_at
     AND NEW.recipient_confirmed_received_at IS NOT NULL THEN
    BEGIN
      INSERT INTO public.notifications(user_id,type,title,message,related_id,related_type,data)
      VALUES (NEW.user_id,'daily_challenge_reward','Thanks for confirming your prize',
        'Your receipt confirmation has been recorded. Thank you for taking part in YRDLY Daily Challenges.',
        NEW.challenge_id,'daily_challenge',jsonb_build_object('challengeId',NEW.challenge_id,
        'winnerId',NEW.id,'rewardType',configured_reward_type,'status','recipient_confirmed_received',
        'url','/challenges/'||NEW.challenge_id::text));
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Daily Challenge receipt notification could not be recorded for winner %: %',NEW.id,SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_daily_challenge_reward_winner_transition() FROM PUBLIC, anon, authenticated;
),
  bank_payload_erased_at timestamptz,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (reward_type IN ('airtime','data') AND network IS NOT NULL AND phone_confirmed_at IS NOT NULL
      AND bank_payload_ciphertext IS NULL AND account_last4 IS NULL)
    OR
    (reward_type = 'cash' AND network IS NULL AND phone_confirmed_at IS NULL
      AND bank_payload_ciphertext IS NOT NULL AND account_last4 IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS daily_challenge_reward_claims_user_idx
  ON public.daily_challenge_reward_claims(user_id, claimed_at DESC);
ALTER TABLE public.daily_challenge_reward_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenge_reward_claims FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_challenge_reward_claims TO service_role;

CREATE TABLE IF NOT EXISTS public.daily_challenge_reward_claim_access_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  winner_id uuid NOT NULL REFERENCES public.daily_challenge_winners(id) ON DELETE CASCADE,
  admin_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  purpose text NOT NULL CHECK (purpose IN ('cash_payout_review')),
  accessed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.daily_challenge_reward_claim_access_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_challenge_reward_claim_access_logs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.daily_challenge_reward_claim_access_logs TO service_role;

COMMENT ON TABLE public.daily_challenge_reward_claims IS
  'Private winner payout claims. Bank beneficiary details are AES-256-GCM encrypted by the application; only masked account suffix is stored separately. Access is server-mediated and audited.';
COMMENT ON COLUMN public.daily_challenge_reward_claims.bank_payload_ciphertext IS
  'AES-256-GCM encrypted JSON containing bank name, beneficiary name and account number. Never expose via ordinary APIs.';
COMMENT ON COLUMN public.daily_challenge_winners.recipient_confirmed_received_at IS
  'Timestamp when the winner personally acknowledged receipt of their reward.';

CREATE OR REPLACE FUNCTION public.notify_daily_challenge_reward_winner_transition()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  configured_reward_type text;
  notification_title text;
  notification_message text;
  notification_status text;
  notification_url text;
BEGIN
  SELECT reward_type INTO configured_reward_type
    FROM public.daily_challenge_rewards WHERE id=NEW.reward_id;
  IF OLD.approval_status IS DISTINCT FROM NEW.approval_status THEN
    notification_status := NEW.approval_status;
    IF NEW.approval_status = 'approved' THEN
      notification_title := 'You won a YRDLY Daily Challenge';
      notification_message := 'You have been selected as a winner. Confirm your reward details to receive your prize.';
      notification_url := '/challenges/claim/'||NEW.id::text;
    ELSIF NEW.approval_status = 'rejected' THEN
      notification_title := 'Daily Challenge reward update';
      notification_message := 'We could not approve this reward. Please contact YRDLY support if you need help.';
      notification_url := '/challenges/'||NEW.challenge_id::text;
    END IF;
    IF notification_title IS NOT NULL THEN
      BEGIN
        INSERT INTO public.notifications(user_id,type,title,message,related_id,related_type,data)
        VALUES (NEW.user_id,'daily_challenge_reward',notification_title,notification_message,
          NEW.challenge_id,'daily_challenge',jsonb_build_object('challengeId',NEW.challenge_id,
          'winnerId',NEW.id,'rewardType',configured_reward_type,'status',notification_status,
          'url',notification_url));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'Daily Challenge approval notification could not be recorded for winner %: %',NEW.id,SQLERRM;
      END;
    END IF;
  END IF;
  notification_title := NULL;
  notification_message := NULL;
  notification_url := NULL;
  IF OLD.delivery_status IS DISTINCT FROM NEW.delivery_status THEN
    IF NEW.delivery_status = 'delivered' THEN
      notification_title := 'Your YRDLY reward has been sent';
      notification_message := 'YRDLY has recorded your reward as sent. Open the claim page to confirm you received it.';
      notification_url := '/challenges/claim/'||NEW.id::text;
    ELSIF NEW.delivery_status = 'failed' THEN
      notification_title := 'Your YRDLY reward needs attention';
      notification_message := 'We are reviewing a problem with delivering your reward. Our team will follow up.';
      notification_url := '/challenges/claim/'||NEW.id::text;
    END IF;
    IF notification_title IS NOT NULL THEN
      BEGIN
        INSERT INTO public.notifications(user_id,type,title,message,related_id,related_type,data)
        VALUES (NEW.user_id,'daily_challenge_reward',notification_title,notification_message,
          NEW.challenge_id,'daily_challenge',jsonb_build_object('challengeId',NEW.challenge_id,
          'winnerId',NEW.id,'rewardType',configured_reward_type,'status',NEW.delivery_status,
          'url',notification_url));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'Daily Challenge fulfilment notification could not be recorded for winner %: %',NEW.id,SQLERRM;
      END;
    END IF;
  END IF;
  IF OLD.recipient_confirmed_received_at IS DISTINCT FROM NEW.recipient_confirmed_received_at
     AND NEW.recipient_confirmed_received_at IS NOT NULL THEN
    BEGIN
      INSERT INTO public.notifications(user_id,type,title,message,related_id,related_type,data)
      VALUES (NEW.user_id,'daily_challenge_reward','Thanks for confirming your prize',
        'Your receipt confirmation has been recorded. Thank you for taking part in YRDLY Daily Challenges.',
        NEW.challenge_id,'daily_challenge',jsonb_build_object('challengeId',NEW.challenge_id,
        'winnerId',NEW.id,'rewardType',configured_reward_type,'status','recipient_confirmed_received',
        'url','/challenges/'||NEW.challenge_id::text));
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Daily Challenge receipt notification could not be recorded for winner %: %',NEW.id,SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_daily_challenge_reward_winner_transition() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.erase_daily_challenge_cash_details_after_delivery()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.delivery_status IS DISTINCT FROM NEW.delivery_status AND NEW.delivery_status = 'delivered' THEN
    UPDATE public.daily_challenge_reward_claims
      SET bank_payload_ciphertext = NULL, account_last4 = NULL,
          bank_payload_erased_at = now(), updated_at = now()
      WHERE winner_id = NEW.id AND reward_type = 'cash'
        AND bank_payload_ciphertext IS NOT NULL;
    IF FOUND THEN
      INSERT INTO public.daily_challenge_reward_audit(challenge_id,winner_id,actor_id,action,metadata)
      VALUES (NEW.challenge_id,NEW.id,NULL,'payout_details_erased',
        jsonb_build_object('reason','cash_transfer_confirmed'));
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.erase_daily_challenge_cash_details_after_delivery() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS erase_daily_challenge_cash_details_after_delivery_trigger ON public.daily_challenge_winners;
CREATE TRIGGER erase_daily_challenge_cash_details_after_delivery_trigger
  AFTER UPDATE OF delivery_status ON public.daily_challenge_winners
  FOR EACH ROW EXECUTE FUNCTION public.erase_daily_challenge_cash_details_after_delivery();
