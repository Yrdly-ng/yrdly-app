const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const migration = fs.readFileSync("supabase/migrations/20261213120000_avengers_doomsday_giveaway.sql", "utf8");
const thresholdMigration = fs.readFileSync("supabase/migrations/20261213141152_avengers_giveaway_ten_like_threshold.sql", "utf8");
const api = fs.readFileSync("src/app/api/giveaways/avengers-doomsday/route.ts", "utf8");
const referralApi = fs.readFileSync("src/app/api/giveaways/avengers-doomsday/referral/route.ts", "utf8");
const adminApi = fs.readFileSync("src/app/api/admin/giveaways/avengers-doomsday/route.ts", "utf8");
const webAuth = fs.readFileSync("src/lib/auth/auth-service.ts", "utf8");
const oauthCallback = fs.readFileSync("src/app/auth/callback/route.ts", "utf8");

test("giveaway is disabled by default and starts at midnight Lagos time", () => {
  assert.match(migration, /enabled boolean NOT NULL DEFAULT false/);
  assert.match(migration, /push_enabled boolean NOT NULL DEFAULT false/);
  assert.match(migration, /2026-12-14T00:00:00\+01:00/);
  assert.match(migration, /starts_at timestamptz/);
});

test("requirements are fixed at 10 likes, 10 new referrals and five winners", () => {
  assert.match(migration, /max_winners integer NOT NULL DEFAULT 5 CHECK \(max_winners = 5\)/);
  assert.match(migration, /likes_required integer NOT NULL DEFAULT 10 CHECK \(likes_required = 10\)/);
  assert.match(migration, /referrals_required integer NOT NULL DEFAULT 10 CHECK \(referrals_required = 10\)/);
});

test("referrals reject self-referral and enforce one attribution per referred account", () => {
  assert.match(migration, /inviter_id <> referred_user_id/);
  assert.match(migration, /referred_user_id uuid NOT NULL UNIQUE/);
  assert.match(migration, /registered_at < campaign.starts_at/);
  assert.match(migration, /Only newly registered accounts can count as referrals/);
});

test("only one approved public post with at least 10 likes qualifies", () => {
  assert.match(migration, /p\.moderation_status='approved'/);
  assert.match(migration, /lower\(COALESCE\(p\.visibility,'public'\)\)='public'/);
  assert.match(migration, /count\(DISTINCT liked\.user_id\)/);
  assert.match(migration, /liked\.user_id<>p_actor/);
  assert.match(migration, /liker\.status='active'/);
  assert.match(migration, /p\.group_id IS NULL/);
});

test("completion order is serialized, waitlisted, and first-five ticketing is enforced", () => {
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /avengers_giveaway_post_like_completion/);
  assert.match(migration, /avengers_giveaway_referral_completion/);
  assert.match(migration, /ORDER BY c\.completed_at,c\.id LIMIT campaign\.max_winners/);
  assert.match(migration, /current_position>campaign\.max_winners/);
  assert.match(migration, /verification_status<>'rejected'/);
});

test("winner verification and ticket fulfilment are admin-only and auditable", () => {
  assert.match(migration, /is_admin/);
  assert.match(migration, /verification_status text NOT NULL DEFAULT 'pending'/);
  assert.match(migration, /ticket_status text NOT NULL DEFAULT 'unfulfilled'/);
  assert.match(migration, /ticket_reference/);
  assert.ok(migration.includes("avengers_giveaway_ticket_reference_unique"));
  assert.match(adminApi, /admin_avengers_giveaway_action/);
});

test("API uses the authenticated session for progress, referrals and admin actions", () => {
  assert.match(api, /getAuthenticatedUser\(request\)/);
  assert.match(api, /client\.rpc\("sync_avengers_giveaway_completion"/);
  assert.match(referralApi, /capture_avengers_giveaway_referral/);
  assert.match(adminApi, /Authorization/);
});

test("web password and OAuth signup preserve giveaway referral metadata", () => {
  assert.match(webAuth, /giveaway_referrer_username/);
  assert.match(webAuth, /giveaway_ref/);
  assert.match(oauthCallback, /giveaway_referrer_username/);
});

test("giveaway implementation does not modify Daily Prompts or Daily Challenges", () => {
  assert.doesNotMatch(migration, /daily_prompts|daily_challenges|daily_prompt|daily_challenge/);
});

test("giveaway evidence does not block normal post or account deletion", () => {
  assert.doesNotMatch(migration, /REFERENCES public\.users|REFERENCES public\.posts/);
  assert.match(migration, /u\.account_erased_at IS NULL/);
});

test("participants can save a preferred cinema and admins fulfil one ticket there", () => {
  assert.ok(migration.includes("avengers_giveaway_preferences"));
  assert.ok(migration.includes("set_avengers_giveaway_cinema"));
  assert.ok(migration.includes("'preferred_cinema',own_cinema"));
  const cinemaApi = fs.readFileSync("src/app/api/giveaways/avengers-doomsday/cinema/route.ts", "utf8");
  const participantScreen = fs.readFileSync("src/components/giveaways/AvengersGiveawayScreen.tsx", "utf8");
  const adminScreen = fs.readFileSync("src/components/giveaways/AvengersGiveawayAdminScreen.tsx", "utf8");
  assert.ok(cinemaApi.includes("set_avengers_giveaway_cinema"));
  assert.ok(participantScreen.includes("Preferred cinema"));
  assert.ok(adminScreen.includes("preferred_cinema"));
});

test("announcement delivery is batched, deduplicated and respects post-update opt-outs", () => {
  const push = fs.readFileSync("src/app/api/admin/giveaways/avengers-doomsday/push/route.ts", "utf8");
  assert.ok(migration.includes("claim_avengers_giveaway_push_delivery"));
  assert.ok(push.includes("BATCH_SIZE = 20"));
  assert.ok(push.includes("claim_avengers_giveaway_push_delivery"));
  assert.ok(push.includes("preferences.postUpdates === false"));
  assert.ok(push.includes('type: "system_announcement"'));
  assert.ok(push.includes("push_enabled"));
});

test("first-five slots are reusable after rejection or account erasure", () => {
  assert.ok(migration.includes("actor_active"));
  assert.ok(migration.includes("c.verification_status<>'rejected'"));
  assert.ok(migration.includes("u.account_erased_at IS NULL"));
});

test("forward migration updates live likes requirement and completion constraint", () => {
  assert.match(migration, /likes_at_completion integer NOT NULL CHECK \(likes_at_completion >= 10\)/);
  assert.match(thresholdMigration, /SET likes_required = 10/);
  assert.match(thresholdMigration, /likes_at_completion >= 10/);
});

test("manual admin activation records launch time and verifies configured like threshold", () => {
  const manualLaunch = fs.readFileSync("supabase/migrations/20261213143000_avengers_giveaway_manual_admin_launch.sql", "utf8");
  assert.match(manualLaunch, /starts_at=CASE\s+WHEN p_enabled AND starts_at > clock_timestamp\(\)/);
  assert.match(manualLaunch, /current_likes<campaign\.likes_required/);
  assert.match(manualLaunch, /current_referrals<campaign\.referrals_required/);
  assert.match(manualLaunch, /admin_set_avengers_giveaway_state/);
});

test("giveaway start time is reset to the actual admin activation instant", () => {
  const activation = fs.readFileSync("supabase/migrations/20261213144000_avengers_giveaway_activation_timestamp.sql", "utf8");
  assert.match(activation, /starts_at=CASE WHEN p_enabled AND NOT campaign\.enabled THEN clock_timestamp\(\)/);
});
