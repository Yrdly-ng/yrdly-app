-- Permit account erasure to scrub private reward delivery credentials for
-- completed/cancelled airtime and data rewards while retaining the financial
-- claim/audit row in pseudonymous form.
ALTER TABLE public.daily_challenge_reward_claims
  DROP CONSTRAINT IF EXISTS daily_challenge_reward_claims_check;

ALTER TABLE public.daily_challenge_reward_claims
  ADD CONSTRAINT daily_challenge_reward_claims_check
  CHECK (
    (
      reward_type = ANY (ARRAY['airtime'::text, 'data'::text])
      AND (
        (
          network IS NOT NULL
          AND phone_confirmed_at IS NOT NULL
          AND phone_fingerprint IS NOT NULL
          AND bank_payload_ciphertext IS NULL
          AND account_last4 IS NULL
          AND bank_payload_erased_at IS NULL
        )
        OR (
          network IS NULL
          AND phone_confirmed_at IS NULL
          AND phone_fingerprint IS NULL
          AND bank_payload_ciphertext IS NULL
          AND account_last4 IS NULL
          AND bank_payload_erased_at IS NOT NULL
        )
      )
    )
    OR (
      reward_type = 'cash'::text
      AND network IS NULL
      AND phone_confirmed_at IS NULL
      AND phone_fingerprint IS NULL
      AND (
        (
          bank_payload_ciphertext IS NOT NULL
          AND account_last4 IS NOT NULL
          AND bank_payload_erased_at IS NULL
        )
        OR (
          bank_payload_ciphertext IS NULL
          AND account_last4 IS NULL
          AND bank_payload_erased_at IS NOT NULL
        )
      )
    )
  );
