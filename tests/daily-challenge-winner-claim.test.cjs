const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const migration = fs.readFileSync('supabase/migrations/20261205161800_daily_challenge_winner_claims.sql', 'utf8');
const claimApi = fs.readFileSync('src/app/api/daily-challenges/winner-claim/route.ts', 'utf8');
const adminApi = fs.readFileSync('src/app/api/daily-challenges/admin/route.ts', 'utf8');
const encryption = fs.readFileSync('src/lib/daily-challenges/payout-encryption.ts', 'utf8');
const claimPage = fs.readFileSync('src/app/(app)/challenges/claim/[winnerId]/page.tsx', 'utf8');
const adminPayoutPage = fs.readFileSync('src/app/(app)/admin/daily-challenges/payouts/page.tsx', 'utf8');
const challengeApi = fs.readFileSync('src/app/api/daily-challenges/route.ts', 'utf8');

test('winner payout claim storage is private and encrypted', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.daily_challenge_reward_claims/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON public\.daily_challenge_reward_claims FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT ALL ON public\.daily_challenge_reward_claims TO service_role/);
  assert.match(migration, /bank_payload_ciphertext text/);
  assert.match(migration, /bank_payload_erased_at timestamptz/);
  assert.match(migration, /phone_fingerprint text/);
  assert.match(encryption, /createHmac/);
  assert.match(claimApi, /phone_fingerprint: fingerprintPhone/);
  assert.match(adminApi, /claim\.phone_fingerprint !== fingerprintPhone/);
  assert.match(encryption, /aes-256-gcm/);
  assert.match(encryption, /DAILY_CHALLENGE_PAYOUT_ENCRYPTION_KEY/);
  assert.doesNotMatch(claimApi.slice(claimApi.indexOf('export async function GET'), claimApi.indexOf('export async function POST')), /bank_payload_ciphertext/);
});

test('winner can only submit claim for their own approved winner record', () => {
  assert.match(claimApi, /getAuthenticatedUser\(request\)/);
  assert.match(claimApi, /\.eq\('id', winnerId\)\.eq\('user_id', userId\)/);
  assert.match(claimApi, /winner\.approval_status !== 'approved'/);
  assert.match(claimApi, /phone_verified !== true/);
  assert.match(claimApi, /!\/\^\\d\{10\}\$\//);
  assert.match(claimApi, /encryptPayoutPayload/);
  assert.match(claimApi, /recipient_confirmed_received_at/);
  assert.match(claimApi, /winner\.delivery_status !== 'delivered'/);
});

test('admins must be authorised and payout details are audited before reveal', () => {
  assert.match(adminApi, /data\?\.is_admin !== true/);
  const reveal = adminApi.slice(adminApi.indexOf("if (body.action === 'get_payout_details')"), adminApi.indexOf("if (body.action === 'reconcile_reward')"));
  assert.ok(reveal.indexOf('daily_challenge_reward_claim_access_logs') < reveal.indexOf('decryptPayoutPayload'));
  assert.ok(reveal.indexOf('daily_challenge_reward_audit') < reveal.indexOf('decryptPayoutPayload'));
  assert.match(adminApi, /bank_payload_ciphertext,account_last4,bank_payload_erased_at/);
  assert.match(migration, /erase_daily_challenge_cash_details_after_delivery/);
});

test('winner claim is reachable from notification and challenge detail page', () => {
  assert.match(migration, /notification_url := '\/challenges\/claim\/'\|\|NEW\.id::text/);
  assert.match(challengeApi, /own_winner: ownWinner/);
  assert.match(claimPage, /Claim your reward/);
  assert.match(adminPayoutPage, /Winner claims & payout details/);
});

test('claim UI does not request banking secrets and exposes receipt acknowledgement', () => {
  assert.match(claimPage, /Bank account for payout/);
  assert.match(claimPage, /I confirm these are my correct bank details/);
  assert.match(claimPage, /We will not ask for your PIN, password, OTP/);
  assert.match(claimPage, /I have received my reward/);
  assert.match(adminPayoutPage, /revealPayout/);
});
