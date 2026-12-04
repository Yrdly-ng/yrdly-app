import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readQaEnv, createAdminClient, QA_PROJECT_REF, QA_PREFIX } from './qa-common.mjs';
const {env,projectRef}=await readQaEnv();
assert.equal(projectRef,QA_PROJECT_REF);
const origin='http://localhost:9002';
const seed=JSON.parse(await readFile('qa-seed-output.json','utf8'));
assert.equal(seed.projectRef,QA_PROJECT_REF);assert.equal(seed.qaPrefix,QA_PREFIX);
const admin=createAdminClient(env),buyer=seed.users.buyer;
// This is a release gate, not an optional smoke test. A missing migration
// must fail the workflow instead of turning an untested database path green.
const requiredQaTables = [
  'daily_engagement_schedule',
  'daily_challenge_participations',
];
for (const table of requiredQaTables) {
  const schemaCheck = await admin.from(table).select('*').limit(0);
  if (schemaCheck.error) {
    throw Error(`Required Daily Engagement migration is missing or unusable: ${table} (${schemaCheck.error.code || 'unknown'}: ${schemaCheck.error.message || 'no details'}). Apply both PR migrations before running persistence checks.`);
  }
}
console.log('PASS migration preflight: scheduling and durable challenge-participation tables are present');
const ok=({data,error})=>{if(error)throw Error(`QA operation failed (${error.code || 'unknown'})`);return data;};
const now = new Date();
const lagosDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
});
const lagosHour = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos', hour: '2-digit', hourCycle: 'h23',
});
const isOpen = Number(lagosHour.format(now)) >= 7;
const clock = lagosDate.format(isOpen ? now : new Date(now.getTime() - 86_400_000));
const lagosDateAt=(instant)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(instant));
const lagosHourAt=(instant)=>Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Lagos',hour:'2-digit',hourCycle:'h23'}).format(new Date(instant)));
assert.equal(lagosDateAt('2026-12-04T22:59:59Z'),'2026-12-04','Nigeria-local date remains Dec 4 before midnight WAT');
assert.equal(lagosDateAt('2026-12-04T23:00:00Z'),'2026-12-05','Nigeria-local date rolls at 23:00 UTC / midnight WAT');
assert.equal(lagosHourAt('2026-12-04T05:59:59Z'),6,'Prompt stays closed at 06:59 WAT');
assert.equal(lagosHourAt('2026-12-04T06:00:00Z'),7,'Prompt opens at 07:00 WAT');
const profile=ok(await admin.from('users').select('home_state,home_lga,home_ward,notification_settings').eq('id',buyer).single());
const reminderProfile=ok(await admin.from('users').select('notification_settings').eq('id',seed.users.organizer).single());
const priorSchedule=ok(await admin.from('daily_engagement_schedule').select('*').eq('engagement_date',clock).maybeSingle());
let prompt,createdPrompt=false,createdSchedule=false;
const ids=[randomUUID(),randomUUID(),randomUUID()];
let challengeId=null,challengePostId=null,retryPostId=null;
const testTokenId=randomUUID();
try {
  prompt=ok(await admin.from('daily_prompts').select('id,status').eq('prompt_date',clock).maybeSingle());
  if(!prompt){prompt=ok(await admin.from('daily_prompts').insert({id:randomUUID(),prompt_date:clock,question:'YRDLY-QA: Which local service would you recommend to a neighbour?',category:'neighbourhood',status:'approved',created_by:seed.users.admin,approved_by:seed.users.admin}).select('id,status').single());createdPrompt=true;}
  assert.equal(prompt.status,'approved','Existing QA question must be approved; never overwrite it');
  // Isolated QA owns this date slot for the duration of the test. Preserve and
  // restore any prior staging slot; never change production data.
  if(priorSchedule)ok(await admin.from('daily_engagement_schedule').delete().eq('id',priorSchedule.id));
  ok(await admin.from('daily_engagement_schedule').insert({
    engagement_date:clock,activity_type:'prompt',prompt_id:prompt.id,status:'scheduled',created_by:seed.users.admin,
  }));
  createdSchedule=true;
  ok(await admin.from('users').update({
    home_state:'Lagos',home_lga:'Ikeja',home_ward:null,
    notification_settings:{...(profile.notification_settings||{}),dailyPrompts:true},
  }).eq('id',buyer));
  ok(await admin.from('users').update({notification_settings:{...(reminderProfile.notification_settings||{}),dailyPrompts:true}}).eq('id',seed.users.organizer));
  ok(await admin.from('user_push_tokens').insert({
    id:testTokenId,user_id:seed.users.organizer,device_id:`YRDLY-QA-${testTokenId}`,
    push_token:`ExponentPushToken[yrdly-qa-${testTokenId}]`,os_name:'qa',device_name:'Daily Engagement QA',
  }));
  const reader=createClient(env.SUPABASE_URL,env.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const auth=ok(await reader.auth.signInWithPassword({email:env.QA_BUYER_EMAIL,password:env.QA_BUYER_PASSWORD}));
  const headers={'Content-Type':'application/json',Authorization:`Bearer ${auth.session.access_token}`};
  const current=await fetch(`${origin}/api/daily-prompts`,{headers});
  assert.equal(current.status, 200);
  const currentBody = await current.json();
  const currentQuestion = currentBody.prompt;
  if (isOpen) {
    assert.equal(currentQuestion?.id, prompt.id, 'QA feature must expose the real approved question');
    assert.equal(currentBody.hasAnswered, false, 'A new viewer must start in the unanswered state');
  } else {
    assert.equal(currentQuestion, null, 'Today’s question is hidden before 7 a.m. Lagos time');
    assert.equal(currentBody.hasAnswered, false);
  }
  const quoted=await fetch(`${origin}/api/daily-prompts?promptId=${prompt.id}`,{headers});
  assert.equal(quoted.status,200);assert.equal((await quoted.json()).prompt?.id,prompt.id,'Post quote must resolve its stored question ID');
  const malformed=await fetch(`${origin}/api/daily-prompts?promptId=not-a-question`);assert.equal(malformed.status,400);
  const post={id:ids[0],category:'General',visibility:'public',daily_prompt_id:prompt.id,text:'YRDLY-QA response persistence regression.',state:'Abuja',lga:'Wrong client location'};
  const invalid=await fetch(`${origin}/api/posts`,{method:'POST',headers,body:JSON.stringify({post:{...post,visibility:'private'}})});
  assert.equal(invalid.status,400,'Private prompt responses must be rejected');
  const saved=await fetch(`${origin}/api/posts`,{method:'POST',headers,body:JSON.stringify({post})});
  if (isOpen) {
    assert.equal(saved.status,200,'Real QA response API must persist the answer');
    const answeredStatus = await fetch(`${origin}/api/daily-prompts`,{headers});
    assert.equal(answeredStatus.status,200);
    assert.equal((await answeredStatus.json()).hasAnswered,true,'The prompt card must collapse after the viewer answers');
    const row=ok(await admin.from('posts').select('id,user_id,daily_prompt_id,state,lga,visibility').eq('id',ids[0]).single());
    assert.equal(row.user_id,buyer);assert.equal(row.daily_prompt_id,prompt.id);assert.equal(row.state,'Lagos');assert.equal(row.lga,'Ikeja');assert.equal(row.visibility,'public');
    const retry=await fetch(`${origin}/api/posts`,{method:'POST',headers,body:JSON.stringify({post})});assert.equal(retry.status,200);
    assert.equal(ok(await admin.from('posts').select('id').eq('id',ids[0])).length,1,'Retry must not duplicate an answer');
    ok(await admin.from('posts').update({moderation_status:'approved'}).eq('id',ids[0]).eq('user_id',buyer));
    ok(await admin.from('posts').insert([
      {id:ids[1],user_id:buyer,author_name:'YRDLY-QA',text:'YRDLY-QA pending answer',category:'General',visibility:'public',daily_prompt_id:prompt.id,state:'Lagos',lga:'Ikeja',moderation_status:'pending'},
      {id:ids[2],user_id:seed.users.seller,author_name:'YRDLY-QA',text:'YRDLY-QA other neighbourhood',category:'General',visibility:'public',daily_prompt_id:prompt.id,state:'Lagos',lga:'Epe',moderation_status:'approved'},
    ]));
  } else {
    assert.equal(saved.status, 409, 'Previously published questions are closed for new answers');
  }
  const response=await fetch(`${origin}/api/daily-prompts/responses?promptId=${prompt.id}`,{headers});assert.equal(response.status,200);
  const visible=(await response.json()).responses.map(p=>p.id);
  assert.equal(visible.includes(ids[0]), isOpen);
  if (isOpen) {
    assert.ok(!visible.includes(ids[1]));
    assert.ok(!visible.includes(ids[2]));
    const linked = await fetch(`${origin}/api/daily-prompts/responses?promptId=${prompt.id}&answerId=${ids[2]}`, {headers});
    assert.equal(linked.status, 200);
    const body = await linked.json();
    assert.equal(body.linkedAnswer?.id, ids[2]);
    assert.ok(!body.responses.some(p => p.id === ids[2]));
    const pending = await fetch(`${origin}/api/daily-prompts/responses?promptId=${prompt.id}&answerId=${ids[1]}`, {headers});
    assert.equal(pending.status, 200);
    assert.equal((await pending.json()).linkedAnswer, null);
  }
  ok(await admin.from('users').update({home_state:null,home_lga:null}).eq('id',buyer));
  const missingHome=await fetch(`${origin}/api/daily-prompts/responses?promptId=${prompt.id}`,{headers});
  assert.equal(missingHome.status,200);
  const missingHomeBody=await missingHome.json();
  assert.equal(missingHomeBody.locationRequired,true);
  assert.deepEqual(missingHomeBody.responses,[]);
  ok(await admin.from('users').update({home_state:'Lagos',home_lga:'Ikeja'}).eq('id',buyer));
  const anonymous=await fetch(`${origin}/api/daily-prompts/responses?promptId=${prompt.id}`);assert.equal(anonymous.status,401);
  const timingChecks = isOpen
    ? 'answer persistence, retry dedupe, server-owned location and moderation/locality filtering'
    : 'overnight publication, answer cutoff and historical lookup';
  console.log(`PASS real isolated daily question: approved display, ${timingChecks}, location requirement and authentication`);

  const promptRecipientsBefore=ok(await admin.rpc('daily_prompt_reminder_candidates',{
    p_prompt_id:prompt.id,p_after:null,p_limit:50,p_testers:null,
  }));
  assert.ok(promptRecipientsBefore.some(row=>row.id===seed.users.organizer),'Positive control: opted-in QA user with a push token and no answer is eligible on a Prompt day');

  // Challenge day: prove the prompt slot rejects direct challenge submissions,
  // then switch the isolated QA date to Challenge and exercise the real API.
  challengeId=randomUUID(); challengePostId=randomUUID(); retryPostId=randomUUID();
  const challengeNow=new Date();
  const startsAt=new Date(challengeNow.getTime()-60_000).toISOString();
  const endsAt=new Date(challengeNow.getTime()+86_400_000).toISOString();
  ok(await admin.from('daily_challenges').insert({
    id:challengeId,title:'YRDLY-QA one-time challenge',prompt:'Share one useful neighbourhood tip.',
    category:'neighbourhood',format:'discussion',scope:'national',starts_at:startsAt,ends_at:endsAt,
    status:'draft',created_by:seed.users.admin,
  }));
  ok(await admin.rpc('publish_daily_challenge',{p_challenge_id:challengeId,p_admin_id:seed.users.admin}));
  const challengeHeaders=headers;
  const directChallengePost={id:challengePostId,category:'General',visibility:'public',
    daily_challenge_id:challengeId,text:'YRDLY-QA first challenge entry'};
  const blockedOnPromptDay=await fetch(`${origin}/api/posts`,{method:'POST',headers:challengeHeaders,body:JSON.stringify({post:directChallengePost})});
  assert.equal(blockedOnPromptDay.status,409,'Direct challenge submission must be rejected on a Prompt day');
  ok(await admin.from('daily_engagement_schedule').delete().eq('engagement_date',clock));
  ok(await admin.from('daily_engagement_schedule').insert({
    engagement_date:clock,activity_type:'challenge',challenge_id:challengeId,status:'scheduled',created_by:seed.users.admin,
  }));
  const featured=await fetch(`${origin}/api/daily-engagement`,{headers});
  assert.equal(featured.status,200);
  const featuredBody=await featured.json();
  assert.equal(featuredBody.activityType,'challenge');
  assert.equal(featuredBody.challenge?.id,challengeId);
  assert.equal(featuredBody.prompt,null,'Prompt must be absent on Challenge day');
  const promptRecipients=ok(await admin.rpc('daily_prompt_reminder_candidates',{
    p_prompt_id:prompt.id,p_after:null,p_limit:50,p_testers:null,
  }));
  assert.equal(promptRecipients.length,0,'Prompt reminder recipient RPC must return zero users on Challenge day');
  const hiddenPrompt=await fetch(`${origin}/api/daily-prompts`,{headers});
  assert.equal(hiddenPrompt.status,200);
  assert.equal((await hiddenPrompt.json()).prompt,null,'Daily Prompt API must hide the prompt on Challenge day');
  const firstEntry=await fetch(`${origin}/api/posts`,{method:'POST',headers:challengeHeaders,body:JSON.stringify({post:directChallengePost})});
  assert.equal(firstEntry.status,200,'First challenge submission should be accepted on the selected Challenge day');
  const firstEntryBody=await firstEntry.json();
  assert.equal(firstEntryBody.data?.id,challengePostId);
  const participation=ok(await admin.from('daily_challenge_participations').select('challenge_id,user_id,post_id')
    .eq('challenge_id',challengeId).eq('user_id',buyer).single());
  assert.equal(participation.post_id,challengePostId,'Database trigger must record durable participation');
  const duplicateEntry=await fetch(`${origin}/api/posts`,{method:'POST',headers:challengeHeaders,body:JSON.stringify({post:{...directChallengePost,id:retryPostId,text:'YRDLY-QA duplicate entry'}})});
  assert.equal(duplicateEntry.status,409,'Second direct API submission must be rejected');
  const editAttempt=await fetch(`${origin}/api/posts`,{method:'PATCH',headers:challengeHeaders,body:JSON.stringify({id:challengePostId,post:{text:'YRDLY-QA edited entry'}})});
  assert.ok(editAttempt.status>=400,'Editing a locked challenge entry must be rejected');
  const unchanged=ok(await admin.from('posts').select('text').eq('id',challengePostId).single());
  assert.equal(unchanged.text,'YRDLY-QA first challenge entry','Rejected edit must not change the original entry');
  // A normal authenticated user must not delete a locked entry.
  const userDelete=await reader.from('posts').delete().eq('id',challengePostId).select('id');
  assert.ok(userDelete.error || !userDelete.data?.length,'Authenticated owner delete must be rejected by RLS or the database trigger');
  const stillPresent=ok(await admin.from('posts').select('id').eq('id',challengePostId).single());
  assert.equal(stillPresent.id,challengePostId,'Rejected user deletion must leave the entry intact');
  // Service-role removal simulates moderator takedown. Participation must survive.
  ok(await admin.from('posts').delete().eq('id',challengePostId).eq('user_id',buyer));
  const retained=ok(await admin.from('daily_challenge_participations').select('post_id')
    .eq('challenge_id',challengeId).eq('user_id',buyer).single());
  assert.equal(retained.post_id,null,'Moderation deletion must retain the participation lock');
  const recreate=await fetch(`${origin}/api/posts`,{method:'POST',headers:challengeHeaders,body:JSON.stringify({post:{...directChallengePost,id:retryPostId,text:'YRDLY-QA recreated entry'}})});
  assert.equal(recreate.status,409,'Removing the original entry must not permit recreation or re-entry');
  console.log('PASS isolated challenge day: exclusive activity API, direct API rejection, first submission, duplicate rejection, immutable content and durable moderation lock');
} finally {
  ok(await admin.from('moderation_queue').delete().in('content_id',[...ids,challengePostId].filter(Boolean)));
  ok(await admin.from('posts').delete().in('id',[...ids,challengePostId,retryPostId].filter(Boolean)).in('user_id',[buyer,seed.users.seller]));
  if(challengeId)ok(await admin.from('daily_challenge_participations').delete().eq('challenge_id',challengeId).eq('user_id',buyer));
  if(createdSchedule)ok(await admin.from('daily_engagement_schedule').delete().eq('engagement_date',clock));
  if(priorSchedule)ok(await admin.from('daily_engagement_schedule').insert(priorSchedule));
  if(challengeId)ok(await admin.from('daily_challenges').delete().eq('id',challengeId).eq('created_by',seed.users.admin));
  if(createdPrompt)ok(await admin.from('daily_prompts').delete().eq('id',prompt.id).eq('created_by',seed.users.admin));
  ok(await admin.from('user_push_tokens').delete().eq('id',testTokenId).eq('user_id',seed.users.organizer));
  ok(await admin.from('users').update(reminderProfile).eq('id',seed.users.organizer));
  ok(await admin.from('users').update(profile).eq('id',buyer));
}
