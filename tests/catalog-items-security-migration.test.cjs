const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const sql = readFileSync('supabase/migrations/20261129220000_catalog_items_column_privileges.sql', 'utf8');

test('catalog migration removes broad grants and never grants transaction or moderation columns', () => {
  assert.ok(sql.includes('REVOKE ALL PRIVILEGES ON TABLE public.catalog_items FROM PUBLIC, anon, authenticated;'));
  const selectGrant = sql.match(/GRANT SELECT \([\s\S]*?\) ON TABLE public\.catalog_items TO anon, authenticated;/)?.[0] || '';
  assert.ok(selectGrant, 'expected an explicit column-level SELECT grant');
  assert.equal(selectGrant.includes('moderation_status'), false);
  assert.equal(/GRANT [^;]*transaction_id/i.test(sql), false);
});

test('public reads are constrained to approved items and safe businesses', () => {
  assert.ok(sql.includes("moderation_status = 'approved'"));
  assert.ok(sql.includes('businesses.is_active = true'));
  assert.ok(sql.includes("businesses.moderation_status = 'approved'"));
  assert.ok(sql.includes('businesses.is_flagged = false'));
});

test('owner reads and writes require active session and business ownership', () => {
  assert.ok(sql.includes('catalog owners manage own items'));
  assert.ok(sql.includes('public.is_current_session_active()'));
  assert.doesNotMatch(sql, /DROP POLICY IF EXISTS \\"active_account_session\\"/);
  assert.ok(sql.includes('businesses.owner_id = (SELECT auth.uid())'));
});
