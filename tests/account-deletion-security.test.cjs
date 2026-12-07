const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const auditMigration = fs.readFileSync('supabase/migrations/20261207190000_account_deletion_audit.sql', 'utf8');
const erasureMigration = fs.readFileSync('supabase/migrations/20261207191500_account_erasure_tombstone.sql', 'utf8');
const authFixMigration = fs.readFileSync('supabase/migrations/20261207193512_fix_generated_auth_confirmed_at.sql', 'utf8');
const backfillMigration = fs.readFileSync('supabase/migrations/20261207193000_backfill_account_deletion_requests.sql', 'utf8');
const legacyRequestMigration = fs.readFileSync('supabase/migrations/20261207194043_suspend_on_account_deletion_request.sql', 'utf8');
const profileCleanupMigration = fs.readFileSync('supabase/migrations/20261207195000_clear_deleted_profile_preferences.sql', 'utf8');
const rewardClaimMigration = fs.readFileSync('supabase/migrations/20261207201000_allow_reward_claim_pii_erasure.sql', 'utf8');
const escrowPreviewMigration = fs.readFileSync('supabase/migrations/20260724120000_add_item_type_to_escrow.sql', 'utf8');
const legacyPreviewBaseline = fs.readFileSync('supabase/migrations/20260801120000_restore_legacy_security_tables.sql', 'utf8');
const userPreviewBaseline = fs.readFileSync('supabase/migrations/20260801130000_restore_legacy_users_table.sql', 'utf8');
const followersBaseline = fs.readFileSync('supabase/migrations/20260801130003_restore_legacy_followers.sql', 'utf8');
const contentPreviewBaseline = fs.readFileSync('supabase/migrations/20260807113950_restore_legacy_posts_comments.sql', 'utf8');
const businessPreviewBaseline = fs.readFileSync('supabase/migrations/20260807113955_restore_legacy_businesses.sql', 'utf8');
const eventTicketPreviewBaseline = fs.readFileSync('supabase/migrations/20260808192300_restore_legacy_event_ticket_tables.sql', 'utf8');
const multiDevicePushMigration = fs.readFileSync('supabase/migrations/20260908180000_multi_device_push_tokens.sql', 'utf8');
const postgisSearchPathMigration = fs.readFileSync('supabase/migrations/20261207202000_fix_postgis_rpc_search_path.sql', 'utf8');
const sellerAccountsBaseline = fs.readFileSync('supabase/migrations/20260817000000_restore_legacy_seller_accounts.sql', 'utf8');
const payoutRequestsBaseline = fs.readFileSync('supabase/migrations/20260817000001_restore_legacy_payout_requests.sql', 'utf8');
const notificationsBaseline = fs.readFileSync('supabase/migrations/20260801130001_restore_legacy_notifications.sql', 'utf8');
const pushSubscriptionsBaseline = fs.readFileSync('supabase/migrations/20260801130002_restore_legacy_push_subscriptions.sql', 'utf8');
const businessReviewsBaseline = fs.readFileSync('supabase/migrations/20260807113960_restore_legacy_business_reviews.sql', 'utf8');
const eventPayoutReportsBaseline = fs.readFileSync('supabase/migrations/20260808192400_restore_legacy_event_payouts_and_reports.sql', 'utf8');
const reportsMigration = fs.readFileSync('supabase/migrations/20260909000001_create_reports_bucket_and_table.sql', 'utf8');
const serviceBookingBaseline = fs.readFileSync('supabase/migrations/20260923000001_restore_legacy_service_booking_core.sql', 'utf8');
const moderationQueueBaseline = fs.readFileSync('supabase/migrations/20261002000000_restore_legacy_moderation_queue.sql', 'utf8');
const securityBaseline = fs.readFileSync('supabase/migrations/20260801120000_restore_legacy_security_tables.sql', 'utf8');
const disputeSettlementMigration = fs.readFileSync('supabase/migrations/20261011153000_reconcile_payluk_dispute_allocations.sql', 'utf8');
const launchLockdownMigration = fs.readFileSync('supabase/migrations/20261009120100_launch_lockdown_a.sql', 'utf8');
const scannerAclMigration = fs.readFileSync('supabase/migrations/20261009120300_ticket_scanning_c.sql', 'utf8');
const searchPathMigration = fs.readFileSync('supabase/migrations/20261010145624_pin_function_search_paths.sql', 'utf8');
const checkoutReliabilityMigration = fs.readFileSync('supabase/migrations/20261009120400_checkout_reliability_d.sql', 'utf8');
const privateMediaBucketsMigration = fs.readFileSync('supabase/migrations/20261009120600_restore_private_chat_media_buckets.sql', 'utf8');
const escrowStatusMigration = fs.readFileSync('supabase/migrations/20260908140000_add_funds_held_escrow_status.sql', 'utf8');
const ticketSafetyBaseline = fs.readFileSync('supabase/migrations/20260910170000_restore_legacy_ticket_safety_tables.sql', 'utf8');
const handler = fs.readFileSync('supabase/functions/process-account-deletion/index.ts', 'utf8');
const retiredEndpoint = fs.readFileSync('supabase/functions/account-deletion/index.ts', 'utf8');
const supabaseConfig = fs.readFileSync('supabase/config.toml', 'utf8');
const requestPage = fs.readFileSync('src/app/(app)/settings/delete-account/page.tsx', 'utf8');
const adminPage = fs.readFileSync('src/app/(app)/admin/requests/page.tsx', 'utf8');

