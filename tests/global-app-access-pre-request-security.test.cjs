const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const migration = readFileSync(
  path.resolve('supabase/migrations/20261206201000_harden_global_maintenance_pre_request.sql'),
  'utf8',
);

test('maintenance pre-request hook lives outside the exposed public API schema', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION private\\.enforce_global_app_access\\(\\)/);
  assert.match(migration, /pgrst\\.db_pre_request = 'private\\.enforce_global_app_access'/);
  assert.match(migration, /DROP FUNCTION IF EXISTS public\\.enforce_global_app_access\\(\\)/);
  assert.match(migration, /REVOKE ALL ON FUNCTION private\\.enforce_global_app_access\\(\\) FROM PUBLIC/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION private\\.enforce_global_app_access\\(\\)[\\s\\S]*TO anon, authenticated, service_role, authenticator/i);
  assert.match(migration, /NOTIFY pgrst, 'reload config'/);
});
