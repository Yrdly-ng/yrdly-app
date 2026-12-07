const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const auditMigration = fs.readFileSync('supabase/migrations/20261207190000_account_deletion_audit.sql', 'utf8');
const erasureMigration = fs.readFileSync('supabase/migrations/20261207191500_account_erasure_tombstone.sql', 'utf8');
const backfillMigration = fs.readFileSync('supabase/migrations/20261207193000_backfill_account_deletion_requests.sql', 'utf8');
const handler = fs.readFileSync('supabase/functions/process-account-deletion/index.ts', 'utf8');
const requestPage = fs.readFileSync('src/app/(app)/settings/delete-account/page.tsx', 'utf8');
const adminPage = fs.readFileSync('src/app/(app)/admin/requests/page.tsx', 'utf8');

test('deletion queue and storage lookup are service-role only', () => {
  assert.match(auditMigration, /CREATE TABLE IF NOT EXISTS public\.account_deletion_audit/);
  assert.match(auditMigration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(auditMigration, /REVOKE ALL ON public\.account_deletion_audit FROM public, anon, authenticated/);
  assert.match(auditMigration, /GRANT ALL ON public\.account_deletion_audit TO service_role/);
  assert.match(erasureMigration, /CREATE OR REPLACE FUNCTION public\.list_account_storage_objects/);
  assert.match(erasureMigration, /REVOKE ALL ON FUNCTION public\.list_account_storage_objects\(uuid\) FROM public, anon, authenticated/);
  assert.match(erasureMigration, /GRANT EXECUTE ON FUNCTION public\.list_account_storage_objects\(uuid\) TO service_role/);
  assert.match(erasureMigration, /dispute-evidence.*reports/);
});

test('erasure revokes auth sessions and keeps a pseudonymous tombstone for retained ledgers', () => {
  assert.match(erasureMigration, /DELETE FROM auth\.one_time_tokens WHERE user_id = p_user_id/);
  assert.match(erasureMigration, /DELETE FROM auth\.identities WHERE user_id = p_user_id/);
  assert.match(erasureMigration, /DELETE FROM auth\.mfa_factors WHERE user_id = p_user_id/);
  assert.match(erasureMigration, /DELETE FROM auth\.refresh_tokens WHERE user_id = p_user_id::text/);
  assert.match(erasureMigration, /DELETE FROM auth\.sessions WHERE user_id = p_user_id/);
  assert.match(erasureMigration, /UPDATE auth\.users[\s\S]*deleted_at = now\(\)/);
  assert.match(erasureMigration, /email = v_deleted_email/);
  assert.match(erasureMigration, /name = 'Deleted User'/);
  assert.match(erasureMigration, /account_erased_at = now\(\)/);
  assert.match(erasureMigration, /identity_tombstone_retained/);
  assert.match(erasureMigration, /CREATE OR REPLACE FUNCTION public\.complete_account_erasure_for_case/);
  assert.match(erasureMigration, /status = 'completed'/);
  assert.match(erasureMigration, /CREATE OR REPLACE FUNCTION private\.app_access_is_enabled/);
  assert.match(erasureMigration, /coalesce\(u\.is_suspended, false\)/);
  assert.match(erasureMigration, /coalesce\(u\.is_banned, false\)/);
});

test('edge function requires a live session and admin authorization and checks retention blockers', () => {
  assert.match(handler, /admin\.auth\.getUser\(token\)/);
  assert.match(handler, /authClient\.rpc\("is_current_session_active"\)/);
  assert.match(handler, /Administrator access required/);
  assert.match(handler, /business ownership/);
  assert.match(handler, /active escrow transactions/);
  assert.match(handler, /pending payouts/);
  assert.match(handler, /reward claims/);
  assert.match(handler, /list_account_storage_objects/);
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
  assert.match(backfillMigration, /INSERT INTO public\.account_deletion_audit/);
  assert.match(backfillMigration, /WHERE u\.delete_requested IS TRUE/);
  assert.match(backfillMigration, /SET is_suspended = true/);
  assert.match(backfillMigration, /suspension_reason = 'Account deletion requested'/);
});
