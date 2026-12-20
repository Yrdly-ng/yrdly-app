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
  assert.ok(executableSql.includes('CREATE OR REPLACE FUNCTION public.search_posts_by_distance('));
  assert.ok(executableSql.includes('SECURITY INVOKER'));
  assert.ok(executableSql.includes("SET search_path = ''"));
  assert.ok(!executableSql.includes('SECURITY DEFINER'));
});

test('nearby marketplace RPC returns only publicly visible approved standalone listings', () => {
  assert.ok(executableSql.includes("p.category = 'For Sale'"));
  assert.ok(executableSql.includes('p.group_id IS NULL'));
  assert.ok(executableSql.includes("p.moderation_status = 'approved'"));
  assert.ok(executableSql.includes("COALESCE(p.visibility, 'public') ILIKE 'public'"));
  assert.ok(executableSql.includes('private.is_account_publicly_visible(p.user_id)'));
  assert.ok(executableSql.includes('p.is_sold IS FALSE OR p.is_sold IS NULL'));
});

test('nearby marketplace RPC remains available to public clients without elevated execution', () => {
  assert.ok(executableSql.includes('REVOKE ALL ON FUNCTION public.search_posts_by_distance('));
  assert.ok(executableSql.includes(') FROM PUBLIC, anon, authenticated;'));
  assert.ok(executableSql.includes('GRANT EXECUTE ON FUNCTION public.search_posts_by_distance('));
  assert.ok(executableSql.includes(') TO anon, authenticated;'));
});
