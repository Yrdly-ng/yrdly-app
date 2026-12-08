const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');

const migration=fs.readFileSync('supabase/migrations/20261202000838_daily_challenges_foundation.sql','utf8');
const scopeMigration=fs.readFileSync('supabase/migrations/20261202010419_enforce_challenge_home_scope.sql','utf8');
const publishMigration=fs.readFileSync('supabase/migrations/20261202011023_atomic_challenge_publish.sql','utf8');
const rewardBudgetMigration=fs.readFileSync('supabase/migrations/20261202011233_enforce_challenge_reward_budget.sql','utf8');
const drawMigration=fs.readFileSync('supabase/migrations/20261202012640_database_winner_draw.sql','utf8');
const readScopeMigration=fs.readFileSync('supabase/migrations/20261202013926_enforce_challenge_read_scope.sql','utf8');
const hideScopeRpcMigration=fs.readFileSync('supabase/migrations/20261202014147_hide_challenge_read_scope_rpc.sql','utf8');
const postReadScopeMigration=fs.readFileSync('supabase/migrations/20261202014405_enforce_challenge_post_read_scope.sql','utf8');
const privateReadScopeMigration=hideScopeRpcMigration;
const reconcileMigration=fs.readFileSync('supabase/migrations/20261202012717_reconcile_challenge_reward_fulfilment.sql','utf8');
const contactAccessMigration=fs.readFileSync('supabase/migrations/20261202012927_audit_reward_recipient_contact_access.sql','utf8');
const rewardOperationsMigration=fs.readFileSync('supabase/migrations/20261202110000_daily_challenge_reward_approval_cash.sql','utf8');
const referenceMigration=fs.readFileSync('supabase/migrations/20261202113000_daily_challenge_reward_reference_uniqueness.sql','utf8');
const cashRecipientMigration=fs.readFileSync('supabase/migrations/20261202120000_daily_challenge_cash_recipient_confirmation.sql','utf8');
const winnerClaimMigration=fs.readFileSync('supabase/migrations/20261205161800_daily_challenge_winner_claims.sql','utf8');
const payoutEncryption=fs.readFileSync('src/lib/daily-challenges/payout-encryption.ts','utf8');
const posts=fs.readFileSync('src/app/api/posts/route.ts','utf8');
const publicApi=fs.readFileSync('src/app/api/daily-challenges/route.ts','utf8');
const adminApi=fs.readFileSync('src/app/api/daily-challenges/admin/route.ts','utf8');
const eventsApi=fs.readFileSync('src/app/api/daily-challenges/events/route.ts','utf8');
const analyticsApi=fs.readFileSync('src/app/api/daily-challenges/analytics/route.ts','utf8');

