const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const migration = readFileSync(
  path.resolve('supabase/migrations/20261220090000_secure_marketplace_distance_search.sql'),
  'utf8',
);
const executableSql = migration.replace(/--.*$/gm, '');

test('nearby marketplace RPC does not bypass posts RLS', () => {
  assert.match(executableSql, /CREATE OR REPLACE FUNCTION public\\.search_posts_by_distance/);
  assert.match(executableSql, /SECURITY INVOKER/);
  assert.match(executableSql, /SET search_path = ''/);
  assert.doesNotMatch(executableSql, /SECURITY DEFINER/);
});

test('nearby marketplace RPC returns only publicly visible approved standalone listings', () => {
  assert.match(executableSql, /p\\.category = 'For Sale'/);
  assert.match(executableSql, /p\\.group_id IS NULL/);
  assert.match(executableSql, /p\\.moderation_status = 'approved'/);
  assert.match(executableSql, /COALESCE\\(p\\.visibility, 'public'\\) ILIKE 'public'/);
  assert.match(executableSql, /private\\.is_account_publicly_visible\\(p\\.user_id\\)/);
  assert.match(executableSql, /p\\.is_sold IS FALSE OR p\\.is_sold IS NULL/);
});

test('nearby marketplace RPC remains available to public clients without elevated execution', () => {
  assert.ok(executableSql.includes('REVOKE ALL ON FUNCTION public.search_posts_by_distance('));
  assert.ok(executableSql.includes(') FROM PUBLIC, anon, authenticated;'));
  assert.ok(executableSql.includes('GRANT EXECUTE ON FUNCTION public.search_posts_by_distance('));
  assert.ok(executableSql.includes(') TO anon, authenticated;'));
});
