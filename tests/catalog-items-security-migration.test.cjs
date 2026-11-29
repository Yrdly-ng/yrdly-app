const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const sql = readFileSync('supabase/migrations/20261128131500_catalog_items_column_privileges.sql', 'utf8');

test('catalog migration removes broad grants and never grants transaction or moderation columns', () => {
  assert.match(sql, /REVOKE ALL PRIVILEGES ON TABLE public\\.catalog_items FROM PUBLIC, anon, authenticated/i);
  assert.doesNotMatch(sql, /GRANT SELECT \\([\\s\\S]*?moderation_status/i);
  assert.doesNotMatch(sql, /GRANT [^;]*transaction_id/i);
});

test('public reads are constrained to approved items and safe businesses', () => {
  assert.match(sql, /moderation_status = 'approved'/i);
  assert.match(sql, /businesses\\.is_active = true/i);
  assert.match(sql, /businesses\\.moderation_status = 'approved'/i);
  assert.match(sql, /businesses\\.is_flagged = false/i);
});

test('owner reads and writes require active session and business ownership', () => {
  assert.match(sql, /catalog owners manage own items[\\s\\S]*public\\.is_current_session_active\\(\\)/i);
  assert.match(sql, /businesses\\.owner_id = \\(SELECT auth\\.uid\\(\\)\\)/i);
});
