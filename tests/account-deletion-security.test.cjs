const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const auditMigration = fs.readFileSync('supabase/migrations/20261207191958_account_deletion_audit.sql', 'utf8');
const erasureMigration = fs.readFileSync('supabase/migrations/20261207192835_account_erasure_tombstone_v2.sql', 'utf8');
const backfillMigration = fs.readFileSync('supabase/migrations/20261207192127_backfill_account_deletion_requests.sql', 'utf8');
const escrowBootstrap = fs.readFileSync('supabase/migrations/20260724120000_add_item_type_to_escrow.sql', 'utf8');
const legacyBaseline = fs.readFileSync('supabase/migrations/20260801120000_restore_legacy_security_tables.sql', 'utf8');
const handler = fs.readFileSync('supabase/functions/process-account-deletion/index.ts', 'utf8');
const requestPage = fs.readFileSync('src/app/(app)/settings/delete-account/page.tsx', 'utf8');
const adminPage = fs.readFileSync('src/app/(app)/admin/requests/page.tsx', 'utf8');

test('deletion queue and storage lookup are service-role only', () => {
  assert.match(auditMigration, /CREATE TABLE IF NOT EXISTS public\.account_deletion_audit/i);
  assert.match(auditMigration, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(auditMigration, /REVOKE ALL ON public\.account_deletion_audit FROM public, anon, authenticated/i);
  assert.match(auditMigration, /GRANT ALL ON public\.account_deletion_audit TO service_role/i);
  assert.match(erasureMigration, /CREATE OR REPLACE FUNCTION public\.list_account_storage_objects/i);
  assert.match(erasureMigration, /REVOKE ALL ON FUNCTION public\.list_account_storage_objects\(uuid\) FROM public, anon, authenticated/i);
  assert.match(erasureMigration, /GRANT EXECUTE ON FUNCTION public\.list_account_storage_objects\(uuid\) TO service_role/i);
  assert.match(erasureMigration, /dispute-evidence.*reports/i);
});

test('erasure revokes auth sessions and keeps a pseudonymous tombstone for retained ledgers', () => {
  assert.match(erasureMigration, /DELETE FROM auth\.one_time_tokens WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.identities WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.mfa_factors WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.mfa_recovery_code_sets WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.oauth_authorizations WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.oauth_consents WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.webauthn_challenges WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.webauthn_credentials WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /UPDATE auth\.scim_users SET user_id = null WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM private\.active_account_sessions WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.refresh_tokens WHERE user_id = p_user_id::text/i);
  assert.match(erasureMigration, /DELETE FROM auth\.sessions WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /UPDATE auth\.users[\s\S]*deleted_at = now\(\)/i);
  assert.match(erasureMigration, /email = v_deleted_email/i);
  assert.match(erasureMigration, /name = 'Deleted User'/i);
  assert.match(erasureMigration, /account_erased_at = now\(\)/i);
  assert.match(erasureMigration, /identity_tombstone_retained/i);
  assert.match(erasureMigration, /CREATE OR REPLACE FUNCTION public\.complete_account_erasure_for_case/i);
  assert.match(erasureMigration, /status = 'completed'/i);
  assert.match(erasureMigration, /CREATE OR REPLACE FUNCTION private\.app_access_is_enabled/i);
  assert.match(erasureMigration, /coalesce\(u\.is_suspended, false\)/i);
  assert.match(erasureMigration, /coalesce\(u\.is_banned, false\)/i);
});

test('edge function requires a live session and admin authorization and checks retention blockers', () => {
  assert.match(handler, /admin\.auth\.getUser\(token\)/);
  assert.match(handler, /authClient\.rpc\("is_current_session_active"\)/);
  assert.match(handler, /Administrator access required/);
  assert.match(handler, /business ownership/);
  assert.match(handler, /active escrow transactions/);
  assert.match(handler, /paid tickets for upcoming events/);
  assert.match(handler, /unsettled challenge rewards/);
  assert.match(handler, /daily_challenge_reward_claims/);
  assert.doesNotMatch(handler, /catalog-items/);
  assert.match(handler, /pending payouts/);
  assert.match(handler, /unsettled challenge rewards/);
  assert.match(handler, /list_account_storage_objects/);
  assert.doesNotMatch(handler, /\["notification_stats", "user_id"\]/);
  assert.match(handler, /admin\.storage\.from\(bucket\)\.remove/);
  assert.match(handler, /admin\.rpc\("complete_account_erasure_for_case"/);
  assert.match(handler, /status: "blocked"/);
  assert.match(handler, /status: "failed"/);
  assert.doesNotMatch(handler, /auth\.admin\.deleteUser/);
});

test('user request and admin completion use the protected Edge Function', () => {
  assert.match(requestPage, /functions\.invoke\('process-account-deletion'/);
  assert.match(requestPage, /body: \{ action: 'request' \}/);
  assert.match(requestPage, /await signOut\(\)/);
  assert.match(adminPage, /functions\.invoke\('process-account-deletion'/);
  assert.match(adminPage, /body: \{ action: 'list' \}/);
  assert.match(adminPage, /body: \{ action: 'finalize', user_id: requestId \}/);
  assert.match(adminPage, /AlertDialogAction/);
  assert.doesNotMatch(requestPage + adminPage, /process-process-account-deletion|functions\.invoke\('account-deletion'/);
});

test('legacy deletion requests are imported into the audited queue and suspended', () => {
  assert.match(backfillMigration, /INSERT INTO public\.account_deletion_audit/i);
  assert.match(backfillMigration, /WHERE u\.delete_requested IS TRUE/i);
  assert.match(backfillMigration, /SET is_suspended = true/i);
  assert.match(backfillMigration, /suspension_reason = 'Account deletion requested'/i);
});

test('fresh preview databases receive the escrow base schema before additive escrow migrations', () => {
  assert.match(escrowBootstrap, /CREATE TABLE IF NOT EXISTS public\.escrow_transactions/);
  assert.match(escrowBootstrap, /CREATE TYPE public\.escrow_status AS ENUM/);
  assert.match(escrowBootstrap, /CREATE TYPE public\.payment_method AS ENUM/);
  assert.match(escrowBootstrap, /CREATE TABLE IF NOT EXISTS public\.catalog_items/);
});

test('clean preview branches restore legacy tables before their RLS migrations', () => {
  for (const table of ['alerts', 'disputes', 'conversations', 'messages']) {
    assert.match(legacyBaseline, new RegExp('CREATE TABLE IF NOT EXISTS public\\\\.' + table));
  }
});
