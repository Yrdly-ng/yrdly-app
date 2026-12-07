const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const migration = fs.readFileSync('supabase/migrations/20261207190000_account_deletion_audit.sql', 'utf8');
const erasureMigration = fs.readFileSync('supabase/migrations/20261207191500_account_erasure_tombstone.sql', 'utf8');
const backfillMigration = fs.readFileSync('supabase/migrations/20261207193000_backfill_account_deletion_requests.sql', 'utf8');
const handler = fs.readFileSync('supabase/functions/process-account-deletion/index.ts', 'utf8');
const requestPage = fs.readFileSync('src/app/(app)/settings/delete-account/page.tsx', 'utf8');
const adminPage = fs.readFileSync('src/app/(app)/admin/requests/page.tsx', 'utf8');

test('deletion audit and storage helpers are private to the service role', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.account_deletion_audit/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON public\.account_deletion_audit FROM public, anon, authenticated/);
  assert.match(migration, /GRANT ALL ON public\.account_deletion_audit TO service_role/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.list_account_storage_objects\(uuid\) FROM public, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.list_account_storage_objects\(uuid\) TO service_role/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.account_deletion_redact_conversations\(uuid\) FROM public, anon, authenticated/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.account_deletion_remove_social_references\(uuid\) FROM public, anon, authenticated/);
});

test('erasure revokes server sessions and preserves a pseudonymous financial tombstone', () => {
  assert.match(erasureMigration, /DELETE FROM auth\.refresh_tokens WHERE user_id = p_user_id::text/);
  assert.match(erasureMigration, /DELETE FROM auth\.sessions WHERE user_id = p_user_id/);
  assert.match(erasureMigration, /UPDATE auth\.users[\s\S]*deleted_at = now\(\)/);
  assert.match(erasureMigration, /email = v_deleted_email/);
  assert.match(erasureMigration, /name = 'Deleted User'/);
  assert.match(erasureMigration, /account_erased_at = now\(\)/);
  assert.match(erasureMigration, /identity_tombstone_retained/);
  assert.match(erasureMigration, /REVOKE ALL ON FUNCTION public\.complete_account_erasure\(uuid, uuid, integer\) FROM public, anon, authenticated/);
});

test('edge function authenticates requester and administrator and checks retention blockers', () => {
  assert.match(handler, /auth\\.auth\\.getUser\\(token\\)/);
  assert.match(handler, /authClient\\.rpc\\("is_current_session_active"\\)/);
  assert.doesNotMatch(handler, /auth\\.admin\\.deleteUser/);
  assert.match(handler, /complete_account_erasure_for_case/);
  assert.match(handler, /auth\.rpc\("is_current_session_active"\)/);
  assert.match(handler, /Administrator access required/);
  assert.match(handler, /business ownership/);
  assert.match(handler, /active escrow transactions/);
  assert.match(handler, /pending payouts/);
  assert.match(handler, /reward claims/);
  assert.match(handler, /list_account_storage_objects/);
  assert.match(handler, /admin\.storage\.from\(bucket\)\.remove/);
  assert.match(handler, /status: "blocked"/);
  assert.match(handler, /status: "failed"/);
});

test('user request and admin completion use the protected server-side operation', () => {
  assert.match(requestPage, /functions\.invoke\('account-deletion'/);
  assert.match(requestPage, /body: \{ action: 'request' \}/);
  assert.match(requestPage, /await signOut\(\)/);
  assert.match(adminPage, /body: \{ action: 'list' \}/);
  assert.match(adminPage, /body: \{ action: 'finalize', user_id: requestId \}/);
  assert.match(adminPage, /AlertDialogAction/);
});

test('legacy deletion requests are imported into the queue and immediately suspended', () => {
  assert.match(backfillMigration, /INSERT INTO public\\.account_deletion_audit/);
  assert.match(backfillMigration, /WHERE u\\.delete_requested IS TRUE/);
  assert.match(backfillMigration, /SET is_suspended = true/);
  assert.match(backfillMigration, /suspension_reason = 'Account deletion requested'/);
});
