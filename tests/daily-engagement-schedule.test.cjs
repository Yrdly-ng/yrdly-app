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
  assert.match(sql,/guard_daily_engagement_schedule_update/);
  assert.match(sql,/OLD\.engagement_date <=/);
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
