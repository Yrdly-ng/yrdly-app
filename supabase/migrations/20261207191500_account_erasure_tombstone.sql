create table if not exists public.account_erasure_audit (
  id uuid primary key default gen_random_uuid(),
  subject_user_id uuid not null,
  operator_user_id uuid not null,
  requested_at timestamptz,
  completed_at timestamptz not null default now(),
  storage_objects_deleted integer not null default 0,
  outcome text not null default 'completed' check (outcome in ('completed')),
  retained_record_categories text[] not null default array['financial_transactions','escrow_and_disputes','ticketing_and_audit_history']::text[],
  details jsonb not null default '{}'::jsonb
);
alter table public.account_erasure_audit enable row level security;
revoke all on public.account_erasure_audit from anon, authenticated;
grant all on public.account_erasure_audit to service_role;

alter table public.users add column if not exists account_erased_at timestamptz;

create or replace function public.complete_account_erasure(
  p_user_id uuid,
  p_operator_user_id uuid,
  p_storage_objects_deleted integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions, pg_temp
as $$
declare
  v_user public.users%rowtype;
  v_requested_at timestamptz;
  v_deleted_email text;
  v_sessions_deleted integer := 0;
  v_refresh_deleted integer := 0;
begin
  select * into v_user from public.users where id = p_user_id for update;
  if not found then raise exception 'Account not found'; end if;
  if coalesce(v_user.delete_requested, false) is not true then raise exception 'No pending account deletion request exists'; end if;
  if coalesce(v_user.is_admin, false) then raise exception 'Admin accounts require a separate privileged offboarding procedure'; end if;
  v_requested_at := v_user.delete_requested_at;
  v_deleted_email := 'deleted+' || replace(p_user_id::text, '-', '') || '@deleted.yrdly.invalid';

  delete from auth.one_time_tokens where user_id = p_user_id;
  delete from auth.identities where user_id = p_user_id;
  delete from auth.mfa_factors where user_id = p_user_id;
  delete from auth.refresh_tokens where user_id = p_user_id::text;
  get diagnostics v_refresh_deleted = row_count;
  delete from auth.sessions where user_id = p_user_id;
  get diagnostics v_sessions_deleted = row_count;

  update auth.users
  set email = v_deleted_email, phone = null,
      encrypted_password = crypt(gen_random_uuid()::text, gen_salt('bf')),
      raw_user_meta_data = jsonb_build_object('account_deleted', true),
      raw_app_meta_data = jsonb_build_object('account_deleted', true),
      email_confirmed_at = null,
      phone_confirmed_at = null,
      confirmed_at = null,
      banned_until = now() + interval '100 years', deleted_at = now(),
      confirmation_token = '', recovery_token = '',
      email_change_token_new = '', email_change_token_current = '', email_change = '',
      phone_change = '', phone_change_token = null, updated_at = now()
  where id = p_user_id;

  update public.users
  set name = 'Deleted User', email = null, username = null, avatar_url = null,
      bio = null, location = null, friends = '{}'::uuid[], blocked_users = '{}'::uuid[],
      notification_settings = '{}'::jsonb, is_online = false, last_seen = null,
      interests = '{}'::text[], share_location = false, current_location = null,
      location_updated_at = null, discoverable = false, legal_name = null,
      phone = null, phone_verified = false, phone_verified_at = null,
      delete_requested = false, delete_requested_at = null,
      home_state = null, home_lga = null, home_ward = null, home_lat = null, home_lng = null,
      payluk_customer_id = null, home_location_geom = null, nearby_enabled = false,
      is_suspended = true, is_banned = true, status = 'deleted',
      suspension_reason = 'Account erased at user request', suspended_at = now(),
      account_erased_at = now(), updated_at = now()
  where id = p_user_id;

  insert into public.account_erasure_audit (
    subject_user_id, operator_user_id, requested_at, storage_objects_deleted, details
  ) values (
    p_user_id, p_operator_user_id, v_requested_at, greatest(p_storage_objects_deleted, 0),
    jsonb_build_object(
      'sessions_revoked', v_sessions_deleted,
      'refresh_tokens_revoked', v_refresh_deleted,
      'authentication_disabled', true,
      'profile_personal_data_cleared', true,
      'identity_tombstone_retained', true
    )
  );
  return jsonb_build_object(
    'success', true,
    'sessions_revoked', v_sessions_deleted,
    'refresh_tokens_revoked', v_refresh_deleted,
    'storage_objects_deleted', greatest(p_storage_objects_deleted, 0),
    'retained_record_categories', array['financial_transactions','escrow_and_disputes','ticketing_and_audit_history']
  );
end;
$$;
revoke all on function public.complete_account_erasure(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.complete_account_erasure(uuid, uuid, integer) to service_role;

-- The global restrictive RLS policy is installed across application tables.
-- Extend its predicate so a suspended/deleted account loses data access
-- immediately, even while an already-issued JWT is still unexpired. Accounts
-- without a profile row are allowed through so onboarding can create that row.
create or replace function private.app_access_is_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(
      (select enabled from private.app_access_control where singleton = true),
      true
    )
    and not exists (
      select 1
      from public.users u
      where u.id = auth.uid()
        and (
          coalesce(u.is_suspended, false)
          or coalesce(u.is_banned, false)
          or coalesce(u.status, '') in ('suspended', 'banned', 'deleted')
        )
    );
$$;

create or replace function public.complete_account_erasure_for_case(
  p_user_id uuid,
  p_operator_user_id uuid,
  p_storage_objects_deleted integer,
  p_case_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions, pg_temp
as $$
declare
  v_user public.users%rowtype;
  v_requested_at timestamptz;
  v_deleted_email text;
  v_sessions_deleted integer := 0;
  v_refresh_deleted integer := 0;
  v_result jsonb;
begin
  select * into v_user from public.users where id = p_user_id for update;
  if not found then raise exception 'Account not found'; end if;
  if coalesce(v_user.delete_requested, false) is not true then raise exception 'No pending account deletion request exists'; end if;
  if coalesce(v_user.is_admin, false) then raise exception 'Admin accounts require a separate privileged offboarding procedure'; end if;
  v_requested_at := v_user.delete_requested_at;
  v_deleted_email := 'deleted+' || replace(p_user_id::text, '-', '') || '@deleted.yrdly.invalid';

  delete from auth.one_time_tokens where user_id = p_user_id;
  delete from auth.identities where user_id = p_user_id;
  delete from auth.mfa_factors where user_id = p_user_id;
  delete from auth.refresh_tokens where user_id = p_user_id::text;
  get diagnostics v_refresh_deleted = row_count;
  delete from auth.sessions where user_id = p_user_id;
  get diagnostics v_sessions_deleted = row_count;

  update auth.users
  set email = v_deleted_email, phone = null,
      encrypted_password = extensions.crypt(gen_random_uuid()::text, extensions.gen_salt('bf')),
      raw_user_meta_data = jsonb_build_object('account_deleted', true),
      raw_app_meta_data = jsonb_build_object('account_deleted', true),
      email_confirmed_at = null, phone_confirmed_at = null, confirmed_at = null,
      banned_until = now() + interval '100 years', deleted_at = now(),
      confirmation_token = '', recovery_token = '',
      email_change_token_new = '', email_change_token_current = '', email_change = '',
      phone_change = '', phone_change_token = null, updated_at = now()
  where id = p_user_id;

  update public.users
  set name = 'Deleted User', email = null, username = null, avatar_url = null,
      bio = null, location = null, friends = '{}'::uuid[], blocked_users = '{}'::uuid[],
      notification_settings = '{}'::jsonb, is_online = false, last_seen = null,
      interests = '{}'::text[], share_location = false, current_location = null,
      location_updated_at = null, discoverable = false, legal_name = null,
      phone = null, phone_verified = false, phone_verified_at = null,
      delete_requested = false, delete_requested_at = null,
      home_state = null, home_lga = null, home_ward = null, home_lat = null, home_lng = null,
      payluk_customer_id = null, home_location_geom = null, nearby_enabled = false,
      is_suspended = true, is_banned = true, status = 'deleted',
      suspension_reason = 'Account erased at user request', suspended_at = now(),
      account_erased_at = now(), updated_at = now()
  where id = p_user_id;

  v_result := jsonb_build_object(
    'success', true,
    'sessions_revoked', v_sessions_deleted,
    'refresh_tokens_revoked', v_refresh_deleted,
    'storage_objects_deleted', greatest(p_storage_objects_deleted, 0),
    'retained_record_categories', array['financial_transactions','escrow_and_disputes','ticketing_and_audit_history']
  );

  insert into public.account_erasure_audit (
    subject_user_id, operator_user_id, requested_at, storage_objects_deleted, details
  ) values (
    p_user_id, p_operator_user_id, v_requested_at, greatest(p_storage_objects_deleted, 0),
    jsonb_build_object(
      'sessions_revoked', v_sessions_deleted,
      'refresh_tokens_revoked', v_refresh_deleted,
      'authentication_disabled', true,
      'profile_personal_data_cleared', true,
      'identity_tombstone_retained', true,
      'deletion_case_id', p_case_id
    )
  );

  update public.account_deletion_audit
  set status = 'completed',
      processed_at = now(),
      retention_reason = 'Completed financial and moderation records remain pseudonymised against a non-authenticating Deleted User tombstone where retention is required.',
      result = jsonb_build_object(
        'storage_objects_removed', greatest(p_storage_objects_deleted, 0),
        'authentication_disabled', true,
        'identity_tombstone_retained', true,
        'personal_profile_anonymised', true
      ),
      updated_at = now()
  where id = p_case_id and user_id = p_user_id and status = 'processing';

  if not found then raise exception 'Deletion case could not be marked completed'; end if;
  return v_result;
end;
$$;
revoke all on function public.complete_account_erasure_for_case(uuid, uuid, integer, uuid) from public, anon, authenticated;
grant execute on function public.complete_account_erasure_for_case(uuid, uuid, integer, uuid) to service_role;

