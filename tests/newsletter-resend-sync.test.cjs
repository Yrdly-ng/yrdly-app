const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const route = fs.readFileSync('src/app/api/cron/sync-newsletter-subscribers/route.ts', 'utf8');
const migration = fs.readFileSync('supabase/migrations/20261214150000_sync_newsletter_consent_to_resend.sql', 'utf8');

test('newsletter sync is private and uses the dedicated cron secret', () => {
  assert.match(route, /YRDLY_NEWSLETTER_SYNC_SECRET/);
  assert.match(route, /Unauthorized/);
});

test('new contacts are added to the existing YRDLY newsletter segment', () => {
  assert.match(route, /b8c21cc2-d2e4-49a2-a89c-85e30a47ef08/);
  assert.match(route, /segments: \[\{ id: NEWSLETTER_SEGMENT_ID \}\]/);
});

test('existing Resend global unsubscribes are never reversed', () => {
  assert.match(route, /if \(contact\.unsubscribed\) return 'suppressed'/);
  assert.doesNotMatch(route, /unsubscribed:\s*false[\s\S]{0,200}PATCH/);
});

test('sync retries are bounded and scheduled every five minutes', () => {
  assert.match(route, /resend_sync_attempts', 12/);
  assert.match(migration, /\*\/5 \* \* \* \*/);
  assert.match(migration, /yrdly_newsletter_sync_secret/);
});
