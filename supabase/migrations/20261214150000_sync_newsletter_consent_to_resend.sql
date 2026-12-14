-- Reliable retryable sync from YRDLY signup consent to the Resend newsletter segment.
-- Resend remains the source of truth for global unsubscribe/suppression state.

ALTER TABLE public.email_marketing_consents
  ADD COLUMN IF NOT EXISTS resend_sync_status text NOT NULL DEFAULT 'pending'
    CHECK (resend_sync_status IN ('pending', 'synced', 'suppressed', 'failed')),
  ADD COLUMN IF NOT EXISTS resend_sync_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS resend_synced_at timestamptz,
  ADD COLUMN IF NOT EXISTS resend_sync_next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS resend_sync_error_code text;

CREATE INDEX IF NOT EXISTS email_marketing_consents_resend_sync_queue_idx
  ON public.email_marketing_consents (resend_sync_next_attempt_at, created_at)
  WHERE status = 'subscribed'
    AND resend_sync_status IN ('pending', 'failed');

CREATE OR REPLACE FUNCTION private.capture_newsletter_signup_consent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  signup_provider text;
  source_value text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    signup_provider := COALESCE(new.raw_app_meta_data ->> 'provider', 'other');
    source_value := CASE signup_provider
      WHEN 'email' THEN 'email_signup'
      WHEN 'google' THEN 'google_signup'
      WHEN 'apple' THEN 'apple_signup'
      ELSE 'other_signup'
    END;

    IF new.email IS NOT NULL AND btrim(new.email) <> '' THEN
      INSERT INTO public.email_marketing_consents (
        user_id, email, status, consented_at, consent_source, consent_version
      )
      VALUES (
        new.id, lower(btrim(new.email)), 'subscribed', now(),
        source_value, 'yrdly-newsletter-signup-2026-12-14'
      )
      ON CONFLICT (user_id) DO NOTHING;
    END IF;
  ELSIF new.email IS DISTINCT FROM old.email AND new.email IS NOT NULL THEN
    UPDATE public.email_marketing_consents
       SET email = lower(btrim(new.email)),
           resend_sync_status = CASE WHEN status = 'subscribed' THEN 'pending' ELSE resend_sync_status END,
           resend_sync_attempts = CASE WHEN status = 'subscribed' THEN 0 ELSE resend_sync_attempts END,
           resend_sync_next_attempt_at = CASE WHEN status = 'subscribed' THEN now() ELSE resend_sync_next_attempt_at END,
           resend_sync_error_code = CASE WHEN status = 'subscribed' THEN NULL ELSE resend_sync_error_code END
     WHERE user_id = new.id
       AND status = 'subscribed';
  END IF;

  RETURN new;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'sync-yrdly-newsletter-subscribers') THEN
    PERFORM cron.unschedule('sync-yrdly-newsletter-subscribers');
  END IF;
END;
$$;

SELECT cron.schedule(
  'sync-yrdly-newsletter-subscribers',
  '*/5 * * * *',
  $job$
    SELECT net.http_post(
      url := 'https://app.yrdly.ng/api/cron/sync-newsletter-subscribers',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'yrdly_newsletter_sync_secret'
        )
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 15000
    );
  $job$
);

COMMENT ON COLUMN public.email_marketing_consents.resend_sync_status IS
  'Delivery state for the Resend newsletter segment sync; suppressed contacts are never automatically re-subscribed.';
