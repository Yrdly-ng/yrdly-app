-- Persist newsletter consent for every newly created YRDLY account.
-- Signup screens disclose that creating an account subscribes the user to newsletters.
-- Existing accounts are intentionally not backfilled: this migration records only
-- consent captured by the current signup experience.

CREATE TABLE IF NOT EXISTS public.email_marketing_consents (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  status text NOT NULL DEFAULT 'subscribed'
    CHECK (status IN ('subscribed', 'unsubscribed')),
  consented_at timestamptz NOT NULL DEFAULT now(),
  consent_source text NOT NULL
    CHECK (consent_source IN ('email_signup', 'google_signup', 'apple_signup', 'other_signup')),
  consent_version text NOT NULL DEFAULT 'yrdly-newsletter-signup-2026-12-14',
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT email_marketing_consents_revocation_consistency
    CHECK (
      (status = 'subscribed' AND revoked_at IS NULL)
      OR (status = 'unsubscribed' AND revoked_at IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS email_marketing_consents_subscribed_email_idx
  ON public.email_marketing_consents (email)
  WHERE status = 'subscribed';

ALTER TABLE public.email_marketing_consents ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.email_marketing_consents TO authenticated;
GRANT ALL ON public.email_marketing_consents TO service_role;

DROP POLICY IF EXISTS "Users can view their own newsletter consent"
  ON public.email_marketing_consents;
CREATE POLICY "Users can view their own newsletter consent"
  ON public.email_marketing_consents
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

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
       SET email = lower(btrim(new.email))
     WHERE user_id = new.id
       AND status = 'subscribed';
  END IF;

  RETURN new;
END;
$$;

REVOKE ALL ON FUNCTION private.capture_newsletter_signup_consent() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.capture_newsletter_signup_consent() FROM anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created_newsletter_consent ON auth.users;
CREATE TRIGGER on_auth_user_created_newsletter_consent
  AFTER INSERT OR UPDATE OF email ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION private.capture_newsletter_signup_consent();

COMMENT ON TABLE public.email_marketing_consents IS
  'Auditable YRDLY newsletter subscription state captured at account signup; unsubscribe must set status=unsubscribed and revoked_at.';
