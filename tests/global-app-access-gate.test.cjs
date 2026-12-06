const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const migration = readFileSync(
  path.resolve('supabase/migrations/20261206190042_global_maintenance_data_api_lock.sql'),
  'utf8',
);

test('maintenance switch is enforced before every PostgREST request', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.enforce_global_app_access\(\)/);
  assert.match(migration, /RAISE SQLSTATE 'PT503'/);
  assert.match(migration, /ALTER ROLE authenticator SET pgrst\.db_pre_request = 'public\.enforce_global_app_access'/);
  assert.match(migration, /NOTIFY pgrst, 'reload config'/);
});

test('existing public RLS policies are preserved and ANDed with the global gate', () => {
  assert.match(migration, /n\.nspname = 'public'[\s\S]*c\.relrowsecurity/);
  assert.match(migration, /AS RESTRICTIVE FOR ALL TO anon, authenticated/);
  assert.match(migration, /USING \(\(SELECT private\.app_access_is_enabled\(\)\)\)/);
  assert.match(migration, /WITH CHECK \(\(SELECT private\.app_access_is_enabled\(\)\)\)/);
});

test('Storage and Realtime client-facing tables are covered separately', () => {
  assert.match(migration, /storage\.objects/);
  assert.match(migration, /storage\.buckets/);
  assert.match(migration, /realtime\.messages/);
  assert.equal((migration.match(/CREATE POLICY yrdly_global_app_access_gate/g) || []).length, 4);
});

test('migration does not change the current maintenance flag or delete active sessions', () => {
  assert.doesNotMatch(migration, /UPDATE private\.app_access_control/i);
  assert.doesNotMatch(migration, /DELETE FROM auth\.sessions/i);
  assert.doesNotMatch(migration, /DELETE FROM private\.active_account_sessions/i);
});