test('challenge schema is additive and leaves legacy prompt relation intact',()=>{
 assert.match(migration,/CREATE TABLE IF NOT EXISTS public\.daily_challenges/);
 assert.match(migration,/ADD COLUMN IF NOT EXISTS daily_challenge_id/);
 assert.match(migration,/daily_prompt_id is unchanged/);
 assert.match(migration,/posts_daily_challenge_one_submission_per_user/);
});
test('challenge submissions require an active window and enforce geographic scope',()=>{
 assert.match(migration,/status = 'active'/);
 assert.match(migration,/starts_at <= now\(\) AND ends_at > now\(\)/);
 assert.match(migration,/challenge\.scope = 'ward'/);
 assert.match(posts,/daily_challenge_id/);
 assert.match(posts,/challenge\.scope !== 'national'/);
 assert.match(scopeMigration,/auth\.uid\(\)/);
 assert.match(scopeMigration,/actor_home\.home_state IS DISTINCT FROM challenge\.state/);
 assert.match(publishMigration,/FOR UPDATE/);
 assert.match(publishMigration,/SET status = 'locked'/);
 assert.match(publishMigration,/GRANT EXECUTE ON FUNCTION public\.publish_daily_challenge/);
 assert.match(rewardBudgetMigration,/budget_kobo::bigint >= value_kobo::bigint \* winner_count::bigint/);
});
test('only admins publish challenges and self-funded rewards',()=>{
 assert.match(adminApi,/data\?\.is_admin !== true/);
 assert.match(adminApi,/funding_source: 'yrdly'/);
 assert.match(adminApi,/rpc\('publish_daily_challenge'/);
 assert.match(fs.readFileSync('src/app/(app)/admin/daily-challenges/page.tsx','utf8'),/\['approved','locked'\]\.includes\(r\.status\)/);
 assert.match(publishMigration,/Approve the YRDLY-funded reward before publishing this giveaway/);
 assert.match(migration,/CHECK \(funding_source = 'yrdly'\)/);
});
test('giveaway draw uses secure randomness and verified phone accounts',()=>{
 assert.match(adminApi,/rpc\('draw_daily_challenge_winners'/);
 assert.match(adminApi,/entry_author_name/);
 assert.match(drawMigration,/ORDER BY gen_random_uuid\(\)/);
 assert.match(drawMigration,/u\.phone_verified IS TRUE/);
 assert.match(drawMigration,/u\.is_suspended IS FALSE/);
 assert.match(drawMigration,/u\.is_banned IS FALSE/);
 assert.match(readScopeMigration,/CREATE OR REPLACE FUNCTION yrdly_internal\.can_view_daily_challenge/);
 assert.match(readScopeMigration,/auth\.uid\(\)/);
 assert.match(readScopeMigration,/DROP POLICY IF EXISTS daily_challenges_public_read/);
 assert.match(hideScopeRpcMigration,/yrdly_internal\.can_view_daily_challenge/);
 assert.match(hideScopeRpcMigration,/REVOKE ALL ON FUNCTION public\.can_view_daily_challenge/);
 assert.match(hideScopeRpcMigration,/DROP FUNCTION public\.can_view_daily_challenge/);
 assert.match(postReadScopeMigration,/daily_challenge_id IS NULL/);
 assert.match(postReadScopeMigration,/yrdly_internal\.can_view_daily_challenge/);
 assert.match(drawMigration,/u\.status = 'active'/);
 assert.match(drawMigration,/p\.visibility = 'public'/);
 assert.match(fs.readFileSync('src/app/(app)/admin/daily-challenges/page.tsx','utf8'),/useLocationData/);
 assert.match(drawMigration,/selection_batch/);
 assert.match(drawMigration,/eligible_count/);
 assert.match(adminApi,/delivery_reference/);
 assert.match(adminApi,/reconcile_daily_challenge_reward_fulfilment/);
 assert.match(adminApi,/\['active','scheduled','paused'\]/);
 assert.match(fs.readFileSync('src/app/(app)/admin/daily-challenges/page.tsx','utf8'),/\['active','scheduled','paused'\]\.includes\(c\.status\)/);
 assert.match(reconcileMigration,/FOR UPDATE/);
 assert.match(reconcileMigration,/outstanding_winners = 0/);
 assert.match(adminApi,/get_recipient_contact/);
 assert.match(adminApi,/daily_challenge_reward_contact_access_logs/);
 const adminGet=adminApi.slice(adminApi.indexOf('export async function GET'),adminApi.indexOf('export async function POST'));
 assert.doesNotMatch(adminGet,/phone/);
 const revealBlock=adminApi.slice(adminApi.indexOf("if (body.action === 'get_recipient_contact')"),adminApi.indexOf("if (body.action === 'reconcile_reward')"));
 assert.ok(revealBlock.indexOf('daily_challenge_reward_contact_access_logs') < revealBlock.indexOf('return NextResponse.json({ recipient:'));
 assert.match(adminApi,/body\.deliveryStatus==='delivered' && current\.delivery_status!=='verified'/);
 assert.match(contactAccessMigration,/ENABLE ROW LEVEL SECURITY/);
 assert.match(contactAccessMigration,/REVOKE ALL ON public\.daily_challenge_reward_contact_access_logs/);
});
test('winner approval and rejection validate winnerId without requiring a challenge id',()=>{
 const winnerActions=adminApi.slice(adminApi.indexOf("if (body.action === 'approve_winner' || body.action === 'reject_winner')"));
 const challengeGuard=adminApi.indexOf('challengeIdActions.has(body.action)');
 const winnerHandler=adminApi.indexOf("if (body.action === 'approve_winner' || body.action === 'reject_winner')");
 const challengeActions=adminApi.slice(adminApi.indexOf('const challengeIdActions'),adminApi.indexOf(';',adminApi.indexOf('const challengeIdActions')));
 assert.ok(challengeGuard > -1);
 assert.ok(winnerHandler > -1);
 assert.ok(adminApi.includes("const challengeIdActions = new Set(['publish','pause','close','reward','resume','archive','approve_reward','draw_winners'])"));
 assert.ok(!challengeActions.includes("'approve_winner'"));
 assert.ok(!challengeActions.includes("'reject_winner'"));
 assert.ok(winnerActions.includes("UUID.test(body.winnerId ?? '')"));
 assert.ok(winnerActions.includes("approval_status:'approved'"));
 assert.ok(winnerActions.includes("approval_status:'rejected'"));
});
test('public challenge API hides drafts and returns only approved entries',()=>{
 assert.match(publicApi,/\.in\('status'/);
 assert.match(publicApi,/moderation_status', 'approved'/);
 assert.match(publicApi,/Cache-Control/);
});
test('approved challenge entries advance Lagos-calendar participation streaks',()=>{
 assert.match(migration,/record_daily_challenge_streak/);
 assert.match(migration,/Africa\/Lagos/);
 assert.match(migration,/moderation_status IS DISTINCT FROM 'approved'/);
});
test('web and native feature entry points are present',()=>{
 for(const path of ['src/components/daily-challenges/DailyChallengesCard.tsx','src/app/(app)/challenges/page.tsx','src/app/(app)/challenges/[id]/page.tsx','src/app/(app)/admin/daily-challenges/page.tsx'])assert.ok(fs.existsSync(path),path);
});

test('challenge analytics is private, authenticated and reports success metrics',()=>{
 assert.match(migration,/daily_challenge_events/);
 assert.match(eventsApi,/getAuthenticatedUser/);
 assert.match(eventsApi,/Too many challenge events/);
 assert.match(eventsApi,/challenge.scope !== 'national'/);
 assert.match(analyticsApi,/profile\?\.is_admin!==true/);
 assert.match(analyticsApi,/conversion_rate/);
 assert.match(analyticsApi,/reward_fulfilment_rate/);
});

test('trending and leaderboard are derived from public approved engagement',()=>{
 assert.match(publicApi,/sort === 'trending'/);
 assert.match(publicApi,/leaderboardMap/);
 assert.match(publicApi,/moderation_status/);
 assert.match(publicApi,/status === 'upcoming' \? \['scheduled'\]/);
 assert.match(publicApi,/page_size/);
 assert.match(publicApi,/submissions_has_more/);
 assert.match(fs.readFileSync('src/app/(app)/challenges/page.tsx','utf8'),/Load more/);
 assert.ok(fs.existsSync('src/components/posts/DailyChallengeQuote.tsx'));
});

test('local challenge reads are restricted by saved home area in database RLS',()=>{
 assert.match(readScopeMigration,/CREATE OR REPLACE FUNCTION yrdly_internal\.can_view_daily_challenge/);
 assert.match(readScopeMigration,/WHEN auth\.uid\(\) IS NULL THEN false/);
 assert.match(readScopeMigration,/u\.home_state IS NOT DISTINCT FROM p_state/);
 assert.match(readScopeMigration,/daily_challenges_public_read/);
 assert.match(readScopeMigration,/yrdly_internal\.can_view_daily_challenge\(scope,state,lga,ward\)/);
 assert.match(privateReadScopeMigration,/to_regprocedure\('public\.can_view_daily_challenge/);
 assert.match(privateReadScopeMigration,/GRANT EXECUTE ON FUNCTION yrdly_internal\.can_view_daily_challenge/);
 assert.match(privateReadScopeMigration,/DROP FUNCTION public\.can_view_daily_challenge/);

});

test('challenge post RLS preserves existing account visibility and friendship rules',()=>{
 const postReadMigration=fs.readFileSync('supabase/migrations/20261202014607_fix_challenge_post_read_scope.sql','utf8');
 assert.match(postReadMigration,/TO anon, authenticated/);
 assert.match(postReadMigration,/is_account_publicly_visible\(user_id\)/);
 assert.match(postReadMigration,/moderation_status = 'approved'/);
 assert.match(postReadMigration,/yrdly_internal\.can_view_daily_challenge/);
 assert.match(postReadMigration,/audit_is_admin/);
});

test('cash rewards require per-winner approval and independent transfer confirmation',()=>{
 const admin=fs.readFileSync('src/app/(app)/admin/daily-challenges/page.tsx','utf8');
 const detail=fs.readFileSync('src/app/(app)/challenges/[id]/page.tsx','utf8');
 const notificationRouting=fs.readFileSync('src/lib/notifications/notification-routing.ts','utf8');
 assert.match(rewardOperationsMigration,/reward_type IN \('airtime','data','cash'\)/);
 assert.match(rewardOperationsMigration,/approval_status IN \('pending','approved','rejected'\)/);
 assert.match(rewardOperationsMigration,/cash_transfer_confirmed_by = NEW\.delivery_updated_by/);
 assert.match(rewardOperationsMigration,/daily_challenge_reward_audit/);
 assert.match(rewardOperationsMigration,/daily_challenge_reward_monthly_budgets/);
 assert.match(rewardOperationsMigration,/daily_challenge_winners_delivery_reference_unique/);
 assert.match(referenceMigration,/daily_challenge_winners_delivery_reference_unique/);
 assert.match(adminApi,/transaction reference has already been used/);
 assert.match(cashRecipientMigration,/cash_recipient_details_confirmed/);
 assert.match(adminApi,/confirm_cash_recipient_details/);
 assert.match(admin,/Confirm beneficiary verified/);
 assert.match(admin,/encrypted bank claim in the restricted Winner payouts workspace/);
 assert.match(admin,/Winner payouts/);
 assert.match(adminApi,/get_payout_details/);
 assert.match(winnerClaimMigration,/bank_payload_ciphertext text/);
 assert.match(winnerClaimMigration,/phone_fingerprint text/);
 assert.match(winnerClaimMigration,/ENABLE ROW LEVEL SECURITY/);
 assert.match(winnerClaimMigration,/payout_details_erased/);
 assert.match(payoutEncryption,/aes-256-gcm/);
 assert.match(payoutEncryption,/createHmac/);
 assert.match(adminApi,/body\.confirmed !== true/);
 assert.doesNotMatch(cashRecipientMigration,/account_number|cash_recipient_bank_name|cash_recipient_account_last4/);
 assert.match(rewardOperationsMigration,/approve_daily_challenge_reward/);
 assert.match(rewardOperationsMigration,/guard_approved_daily_challenge_reward_immutability/);
 assert.match(adminApi,/An approved or committed reward cannot be edited/);
 assert.match(rewardOperationsMigration,/set_daily_challenge_monthly_budget/);
 assert.match(adminApi,/set_daily_challenge_monthly_budget/);
 assert.match(adminApi,/get_daily_challenge_monthly_reward_budgets/);
 assert.match(adminApi,/approve_daily_challenge_reward/);
 assert.match(admin,/Monthly YRDLY giveaway budget/);
 assert.match(rewardOperationsMigration,/REVOKE ALL ON public\.daily_challenge_reward_audit FROM PUBLIC, anon, authenticated/);
 assert.match(adminApi,/approve_winner/);
 assert.match(adminApi,/reject_winner/);
 assert.match(adminApi,/submit_cash_transfer/);
 assert.match(adminApi,/confirm_cash_transfer/);
 assert.match(adminApi,/different administrator/);
 assert.match(admin,/value=\"cash\"/);
 assert.match(admin,/Record cash transfer/);
 assert.match(admin,/Confirm cash transfer/);
 assert.match(detail,/cash prize/);
 assert.match(publicApi,/eq\('approval_status','approved'\)/);
 assert.match(notificationRouting,/daily_challenge_reward/);
 assert.match(notificationRouting,/daily_challenges/);
});

test('the admin dashboard reaches the daily prompt, challenge and giveaway operations',()=>{
 const centre=fs.readFileSync('src/app/(app)/admin/page.tsx','utf8')+fs.readFileSync('src/lib/admin/admin-sections.ts','utf8');
 const profileMenu=fs.readFileSync('src/components/profile/ProfileDropdown.tsx','utf8');
 const settingsMenu=fs.readFileSync('src/components/settings/settings-menu.ts','utf8');
 assert.match(settingsMenu,/label: "Admin dashboard"/);
 assert.match(centre,/\/admin\/daily-prompts/);
 assert.match(centre,/\/admin\/daily-challenges/);
 assert.match(centre,/\/admin\/daily-challenges\/analytics/);
 assert.match(profileMenu,/label:"Admin dashboard"/);
 assert.match(profileMenu,/navigate\("\/admin"\)/);
});