test('deletion queue and storage lookup are service-role only', () => {
  assert.match(auditMigration, /CREATE TABLE IF NOT EXISTS public\.account_deletion_audit/i);
  assert.match(auditMigration, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(auditMigration, /REVOKE ALL ON public\.account_deletion_audit FROM public, anon, authenticated/i);
  assert.match(auditMigration, /GRANT ALL ON public\.account_deletion_audit TO service_role/i);
  assert.match(erasureMigration, /CREATE OR REPLACE FUNCTION public\.list_account_storage_objects/i);
  assert.match(erasureMigration, /REVOKE ALL ON FUNCTION public\.list_account_storage_objects\(uuid\) FROM public, anon, authenticated/i);
  assert.match(erasureMigration, /GRANT EXECUTE ON FUNCTION public\.list_account_storage_objects\(uuid\) TO service_role/i);
  assert.match(erasureMigration, /dispute-evidence.*reports/i);
});

test('erasure revokes auth sessions and keeps a pseudonymous tombstone for retained ledgers', () => {
  assert.match(erasureMigration, /DELETE FROM auth\.one_time_tokens WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.identities WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.mfa_factors WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.mfa_recovery_code_sets WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.oauth_authorizations WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.oauth_consents WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.webauthn_challenges WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.webauthn_credentials WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /UPDATE auth\.scim_users SET user_id = null WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM private\.active_account_sessions WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /DELETE FROM auth\.refresh_tokens WHERE user_id = p_user_id::text/i);
  assert.match(erasureMigration, /DELETE FROM auth\.sessions WHERE user_id = p_user_id/i);
  assert.match(erasureMigration, /UPDATE auth\.users[\s\S]*deleted_at = now\(\)/i);
  assert.match(erasureMigration, /email = v_deleted_email/i);
  assert.match(authFixMigration, /complete_account_erasure_for_case/i);
  assert.doesNotMatch(authFixMigration, /,\s*confirmed_at\s*=/i);
  assert.match(erasureMigration, /name = 'Deleted User'/i);
  assert.match(erasureMigration, /account_erased_at = now\(\)/i);
  assert.match(erasureMigration, /identity_tombstone_retained/i);
  assert.match(erasureMigration, /CREATE OR REPLACE FUNCTION public\.complete_account_erasure_for_case/i);
  assert.match(erasureMigration, /status = 'completed'/i);
  assert.match(erasureMigration, /CREATE OR REPLACE FUNCTION private\.app_access_is_enabled/i);
  assert.match(erasureMigration, /coalesce\(u\.is_suspended, false\)/i);
  assert.match(erasureMigration, /coalesce\(u\.is_banned, false\)/i);
});

test('edge function requires a live session and admin authorization and checks retention blockers', () => {
  assert.match(handler, /admin\.auth\.getUser\(token\)/);
  assert.match(handler, /authClient\.rpc\("is_current_session_active"\)/);
  assert.match(handler, /Administrator access required/);
  assert.match(handler, /business ownership/);
  assert.match(handler, /active escrow transactions/);
  assert.match(handler, /funds_held/);
  assert.match(handler, /reconciliation_required/);
  assert.match(handler, /pending payouts/);
  assert.match(handler, /unsettled campaign sale evidence/);
  assert.match(handler, /and\(seller_id\.eq\./);
  assert.match(handler, /and\(buyer_id\.eq\./);
  assert.match(handler, /active event cancellation delivery/);
  assert.match(handler, /active paid event tickets/);
  assert.match(handler, /pending daily challenge reward approval/);
  assert.match(handler, /unsettled daily challenge reward delivery/);
  assert.match(handler, /open service quote requests/);
  assert.match(handler, /bank_payload_ciphertext: null/);
  assert.match(handler, /Request details removed at account holder's request/);
  assert.match(handler, /list_account_storage_objects/);
  assert.match(handler, /admin\.storage\.from\(bucket\)\.remove/);
  assert.match(handler, /admin\.rpc\("complete_account_erasure_for_case"/);
  assert.match(handler, /status: "blocked"/);
  assert.match(handler, /status: "failed"/);
  assert.doesNotMatch(handler, /auth\.admin\.deleteUser/);
  assert.doesNotMatch(handler, /catalog-items/);
  assert.match(handler, /pending community ownership transfer/);
  assert.match(handler, /quote_messages/);
  assert.match(handler, /daily_challenge_reward_audit/);
  assert.match(handler, /upcomingEvents/);
});

test('user request and admin completion use the protected Edge Function', () => {
  assert.match(requestPage, /functions\.invoke\('process-account-deletion'/);
  assert.match(requestPage, /body: \{ action: 'request' \}/);
  assert.match(requestPage, /await signOut\(\)/);
  assert.match(adminPage, /functions\.invoke\('process-account-deletion'/);
  assert.match(adminPage, /body: \{ action: 'list' \}/);
  assert.match(adminPage, /body: \{ action: 'finalize', user_id: requestId \}/);
  assert.match(adminPage, /AlertDialogAction/);
  assert.doesNotMatch(requestPage + adminPage, /process-process-account-deletion|functions\.invoke\('account-deletion'/);
});

test('legacy deletion requests are imported into the audited queue and suspended', () => {
  assert.match(backfillMigration, /INSERT INTO public\.account_deletion_audit/i);
  assert.match(backfillMigration, /WHERE u\.delete_requested IS TRUE/i);
  assert.match(backfillMigration, /SET is_suspended = true/i);
  assert.match(backfillMigration, /suspension_reason = 'Account deletion requested'/i);
});

test('legacy endpoint is JWT-protected and cannot perform erasure', () => {
  assert.match(supabaseConfig, /\[functions\.account-deletion\]\s+verify_jwt = true/);
  assert.match(retiredEndpoint, /status: 410/);
  assert.doesNotMatch(retiredEndpoint, /SUPABASE_SERVICE_ROLE_KEY|deleteUser|complete_account_erasure/);
});

test('legacy clients immediately suspend and audit deletion requests', () => {
  assert.match(legacyRequestMigration, /CREATE OR REPLACE FUNCTION private\.on_account_deletion_requested/i);
  assert.match(legacyRequestMigration, /CREATE TRIGGER trg_suspend_on_account_deletion_request/i);
  assert.match(legacyRequestMigration, /is_suspended = true/i);
  assert.match(legacyRequestMigration, /INSERT INTO public\.account_deletion_audit/i);
  assert.match(legacyRequestMigration, /ON CONFLICT \(user_id\)/i);
  assert.match(legacyRequestMigration, /if coalesce\(new\.is_admin, false\) then/i);
});

test('final erasure clears remaining public reputation and notification preferences', () => {
  assert.match(profileCleanupMigration, /verified_seller = false, rating = 0, review_count = 0/i);
  assert.match(profileCleanupMigration, /email_reminders_enabled = false, digest_reminder_sent_at = null/i);
  assert.match(profileCleanupMigration, /profile_completed = false, onboarding_completed_at = null, tour_completed = false/i);
});

test('reward claims allow personal delivery credentials to be erased after fulfilment', () => {
  assert.match(rewardClaimMigration, /DROP CONSTRAINT IF EXISTS daily_challenge_reward_claims_check/i);
  assert.match(rewardClaimMigration, /bank_payload_erased_at IS NOT NULL/i);
  assert.match(rewardClaimMigration, /phone_fingerprint IS NULL/i);
});

test('clean preview migrations restore escrow and legacy security tables before policies alter them', () => {
  assert.ok(escrowPreviewMigration.includes('CREATE TABLE IF NOT EXISTS public.escrow_transactions'));
  assert.ok(escrowPreviewMigration.includes('CREATE TABLE IF NOT EXISTS public.catalog_items'));
  assert.ok(userPreviewBaseline.includes('CREATE TABLE IF NOT EXISTS public.users'));
  assert.ok(followersBaseline.includes('CREATE TABLE IF NOT EXISTS public.followers'));
  assert.match(multiDevicePushMigration, /information_schema\.columns[\s\S]*column_name = 'push_token'/i);
  assert.ok(userPreviewBaseline.includes('CREATE TYPE public.onboarding_step AS ENUM'));
  assert.ok(contentPreviewBaseline.includes('CREATE TABLE IF NOT EXISTS public.posts'));
  assert.ok(contentPreviewBaseline.includes('CREATE TABLE IF NOT EXISTS public.comments'));
  assert.ok(businessPreviewBaseline.includes('CREATE TABLE IF NOT EXISTS public.businesses'));
  assert.ok(eventTicketPreviewBaseline.includes('CREATE TABLE IF NOT EXISTS public.events'));
  assert.ok(eventTicketPreviewBaseline.includes('CREATE TABLE IF NOT EXISTS public.ticket_tiers'));
  assert.ok(eventTicketPreviewBaseline.includes('CREATE TABLE IF NOT EXISTS public.tickets'));

  assert.ok(sellerAccountsBaseline.includes('CREATE TABLE IF NOT EXISTS public.seller_accounts'));
  assert.ok(payoutRequestsBaseline.includes('CREATE TABLE IF NOT EXISTS public.payout_requests'));
  assert.ok(notificationsBaseline.includes('CREATE TABLE IF NOT EXISTS public.notifications'));
  assert.ok(pushSubscriptionsBaseline.includes('CREATE TABLE IF NOT EXISTS public.push_subscriptions'));
  assert.ok(businessReviewsBaseline.includes('CREATE TABLE IF NOT EXISTS public.business_reviews'));
  assert.ok(eventPayoutReportsBaseline.includes('CREATE TABLE IF NOT EXISTS public.event_payouts'));
  assert.ok(eventPayoutReportsBaseline.includes('CREATE TABLE IF NOT EXISTS public.post_reports'));
  assert.ok(eventPayoutReportsBaseline.includes('CREATE TABLE IF NOT EXISTS public.comment_reports'));
  assert.ok(reportsMigration.includes('CREATE TABLE IF NOT EXISTS public.reports'));
  assert.ok(serviceBookingBaseline.includes('CREATE TABLE IF NOT EXISTS public.service_offerings'));
  assert.ok(serviceBookingBaseline.includes('CREATE TABLE IF NOT EXISTS public.provider_availability'));
  assert.ok(serviceBookingBaseline.includes('CREATE TABLE IF NOT EXISTS public.availability_exceptions'));
  assert.ok(serviceBookingBaseline.includes('CREATE TABLE IF NOT EXISTS public.bookings'));
  assert.ok(moderationQueueBaseline.includes('CREATE TABLE IF NOT EXISTS public.moderation_queue'));
  assert.doesNotMatch(securityBaseline, /provider_settlement/);
  assert.match(disputeSettlementMigration, /ADD COLUMN IF NOT EXISTS provider_settlement jsonb/);
  assert.match(serviceBookingBaseline, /DROP POLICY IF EXISTS/);
  assert.doesNotMatch(serviceBookingBaseline, /CREATE POLICY "Customers create bookings"/);
  assert.match(launchLockdownMigration, /DROP POLICY IF EXISTS/);
  assert.match(scannerAclMigration, /to_regprocedure\('public\.scan_ticket/);
  assert.match(searchPathMigration, /'public\.scan_ticket\(text,uuid,uuid\)'/);
  assert.match(searchPathMigration, /to_regprocedure\(v_signature\)/);
  assert.match(checkoutReliabilityMigration, /DROP INDEX IF EXISTS public\.idx_escrow_transactions_single_active_post/);
  assert.match(checkoutReliabilityMigration, /DROP INDEX IF EXISTS public\.idx_escrow_transactions_single_active_catalog_buyer/);
  assert.ok(privateMediaBucketsMigration.includes("('chat-images', 'chat-images', false"));
  assert.ok(privateMediaBucketsMigration.includes("('chat-videos', 'chat-videos', false"));
  assert.doesNotMatch(launchLockdownMigration, /DROP POLICY (?!IF EXISTS)/i);
  assert.match(postgisSearchPathMigration, /SET search_path = public, extensions/i);
  assert.match(escrowStatusMigration, /ADD VALUE IF NOT EXISTS 'funds_held'/i);
  assert.ok(ticketSafetyBaseline.includes('CREATE TABLE IF NOT EXISTS public.tickets'));
  assert.ok(ticketSafetyBaseline.includes('CREATE TABLE IF NOT EXISTS public.safety_alerts'));
  for (const table of ['alerts', 'disputes', 'conversations', 'messages']) {
    assert.ok(legacyPreviewBaseline.includes('CREATE TABLE IF NOT EXISTS public.' + table));
  }
});
