const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const shutdown = fs.readFileSync(path.join(migrations, '20261205180625_temporary_global_app_access_shutdown.sql'), 'utf8');
const reopen = fs.readFileSync(path.join(migrations, '20261206183149_reenable_global_app_access_after_maintenance.sql'), 'utf8');

test('maintenance migration installs a private, default-open global access switch', () => {
  assert.match(shutdown, /CREATE TABLE IF NOT EXISTS private\.app_access_control/i);
  assert.match(shutdown, /enabled boolean NOT NULL DEFAULT true/i);
  assert.match(shutdown, /REVOKE ALL ON TABLE private\.app_access_control FROM PUBLIC, anon, authenticated/i);
});

test('maintenance migration denies new auth users and sessions while the switch is off', () => {
  assert.match(shutdown, /CREATE OR REPLACE FUNCTION private\.block_auth_during_maintenance/i);
  assert.match(shutdown, /IF NOT private\.app_access_is_enabled\(\) THEN/i);
  assert.match(shutdown, /USING ERRCODE = '57P03'/i);
  assert.match(shutdown, /BEFORE INSERT ON auth\.users/i);
  assert.match(shutdown, /BEFORE INSERT ON auth\.sessions/i);
});

test('active session authorization includes the global switch and validates the auth session', () => {
  assert.match(shutdown, /SELECT private\.app_access_is_enabled\(\)/i);
  assert.match(shutdown, /JOIN auth\.sessions s ON s\.id = a\.session_id AND s\.user_id = a\.user_id/i);
  assert.match(shutdown, /a\.session_id::text = auth\.jwt\(\)->>'session_id'/i);
  assert.match(shutdown, /NOT coalesce\(u\.is_suspended, false\)/i);
});

test('shutdown revokes existing sessions and the follow-up migration reopens access', () => {
  assert.match(shutdown, /SET enabled = false/i);
  assert.match(shutdown, /DELETE FROM private\.active_account_sessions/i);
  assert.match(shutdown, /DELETE FROM auth\.sessions/i);
  assert.match(reopen, /SET enabled = true/i);
});
