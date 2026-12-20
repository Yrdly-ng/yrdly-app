const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const migration = readFileSync(
  path.resolve('supabase/migrations/20261220090000_secure_marketplace_distance_search.sql'),
  'utf8',
);

test('nearby marketplace RPC does not bypass posts RLS', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\\.search_posts_by_distance/);
  assert.match(migration, /SECURITY INVOKER/);
  assert.match(migration, /SET search_path = ''/);
  assert.doesNotMatch(migration, /SECURITY DEFINER/);
});

test('nearby marketplace RPC returns only publicly visible approved standalone listings', () => {
  assert.match(migration, /p\\.category = 'For Sale'/);
  assert.match(migration, /p\\.group_id IS NULL/);
  assert.match(migration, /p\\.moderation_status = 'approved'/);
  assert.match(migration, /COALESCE\\(p\\.visibility, 'public'\\) ILIKE 'public'/);
  assert.match(migration, /private\\.is_account_publicly_visible\\(p\\.user_id\\)/);
  assert.match(migration, /p\\.is_sold IS FALSE OR p\\.is_sold IS NULL/);
});

test('nearby marketplace RPC remains available to public clients without elevated execution', () => {
  assert.match(migration, /REVOKE ALL ON FUNCTION public\\.search_posts_by_distance[\\s\\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\\.search_posts_by_distance[\\s\\S]*TO anon, authenticated/);
});
