const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const migration = readFileSync(
  path.resolve('supabase/migrations/20261206200045_private_account_visibility_helper.sql'),
  'utf8',
);

test('account visibility helper is private and existing RLS policies keep using it', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION private\.is_account_publicly_visible\(p_user_id uuid\)/);
  assert.match(migration, /ALTER POLICY public_profile_data_read[\s\S]*private\.is_account_publicly_visible/);
  assert.match(migration, /ALTER POLICY posts_visible[\s\S]*private\.is_account_publicly_visible/);
  assert.match(migration, /ALTER POLICY comments_moderation_visibility[\s\S]*private\.is_account_publicly_visible/);
  assert.match(migration, /ALTER POLICY comments_moderation_visibility_anon[\s\S]*private\.is_account_publicly_visible/);
  assert.match(migration, /DROP FUNCTION public\.is_account_publicly_visible\(uuid\)/);
});
