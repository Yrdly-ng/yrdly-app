const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('daily engagement schedule enforces one national activity per date and exactly one content reference', () => {
  const sql = fs.readFileSync('supabase/migrations/20261203190000_daily_engagement_schedule.sql','utf8');
  assert.match(sql,/engagement_date date NOT NULL UNIQUE/);
  assert.match(sql,/activity_type IN \('prompt','challenge'\)/);
  assert.match(sql,/activity_type = 'prompt' AND prompt_id IS NOT NULL AND challenge_id IS NULL/);
  assert.match(sql,/activity_type = 'challenge' AND challenge_id IS NOT NULL AND prompt_id IS NULL/);
  assert.match(sql,/AT TIME ZONE 'Africa\/Lagos'/);
  assert.match(sql,/scope='national'/);
  assert.doesNotMatch(sql,/GRANT SELECT ON public\.daily_engagement_schedule TO anon/);
  assert.match(sql,/guard_daily_engagement_schedule_update/);
  assert.match(sql,/OLD\.engagement_date <=/);
  assert.match(sql,/s\.activity_type = 'prompt'/);
  assert.match(sql,/Daily prompt is unavailable or not the selected activity/);
});

test('admin scheduler validates admin identity and content date/type before writing', () => {
  const api = fs.readFileSync('src/app/api/daily-engagement/admin/route.ts','utf8');
  assert.match(api,/is_admin/);
  assert.match(api,/data\.status !== 'approved'/);
  assert.match(api,/startDate > body\.date \|\| endDate < body\.date/);
  assert.match(api,/onConflict:'engagement_date'/);
  assert.match(api,/activityType/);
});

test('daily engagement public resolver only returns the selected activity', () => {
  const api = fs.readFileSync('src/app/api/daily-engagement/route.ts','utf8');
  assert.match(api,/activity_type/);
  assert.match(api,/prompt_id/);
  assert.match(api,/challenge_id/);
 assert.match(api,/has_joined:!!ownSubmission/);
 assert.match(fs.readFileSync('src/components/daily-challenges/DailyChallengesCard.tsx','utf8'),/Already joined · View entry/);
  assert.match(api,/lagosPromptClock/);
});

test('legacy prompt endpoint and both push dispatchers respect the shared schedule', () => {
  const prompt = fs.readFileSync('src/app/api/daily-prompts/route.ts','utf8');
  const cron = fs.readFileSync('src/app/api/cron/daily-prompts/route.ts','utf8');
  const edge = fs.readFileSync('supabase/functions/dispatch-daily-prompts/index.ts','utf8');
  assert.match(prompt,/slot\?\.activity_type !== 'prompt'/);
  assert.match(cron,/not_the_selected_daily_activity/);
  assert.match(edge,/not_the_selected_daily_activity/);
});

test('challenge participation is one immutable submission per user per challenge',()=>{
 const migration=fs.readFileSync('supabase/migrations/20261203200000_lock_daily_challenge_submissions.sql','utf8');
 const api=fs.readFileSync('src/app/api/daily-challenges/route.ts','utf8');
 const detail=fs.readFileSync('src/app/(app)/challenges/[id]/page.tsx','utf8');
 const postApi=fs.readFileSync('src/app/api/posts/route.ts','utf8');
 assert.match(migration,/CREATE UNIQUE INDEX IF NOT EXISTS posts_daily_challenge_one_submission_per_user/);
 assert.match(migration,/NEW\.text IS DISTINCT FROM OLD\.text/);
 assert.match(migration,/NEW\.image_urls IS DISTINCT FROM OLD\.image_urls/);
 assert.match(migration,/Challenge submission is locked after the first entry/);
 assert.match(migration,/A post cannot be converted into a challenge entry after creation/);
 assert.match(migration,/CREATE TABLE IF NOT EXISTS public\.daily_challenge_participations/);
 assert.match(migration,/UNIQUE\(challenge_id,user_id\)/);
 assert.match(migration,/ON DELETE SET NULL/);
 assert.match(migration,/guard_daily_challenge_participation_insert/);
 assert.match(migration,/guard_daily_challenge_submission_delete/);
 assert.match(migration,/A submitted challenge entry cannot be deleted/);
 assert.match(api,/daily_challenge_participations/);
 assert.match(api,/own_submission: participation \?/);
 assert.match(postApi,/daily_challenge_participations/);
 assert.match(postApi,/already_submitted:true/);
 assert.match(postApi,/eq\('challenge_id',challenge\.id\)\.eq\('user_id',user\.id\)/);
 assert.match(detail,/You’ve already joined this challenge/);
});

test('the admin dashboard exposes the shared Daily Engagement calendar',()=>{
 const admin=fs.readFileSync('src/app/(app)/admin/page.tsx','utf8')+fs.readFileSync('src/lib/admin/admin-sections.ts','utf8');
 assert.match(admin,/"\/admin\/daily-engagement"/);
 assert.match(admin,/Schedule a daily activity/);
});

test('prompt submission API checks the selected daily activity',()=>{
 const route=fs.readFileSync('src/app/api/posts/route.ts','utf8');
 assert.match(route,/selectedActivity\?\.activity_type !== 'prompt'/);
 assert.match(route,/Today’s question has expired/);
});

test('challenge submissions require the selected Challenge calendar slot at both API and database layers',()=>{
 const postApi=fs.readFileSync('src/app/api/posts/route.ts','utf8');
 const migration=fs.readFileSync('supabase/migrations/20261204100000_enforce_scheduled_challenge_day.sql','utf8');
 assert.match(postApi,/selectedActivity\?\.activity_type !== 'challenge'/);
 assert.match(postApi,/Today is not scheduled for this Daily Challenge/);
 assert.match(migration,/s\.activity_type = 'challenge'/);
 assert.match(migration,/s\.engagement_date = lagos_date/);
 assert.match(migration,/This challenge is not the selected activity for today/);
});

test('daily prompt reminder candidates are empty unless Prompt is selected for the Lagos date',()=>{
 const migration=fs.readFileSync('supabase/migrations/20261204110000_suppress_prompt_reminders_on_challenge_days.sql','utf8');
 assert.match(migration,/JOIN public\.daily_engagement_schedule s/);
 assert.match(migration,/s\.activity_type = 'prompt'/);
 assert.match(migration,/s\.engagement_date = q\.prompt_date/);
 assert.match(migration,/q\.prompt_date = \(now\(\) AT TIME ZONE 'Africa\/Lagos'\)::date/);
});

test('Lagos date and prompt opening boundary are fixed independently of server timezone',()=>{
 const source=fs.readFileSync('src/lib/daily-prompts/daily-prompt-clock.ts','utf8');
 assert.match(source,/timeZone:\s*'Africa\/Lagos'/);
 assert.match(source,/hour\s*>=\s*7/);
});
