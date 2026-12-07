-- Remove residual third-party OAuth and WebAuthn credentials when erasing an account.
-- The Auth row itself is retained only as a pseudonymous, permanently disabled
-- tombstone because public financial ledgers and audit records reference its ID.
CREATE OR REPLACE FUNCTION public.complete_account_erasure_for_case(
  p_user_id uuid,
  p_operator_user_id uuid,
  p_storage_objects_deleted integer,
  p_case_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions, pg_temp
AS $$
DECLARE
  v_user public.users%rowtype;
  v_requested_at timestamptz;
  v_deleted_email text;
  v_sessions_deleted integer := 0;
  v_refresh_deleted integer := 0;
  v_result jsonb;
BEGIN
  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;
  IF coalesce(v_user.delete_requested, false) IS NOT TRUE THEN RAISE EXCEPTION 'No pending account deletion request exists'; END IF;
  IF coalesce(v_user.is_admin, false) THEN RAISE EXCEPTION 'Admin accounts require a separate privileged offboarding procedure'; END IF;
  v_requested_at := v_user.delete_requested_at;
  v_deleted_email := 'deleted+' || replace(p_user_id::text, '-', '') || '@deleted.yrdly.invalid';

  DELETE FROM auth.oauth_authorizations WHERE user_id = p_user_id;
  DELETE FROM auth.oauth_consents WHERE user_id = p_user_id;
  DELETE FROM auth.webauthn_challenges WHERE user_id = p_user_id;
  DELETE FROM auth.webauthn_credentials WHERE user_id = p_user_id;
  DELETE FROM auth.one_time_tokens WHERE user_id = p_user_id;
  DELETE FROM auth.identities WHERE user_id = p_user_id;
  DELETE FROM auth.mfa_factors WHERE user_id = p_user_id;
  DELETE FROM auth.refresh_tokens WHERE user_id = p_user_id::text;
  GET DIAGNOSTICS v_refresh_deleted = ROW_COUNT;
  DELETE FROM auth.sessions WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_sessions_deleted = ROW_COUNT;

  UPDATE auth.users
  SET email = v_deleted_email,
      phone = NULL,
      encrypted_password = extensions.crypt(gen_random_uuid()::text, extensions.gen_salt('bf')),
      raw_user_meta_data = jsonb_build_object('account_deleted', true),
      raw_app_meta_data = jsonb_build_object('account_deleted', true),
      email_confirmed_at = NULL,
      phone_confirmed_at = NULL,
      confirmed_at = NULL,
      banned_until = now() + interval '100 years',
      deleted_at = now(),
      confirmation_token = '',
      recovery_token = '',
      email_change_token_new = '',
      email_change_token_current = '',
      email_change = '',
      phone_change = '',
      phone_change_token = NULL,
      updated_at = now()
  WHERE id = p_user_id;

  UPDATE public.users
  SET name = 'Deleted User',
      email = NULL,
      username = NULL,
      avatar_url = NULL,
      bio = NULL,
      location = NULL,
      friends = '{}'::uuid[],
      blocked_users = '{}'::uuid[],
      notification_settings = '{}'::jsonb,
      is_online = false,
      last_seen = NULL,
      interests = '{}'::text[],
      share_location = false,
      current_location = NULL,
      location_updated_at = NULL,
      discoverable = false,
      legal_name = NULL,
      phone = NULL,
      phone_verified = false,
      phone_verified_at = NULL,
      delete_requested = false,
      delete_requested_at = NULL,
      home_state = NULL,
      home_lga = NULL,
      home_ward = NULL,
      home_lat = NULL,
      home_lng = NULL,
      payluk_customer_id = NULL,
      home_location_geom = NULL,
      nearby_enabled = false,
      is_suspended = true,
      is_banned = true,
      status = 'deleted',
      suspension_reason = 'Account erased at user request',
      suspended_at = now(),
      account_erased_at = now(),
      updated_at = now()
  WHERE id = p_user_id;

  v_result := jsonb_build_object(
    'success', true,
    'sessions_revoked', v_sessions_deleted,
    'refresh_tokens_revoked', v_refresh_deleted,
    'storage_objects_deleted', greatest(p_storage_objects_deleted, 0),
    'retained_record_categories', array['financial_transactions','escrow_and_disputes','ticketing_and_audit_history']
  );

  INSERT INTO public.account_erasure_audit (
    subject_user_id, operator_user_id, requested_at, storage_objects_deleted, details
  ) VALUES (
    p_user_id, p_operator_user_id, v_requested_at, greatest(p_storage_objects_deleted, 0),
    jsonb_build_object(
      'sessions_revoked', v_sessions_deleted,
      'refresh_tokens_revoked', v_refresh_deleted,
      'authentication_disabled', true,
      'provider_identities_removed', true,
      'mfa_factors_removed', true,
      'oauth_grants_removed', true,
      'webauthn_credentials_removed', true,
      'profile_personal_data_cleared', true,
      'identity_tombstone_retained', true,
      'deletion_case_id', p_case_id
    )
  );

  UPDATE public.account_deletion_audit
  SET status = 'completed',
      processed_at = now(),
      retention_reason = 'Completed financial and moderation records remain pseudonymised against a non-authenticating Deleted User tombstone where retention is required.',
      result = jsonb_build_object(
        'storage_objects_removed', greatest(p_storage_objects_deleted, 0),
        'authentication_disabled', true,
        'provider_identities_removed', true,
        'mfa_factors_removed', true,
        'oauth_grants_removed', true,
        'webauthn_credentials_removed', true,
        'identity_tombstone_retained', true,
        'personal_profile_anonymised', true
      ),
      updated_at = now()
  WHERE id = p_case_id AND user_id = p_user_id AND status = 'processing';

  IF NOT FOUND THEN RAISE EXCEPTION 'Deletion case could not be marked completed'; END IF;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_account_erasure_for_case(uuid, uuid, integer, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_account_erasure_for_case(uuid, uuid, integer, uuid) TO service_role;
