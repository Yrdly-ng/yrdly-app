const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
async function fixture(){
 const db=new PGlite();
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
 CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $function$
   SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
 $function$;
 CREATE TABLE public.users(id uuid PRIMARY KEY,name text,is_admin boolean DEFAULT false,phone_verified boolean DEFAULT false,
   home_state text,home_lga text,home_ward text,status text DEFAULT 'active',is_suspended boolean DEFAULT false,is_banned boolean DEFAULT false);
 CREATE FUNCTION public.audit_is_admin() RETURNS boolean LANGUAGE sql STABLE AS $function$ SELECT false $function$;
 CREATE FUNCTION public.is_account_publicly_visible(p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$ SELECT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user_id AND NOT coalesce(u.is_suspended,false) AND NOT coalesce(u.is_banned,false) AND coalesce(u.status,'') NOT IN ('suspended','banned')) $function$;
 CREATE TABLE public.followers(follower_id uuid,following_id uuid);
 CREATE TABLE public.notifications(
   id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,type text NOT NULL,
   title varchar NOT NULL DEFAULT 'Notification',message text NOT NULL,related_id uuid,
   related_type varchar,data jsonb DEFAULT '{}'::jsonb,is_read boolean DEFAULT false,
   created_at timestamptz DEFAULT now(),
   CONSTRAINT notifications_type_check CHECK(type IN ('system_announcement'))
 );
 CREATE TABLE public.posts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES public.users(id),
 author_name text NOT NULL DEFAULT 'QA user',text text NOT NULL DEFAULT 'QA post',category text NOT NULL,visibility text DEFAULT 'public',state text,lga text,ward text,
 moderation_status text DEFAULT 'approved',created_at timestamptz DEFAULT now(),daily_prompt_id uuid);
 ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
 GRANT SELECT ON public.posts TO anon,authenticated;
 GRANT SELECT ON public.followers TO anon,authenticated;`);
 await db.exec(fs.readFileSync('supabase/migrations/20261202000838_daily_challenges_foundation.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202010419_enforce_challenge_home_scope.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202011023_atomic_challenge_publish.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202011233_enforce_challenge_reward_budget.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202012640_database_winner_draw.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202013725_fix_daily_challenge_winner_draw_duplicate_guard.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202012717_reconcile_challenge_reward_fulfilment.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202012927_audit_reward_recipient_contact_access.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202013926_enforce_challenge_read_scope.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202014147_hide_challenge_read_scope_rpc.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202014405_enforce_challenge_post_read_scope.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202014607_fix_challenge_post_read_scope.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202014607_fix_challenge_post_read_scope.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202014607_fix_challenge_post_read_scope.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202110000_daily_challenge_reward_approval_cash.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202113000_daily_challenge_reward_reference_uniqueness.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202120000_daily_challenge_cash_recipient_confirmation.sql','utf8'));
 return db;
}
test('daily challenge migration applies and approved entries enforce scope, uniqueness and streaks',async()=>{
 const db=await fixture();const user=id(1);const other=id(2);const challenge=id(3);
 await db.query("INSERT INTO users(id,phone_verified,home_state,home_lga,home_ward) VALUES ($1,true,'Lagos','Ikeja','Ward 1'),($2,true,'Ogun','Abeokuta','Ward 2')",[user,other]);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[user]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,state,lga,starts_at,ends_at,status)
 VALUES ($1,'Lagos budget reality','Can you survive in Lagos on a monthly budget?','general','discussion','lga','Lagos','Ikeja',now()-interval '1 hour',now()+interval '1 hour','active')`,[challenge]);
 await db.query(`INSERT INTO posts(user_id,category,visibility,state,lga,ward,moderation_status,daily_challenge_id)
 VALUES ($1,'General','public','Lagos','Ikeja','Ward 1','approved',$2)`,[user,challenge]);
 const streak=await db.query('SELECT current_streak,longest_streak FROM daily_challenge_streaks WHERE user_id=$1',[user]);
 assert.deepEqual(streak.rows,[{current_streak:1,longest_streak:1}]);
 await assert.rejects(()=>db.query('UPDATE posts SET daily_challenge_id=NULL WHERE user_id=$1',[user]),/context cannot be changed/);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[other]);
 await assert.rejects(()=>db.query(`INSERT INTO posts(user_id,category,visibility,state,lga,ward,daily_challenge_id)
 VALUES ($1,'General','public','Lagos','Ikeja','Ward 1',$2)`,[other,challenge]),/outside this account home area/);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[user]);
 await assert.rejects(()=>db.query(`INSERT INTO posts(user_id,category,visibility,state,lga,daily_challenge_id)
 VALUES ($1,'General','public','Lagos','Surulere',$2)`,[user,challenge]),/outside this challenge area/);
 await assert.rejects(()=>db.query(`INSERT INTO posts(user_id,category,visibility,state,lga,daily_challenge_id)
 VALUES ($1,'General','public','Lagos','Ikeja',$2)`,[user,challenge]),/duplicate key/);
 await db.close();
});
test('draft, expired and private challenge posts cannot be submitted',async()=>{
 const db=await fixture();const user=id(11);await db.query('INSERT INTO users(id) VALUES ($1)',[user]);
 const challenge=id(12);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,starts_at,ends_at,status)
 VALUES ($1,'Future challenge','Share your neighbourhood story with the community','general','discussion',now()+interval '1 day',now()+interval '2 days','draft')`,[challenge]);
 await assert.rejects(()=>db.query(`INSERT INTO posts(user_id,category,visibility,daily_challenge_id)
 VALUES ($1,'General','public',$2)`,[user,challenge]),/not accepting submissions/);
 await db.close();
});

test('challenge publication locks an approved reward in the same transaction',async()=>{
 const db=await fixture();const admin=id(21);const challenge=id(22);
 await db.query('INSERT INTO users(id,is_admin) VALUES ($1,true)',[admin]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,starts_at,ends_at,status)
 VALUES ($1,'QA giveaway challenge','Share your neighbourhood story for a chance to win','general','discussion','national',now()-interval '1 hour',now()+interval '1 hour','draft')`,[challenge]);
 await db.query(`INSERT INTO daily_challenge_rewards(challenge_id,funding_source,reward_type,network,value_kobo,winner_count,budget_kobo,terms,status)
 VALUES ($1,'yrdly','airtime','MTN',10000,2,20000,'Two eligible verified users can receive airtime','approved')`,[challenge]);
 const published=await db.query('SELECT * FROM public.publish_daily_challenge($1,$2)',[challenge,admin]);
 assert.equal(published.rows[0].status,'active');
 assert.equal(published.rows[0].reward_status,'locked');
 const reward=await db.query('SELECT status FROM daily_challenge_rewards WHERE challenge_id=$1',[challenge]);
 assert.equal(reward.rows[0].status,'locked');
 await db.close();
});
test('challenge with an unapproved reward cannot be published',async()=>{
 const db=await fixture();const admin=id(31);const challenge=id(32);
 await db.query('INSERT INTO users(id,is_admin) VALUES ($1,true)',[admin]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,starts_at,ends_at,status)
 VALUES ($1,'QA draft reward','Share your neighbourhood story with the community','general','discussion','national',now()-interval '1 hour',now()+interval '1 hour','draft')`,[challenge]);
 await db.query(`INSERT INTO daily_challenge_rewards(challenge_id,funding_source,reward_type,network,value_kobo,winner_count,budget_kobo,terms,status)
 VALUES ($1,'yrdly','airtime','MTN',10000,1,10000,'One eligible verified user receives airtime','draft')`,[challenge]);
 await assert.rejects(()=>db.query('SELECT * FROM public.publish_daily_challenge($1,$2)',[challenge,admin]),/Approve the YRDLY-funded reward/);
 const row=await db.query('SELECT status FROM daily_challenges WHERE id=$1',[challenge]);
 assert.equal(row.rows[0].status,'draft');
 await db.close();
});

test('database rejects giveaway budgets below the estimated cost for all winners',async()=>{
 const db=await fixture();const admin=id(41);const challenge=id(42);
 await db.query('INSERT INTO users(id,is_admin) VALUES ($1,true)',[admin]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,starts_at,ends_at,status)
 VALUES ($1,'QA budget challenge','Share a story about your local community','general','discussion','national',now()-interval '1 hour',now()+interval '1 hour','draft')`,[challenge]);
 await assert.rejects(()=>db.query(`INSERT INTO daily_challenge_rewards(challenge_id,funding_source,reward_type,network,value_kobo,winner_count,budget_kobo,terms)
 VALUES ($1,'yrdly','airtime','MTN',10000,2,19999,'The budget is intentionally one kobo short')`,[challenge]),/daily_challenge_reward_budget_covers_winners/);
 await db.query(`INSERT INTO daily_challenge_rewards(challenge_id,funding_source,reward_type,network,value_kobo,winner_count,budget_kobo,terms)
 VALUES ($1,'yrdly','airtime','MTN',10000,2,20000,'This budget covers the estimated reward cost')`,[challenge]);
 await db.close();
});

test('database winner draw atomically selects only verified good-standing entries',async()=>{
 const db=await fixture();const admin=id(51),one=id(52),two=id(53),unverified=id(54),suspended=id(55),banned=id(56);const challenge=id(57);
 await db.query(`INSERT INTO users(id,is_admin,phone_verified,status,is_suspended,is_banned) VALUES
 ($1,true,false,'active',false,false),($2,false,true,'active',false,false),($3,false,true,'active',false,false),
 ($4,false,false,'active',false,false),($5,false,true,'active',true,false),($6,false,true,'active',false,true)`,
 [admin,one,two,unverified,suspended,banned]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,starts_at,ends_at,status)
 VALUES ($1,'QA winner draw','Share your neighbourhood story for a chance to win','general','discussion','national','2000-01-01'::timestamptz,'2999-01-01'::timestamptz,'active')`,[challenge]);
 await db.query(`INSERT INTO daily_challenge_rewards(challenge_id,funding_source,reward_type,network,value_kobo,winner_count,budget_kobo,terms,status)
 VALUES ($1,'yrdly','airtime','any',10000,2,20000,'Two eligible verified users can receive airtime','approved')`,[challenge]);
 await db.query(`INSERT INTO posts(user_id,author_name,text,category,visibility,moderation_status,daily_challenge_id,created_at)
 VALUES ($1,'Eligible one','entry one','General','public','approved',$6,now()-interval '2 hours'),
 ($2,'Eligible two','entry two','General','public','approved',$6,now()-interval '2 hours'),
 ($3,'Unverified','entry three','General','public','approved',$6,now()-interval '2 hours'),
 ($4,'Suspended','entry four','General','public','approved',$6,now()-interval '2 hours'),
 ($5,'Banned','entry five','General','public','approved',$6,now()-interval '2 hours')`,
 [one,two,unverified,suspended,banned,challenge]);
 await db.query("UPDATE daily_challenges SET ends_at=now()-interval '1 second' WHERE id=$1",[challenge]);
 const result=await db.query('SELECT public.draw_daily_challenge_winners($1,$2) AS result',[challenge,admin]);
 assert.equal(result.rows[0].result.eligible_entry_count,2);
 assert.equal(result.rows[0].result.winners.length,2);
 assert.deepEqual(new Set(result.rows[0].result.winners.map(w=>w.user_id)),new Set([one,two]));
 await assert.rejects(()=>db.query('SELECT public.draw_daily_challenge_winners($1,$2)',[challenge,admin]),/Winners have already been selected/);
 const statuses=await db.query('SELECT status FROM daily_challenges WHERE id=$1',[challenge]);
 assert.equal(statuses.rows[0].status,'closed');
 const reward=await db.query('SELECT status FROM daily_challenge_rewards WHERE challenge_id=$1',[challenge]);
 assert.equal(reward.rows[0].status,'locked');
 await assert.rejects(()=>db.query('SELECT public.draw_daily_challenge_winners($1,$2)',[challenge,admin]),/already been selected/);
 await db.close();
});

test('database winner draw refuses to select when no eligible entries exist',async()=>{
 const db=await fixture();const admin=id(61),unverified=id(62),challenge=id(63);
 await db.query('INSERT INTO users(id,is_admin) VALUES ($1,true)',[admin]);
 await db.query('INSERT INTO users(id,phone_verified) VALUES ($1,false)',[unverified]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,starts_at,ends_at,status)
 VALUES ($1,'QA no eligible entries','Share your neighbourhood story for a chance to win','general','discussion','national','2000-01-01'::timestamptz,'2999-01-01'::timestamptz,'active')`,[challenge]);
 await db.query(`INSERT INTO daily_challenge_rewards(challenge_id,funding_source,reward_type,network,value_kobo,winner_count,budget_kobo,terms,status)
 VALUES ($1,'yrdly','airtime','any',10000,1,10000,'One verified user can receive airtime','approved')`,[challenge]);
 await db.query(`INSERT INTO posts(user_id,author_name,text,category,visibility,moderation_status,daily_challenge_id,created_at)
 VALUES ($1,'Unverified','entry','General','public','approved',$2,now()-interval '2 hours')`,[unverified,challenge]);
 await db.query("UPDATE daily_challenges SET ends_at=now()-interval '1 hour' WHERE id=$1",[challenge]);
 await db.query("UPDATE daily_challenges SET ends_at=now()-interval '1 second' WHERE id=$1",[challenge]);
 await assert.rejects(()=>db.query('SELECT public.draw_daily_challenge_winners($1,$2)',[challenge,admin]),/No entries meet the verified-account eligibility requirement/);
 const challengeState=await db.query('SELECT status FROM daily_challenges WHERE id=$1',[challenge]);
 const rewardState=await db.query('SELECT status FROM daily_challenge_rewards WHERE challenge_id=$1',[challenge]);
 assert.equal(challengeState.rows[0].status,'active');
 assert.equal(rewardState.rows[0].status,'approved');
 await db.close();
});

test('winner draw uses all eligible entries beyond the API row cap and commits once',async()=>{
 const db=await fixture();const admin=id(51);const challenge=id(52);
 await db.query('INSERT INTO users(id,is_admin) VALUES ($1,true)',[admin]);
 await db.query("INSERT INTO daily_challenges(id,title,prompt,category,format,scope,starts_at,ends_at,status) VALUES ($1,'QA national giveaway','Share a useful story with the community','general','discussion','national','2000-01-01'::timestamptz,'2999-01-01'::timestamptz,'active')",[challenge]);
 await db.query("WITH created AS (INSERT INTO users(id,phone_verified,status,is_suspended,is_banned) SELECT gen_random_uuid(),true,'active',false,false FROM generate_series(1,1005) RETURNING id) INSERT INTO posts(user_id,category,visibility,moderation_status,daily_challenge_id,created_at) SELECT id,'General','public','approved',$1,now()-interval '10 minutes' FROM created",[challenge]);
 const unverified=id(53),suspended=id(54),banned=id(55);
 await db.query("INSERT INTO users(id,phone_verified,status,is_suspended,is_banned) VALUES ($1,false,'active',false,false),($2,true,'active',true,false),($3,true,'active',false,true)",[unverified,suspended,banned]);
 await db.query("INSERT INTO posts(user_id,category,visibility,moderation_status,daily_challenge_id,created_at) VALUES ($1,'General','public','approved',$4,now()-interval '10 minutes'),($2,'General','public','approved',$4,now()-interval '10 minutes'),($3,'General','public','approved',$4,now()-interval '10 minutes')",[unverified,suspended,banned,challenge]);
 await db.query("INSERT INTO daily_challenge_rewards(challenge_id,funding_source,reward_type,network,value_kobo,winner_count,budget_kobo,terms,status) VALUES ($1,'yrdly','airtime','MTN',10000,2,20000,'Two verified eligible users receive airtime','approved')",[challenge]);
 await db.query("UPDATE daily_challenges SET ends_at=now()-interval '1 second' WHERE id=$1",[challenge]);
 const result=await db.query('SELECT public.draw_daily_challenge_winners($1,$2) AS result',[challenge,admin]);
 const payload=result.rows[0].result;
 assert.equal(payload.eligible_entry_count,1005);
 assert.equal(payload.winners.length,2);
 assert.equal(new Set(payload.winners.map(w=>w.user_id)).size,2);
 const states=await db.query('SELECT c.status AS challenge_status,r.status AS reward_status FROM daily_challenges c JOIN daily_challenge_rewards r ON r.challenge_id=c.id WHERE c.id=$1',[challenge]);
 assert.deepEqual(states.rows,[{challenge_status:'closed',reward_status:'locked'}]);
 await db.query("UPDATE daily_challenge_winners SET approval_status='approved',approved_by=$2,approved_at=now(),delivery_status='delivered',delivery_reference='QA-REF-'||user_id::text,delivery_channel='manual_airtime',delivery_amount_kobo=10000,delivery_updated_by=$2,delivery_updated_at=now(),delivered_at=now() WHERE challenge_id=$1",[challenge,admin]);
 const reconciled=await db.query('SELECT public.reconcile_daily_challenge_reward_fulfilment($1) AS status',[challenge]);
 assert.equal(reconciled.rows[0].status,'fulfilled');
 const contactPerms=await db.query("SELECT has_table_privilege('anon','public.daily_challenge_reward_contact_access_logs','select') AS anon_read,has_table_privilege('authenticated','public.daily_challenge_reward_contact_access_logs','select') AS authenticated_read,has_table_privilege('service_role','public.daily_challenge_reward_contact_access_logs','insert') AS service_insert");
 assert.deepEqual(contactPerms.rows,[{anon_read:false,authenticated_read:false,service_insert:true}]);
 await assert.rejects(()=>db.query('SELECT public.draw_daily_challenge_winners($1,$2)',[challenge,admin]),/Winners have already been selected/);
 await db.close();
});

test('reward fulfilment reconciliation is safe when winners complete at different times',async()=>{
 const db=await fixture();const admin=id(71),one=id(72),two=id(73),challenge=id(74),reward=id(75),postOne=id(76),postTwo=id(77);
 await db.query('INSERT INTO users(id,is_admin,phone_verified) VALUES ($1,true,false),($2,false,true),($3,false,true)',[admin,one,two]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,starts_at,ends_at,status)
 VALUES ($1,'QA fulfilment reconciliation','Share your neighbourhood story','general','discussion','national','2000-01-01'::timestamptz,'2999-01-01'::timestamptz,'active')`,[challenge]);
 await db.query(`INSERT INTO daily_challenge_rewards(id,challenge_id,funding_source,reward_type,network,value_kobo,winner_count,budget_kobo,terms,status)
 VALUES ($1,$2,'yrdly','airtime','any',10000,2,20000,'Two verified winners receive airtime','locked')`,[reward,challenge]);
 await db.query(`INSERT INTO posts(id,user_id,author_name,text,category,daily_challenge_id)
 VALUES ($1,$2,'Winner one','entry one','General',$3),($4,$5,'Winner two','entry two','General',$3)`,[postOne,one,challenge,postTwo,two]);
 await db.query(`INSERT INTO daily_challenge_winners(challenge_id,reward_id,user_id,submission_post_id,selection_method,eligible_entry_count,selection_batch,approval_status,approved_by,approved_at,delivery_status,delivery_reference,delivery_channel,delivery_amount_kobo,delivery_updated_by,delivery_updated_at,delivered_at)
 VALUES ($1,$2,$3,$4,'random_draw',2,$5,'approved',$8,now(),'delivered','QA-REF','manual_airtime',10000,$8,now(),now()),
        ($1,$2,$6,$7,'random_draw',2,$5,'approved',$8,now(),'verified',NULL,NULL,NULL,NULL,NULL,NULL)`,[challenge,reward,one,postOne,id(78),two,postTwo,admin]);
 const first=await db.query('SELECT public.reconcile_daily_challenge_reward_fulfilment($1) AS status',[challenge]);
 assert.equal(first.rows[0].status,'locked');
 await db.query("UPDATE daily_challenge_winners SET delivery_status='delivered',delivery_reference='QA-REF-2',delivery_channel='manual_airtime',delivery_amount_kobo=10000,delivery_updated_by=$3,delivery_updated_at=now(),delivered_at=now() WHERE challenge_id=$1 AND user_id=$2",[challenge,two,admin]);
 const final=await db.query('SELECT public.reconcile_daily_challenge_reward_fulfilment($1) AS status',[challenge]);
 assert.equal(final.rows[0].status,'fulfilled');
 const rewardState=await db.query('SELECT status FROM daily_challenge_rewards WHERE id=$1',[reward]);
 assert.equal(rewardState.rows[0].status,'fulfilled');
 await db.close();
});

test('recipient contact audit is private to service-role operations',async()=>{
 const db=await fixture();
 const result=await db.query(`SELECT c.relrowsecurity AS rls,
   has_table_privilege('authenticated','public.daily_challenge_reward_contact_access_logs','SELECT') AS authenticated_can_read,
   has_table_privilege('service_role','public.daily_challenge_reward_contact_access_logs','INSERT') AS service_can_insert
   FROM pg_class c WHERE c.oid='public.daily_challenge_reward_contact_access_logs'::regclass`);
 assert.equal(result.rows[0].rls,true);
 assert.equal(result.rows[0].authenticated_can_read,false);
 assert.equal(result.rows[0].service_can_insert,true);
 await db.close();
});

test('RLS only exposes local challenges to accounts in their saved home area',async()=>{
 const db=await fixture();const localUser=id(91);const outsider=id(92);const localChallenge=id(93);const nationalChallenge=id(94);
 await db.query("INSERT INTO users(id,home_state,home_lga,home_ward) VALUES ($1,'Lagos','Ikeja','Ward 1'),($2,'Ogun','Abeokuta','Ward 2')",[localUser,outsider]);
 await db.query("INSERT INTO daily_challenges(id,title,prompt,category,format,scope,state,lga,starts_at,ends_at,status) VALUES ($1,'Lagos LGA challenge','Share a useful local story','general','discussion','lga','Lagos','Ikeja',now()-interval '1 hour',now()+interval '1 hour','active'),($2,'National challenge','Share a story from anywhere in Nigeria','general','discussion','national',null,null,now()-interval '1 hour',now()+interval '1 hour','active')",[localChallenge,nationalChallenge]);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[outsider]);
 await db.query('SET ROLE authenticated');
 const hidden=await db.query('SELECT count(*)::int AS count FROM daily_challenges WHERE id=$1',[localChallenge]);
 assert.equal(hidden.rows[0].count,0);
 await db.query('RESET ROLE');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[localUser]);
 await db.query('SET ROLE authenticated');
 const visible=await db.query('SELECT count(*)::int AS count FROM daily_challenges WHERE id=$1',[localChallenge]);
 assert.equal(visible.rows[0].count,1);
 await db.query('RESET ROLE');
 await db.query("SELECT set_config('request.jwt.claim.sub','',false)");
 await db.query('SET ROLE anon');
 const national=await db.query('SELECT count(*)::int AS count FROM daily_challenges WHERE id=$1',[nationalChallenge]);
 assert.equal(national.rows[0].count,1);
 await db.query('RESET ROLE');
 await db.close();
});

test('database RLS restricts local challenge reads to saved home area',async()=>{
 const db=await fixture();const local=id(81),sameState=id(82),foreign=id(83);
 await db.query(`INSERT INTO users(id,home_state,home_lga,home_ward) VALUES
 ($1,'Lagos','Ikeja','Ward 1'),($2,'Lagos','Surulere','Ward 9'),($3,'Ogun','Abeokuta','Ward 2')`,[local,sameState,foreign]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,state,lga,ward,starts_at,ends_at,status) VALUES
 ($1,'National QA','A national challenge for everyone','general','discussion','national',NULL,NULL,NULL,now()-interval '1 hour',now()+interval '1 hour','active'),
 ($2,'Lagos QA','A state challenge','general','discussion','state','Lagos',NULL,NULL,now()-interval '1 hour',now()+interval '1 hour','active'),
 ($3,'Ikeja QA','An LGA challenge','general','discussion','lga','Lagos','Ikeja',NULL,now()-interval '1 hour',now()+interval '1 hour','active'),
 ($4,'Ward 1 QA','A ward challenge','general','discussion','ward','Lagos','Ikeja','Ward 1',now()-interval '1 hour',now()+interval '1 hour','active')`,[id(84),id(85),id(86),id(87)]);
 await db.exec('SET ROLE authenticated');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[local]);
 const localRows=await db.query('SELECT title FROM daily_challenges ORDER BY title');
 assert.deepEqual(localRows.rows.map(row=>row.title),['Ikeja QA','Lagos QA','National QA','Ward 1 QA']);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[sameState]);
 const sameStateRows=await db.query('SELECT title FROM daily_challenges ORDER BY title');
 assert.deepEqual(sameStateRows.rows.map(row=>row.title),['Lagos QA','National QA']);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[foreign]);
 const foreignRows=await db.query('SELECT title FROM daily_challenges ORDER BY title');
 assert.deepEqual(foreignRows.rows.map(row=>row.title),['National QA']);
 await db.exec('RESET ROLE');
 await db.exec('SET ROLE anon');
 await db.query("SELECT set_config('request.jwt.claim.sub','',false)");
 const anonymousRows=await db.query('SELECT title FROM daily_challenges ORDER BY title');
 assert.deepEqual(anonymousRows.rows.map(row=>row.title),['National QA']);
 await db.close();
});

test('RLS applies local challenge scope to linked public posts but not ordinary posts',async()=>{
 const db=await fixture();const localUser=id(111);const outsider=id(112);const localChallenge=id(113);const nationalChallenge=id(114);
 await db.query("INSERT INTO users(id,home_state,home_lga,home_ward) VALUES ($1,'Lagos','Ikeja','Ward 1'),($2,'Ogun','Abeokuta','Ward 2')",[localUser,outsider]);
 await db.query("INSERT INTO daily_challenges(id,title,prompt,category,format,scope,state,lga,starts_at,ends_at,status) VALUES ($1,'Lagos LGA challenge','Share a useful local story','general','discussion','lga','Lagos','Ikeja',now()-interval '1 hour',now()+interval '1 hour','active'),($2,'National challenge','Share a story from anywhere in Nigeria','general','discussion','national',null,null,now()-interval '1 hour',now()+interval '1 hour','active')",[localChallenge,nationalChallenge]);
 await db.query("INSERT INTO posts(user_id,category,visibility,moderation_status,daily_challenge_id,state,lga,ward) VALUES ($1,'General','public','approved',$2,'Lagos','Ikeja','Ward 1'),($1,'General','public','approved',$3,NULL,NULL,NULL),($1,'General','public','approved',null,NULL,NULL,NULL)",[localUser,localChallenge,nationalChallenge]);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[outsider]);
 await db.query('SET ROLE authenticated');
 const hidden=await db.query('SELECT count(*)::int AS count FROM posts WHERE daily_challenge_id=$1',[localChallenge]);
 assert.equal(hidden.rows[0].count,0);
 const national=await db.query('SELECT count(*)::int AS count FROM posts WHERE daily_challenge_id=$1',[nationalChallenge]);
 assert.equal(national.rows[0].count,1);
 const ordinary=await db.query('SELECT count(*)::int AS count FROM posts WHERE daily_challenge_id IS NULL');
 assert.equal(ordinary.rows[0].count,1);
 await db.query('RESET ROLE');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[localUser]);
 await db.query('SET ROLE authenticated');
 const visible=await db.query('SELECT count(*)::int AS count FROM posts WHERE daily_challenge_id=$1',[localChallenge]);
 assert.equal(visible.rows[0].count,1);
 await db.query('RESET ROLE');
 await db.query("SELECT set_config('request.jwt.claim.sub','',false)");
 await db.query('SET ROLE anon');
 const anonLocal=await db.query('SELECT count(*)::int AS count FROM posts WHERE daily_challenge_id=$1',[localChallenge]);
 assert.equal(anonLocal.rows[0].count,0);
 const anonNational=await db.query('SELECT count(*)::int AS count FROM posts WHERE daily_challenge_id=$1',[nationalChallenge]);
 assert.equal(anonNational.rows[0].count,1);
 await db.query('RESET ROLE');
 await db.close();
});

test('challenge post RLS preserves account visibility and local challenge boundaries',async()=>{
 const db=await fixture();const local=id(91),foreign=id(92),banned=id(93),localChallenge=id(94),nationalChallenge=id(95);
 await db.query(`INSERT INTO users(id,home_state,home_lga,home_ward,status,is_suspended,is_banned) VALUES
 ($1,'Lagos','Ikeja','Ward 1','active',false,false),
 ($2,'Ogun','Abeokuta','Ward 2','active',false,false),
 ($3,'Lagos','Ikeja','Ward 1','banned',false,true)`,[local,foreign,banned]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,state,lga,ward,starts_at,ends_at,status) VALUES
 ($1,'Lagos posts','Local challenge posts','general','discussion','state','Lagos',NULL,NULL,now()-interval '1 hour',now()+interval '1 hour','active'),
 ($2,'National posts','National challenge posts','general','discussion','national',NULL,NULL,NULL,now()-interval '1 hour',now()+interval '1 hour','active')`,[localChallenge,nationalChallenge]);
 await db.query(`INSERT INTO posts(user_id,author_name,text,category,visibility,state,lga,ward,daily_challenge_id,moderation_status) VALUES
 ($1,'Lagos resident','local challenge entry','General','public','Lagos','Ikeja','Ward 1',$4,'approved'),
 ($2,'Ogun resident','national challenge entry','General','public','Ogun','Abeokuta','Ward 2',$5,'approved'),
 ($3,'Banned resident','banned national entry','General','public','Lagos','Ikeja','Ward 1',$5,'approved'),
 ($1,'Lagos resident','ordinary public post','General','public','Lagos','Ikeja','Ward 1',NULL,'approved')`,[local,foreign,banned,localChallenge,nationalChallenge]);
 await db.exec('SET ROLE authenticated');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[local]);
 const localPosts=await db.query('SELECT text FROM posts ORDER BY text');
 assert.deepEqual(localPosts.rows.map(row=>row.text),['local challenge entry','national challenge entry','ordinary public post']);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[foreign]);
 const foreignPosts=await db.query('SELECT text FROM posts ORDER BY text');
 assert.deepEqual(foreignPosts.rows.map(row=>row.text),['national challenge entry','ordinary public post']);
 await db.exec('RESET ROLE');
 await db.exec('SET ROLE anon');
 await db.query("SELECT set_config('request.jwt.claim.sub','',false)");
 const anonPosts=await db.query('SELECT text FROM posts ORDER BY text');
 assert.deepEqual(anonPosts.rows.map(row=>row.text),['national challenge entry','ordinary public post']);
 await db.close();
});

test('post RLS hides local challenge entries outside the saved home area without hiding national posts',async()=>{
 const db=await fixture();const author=id(111),local=id(112),outsider=id(113),localChallenge=id(114),nationalChallenge=id(115);
 await db.query("INSERT INTO users(id,home_state,home_lga,home_ward) VALUES ($1,'Lagos','Ikeja','Ward 1'),($2,'Lagos','Ikeja','Ward 1'),($3,'Ogun','Abeokuta','Ward 2')",[author,local,outsider]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,state,lga,starts_at,ends_at,status)
 VALUES ($1,'Lagos local post','A local challenge','general','discussion','lga','Lagos','Ikeja',now()-interval '1 hour',now()+interval '1 hour','active'),
        ($2,'National post','A national challenge','general','discussion','national',NULL,NULL,now()-interval '1 hour',now()+interval '1 hour','active')`,[localChallenge,nationalChallenge]);
 await db.query(`INSERT INTO posts(user_id,author_name,text,category,visibility,moderation_status,daily_challenge_id,state,lga,ward)
 VALUES ($1,'Author','local entry','General','public','approved',$2,'Lagos','Ikeja','Ward 1'),
        ($1,'Author','national entry','General','public','approved',$3,NULL,NULL,NULL),
        ($1,'Author','ordinary public post','General','public','approved',NULL,NULL,NULL,NULL)`,[author,localChallenge,nationalChallenge]);
 await db.query('SET ROLE authenticated');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[local]);
 const localPosts=await db.query('SELECT text FROM posts ORDER BY text');
 assert.deepEqual(localPosts.rows.map(row=>row.text),['local entry','national entry','ordinary public post']);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[outsider]);
 const outsiderPosts=await db.query('SELECT text FROM posts ORDER BY text');
 assert.deepEqual(outsiderPosts.rows.map(row=>row.text),['national entry','ordinary public post']);
 await db.query('RESET ROLE');
 await db.close();
});

test('cash reward approval, manual transfer and two-person confirmation are enforced',async()=>{
 const db=await fixture();
 const firstAdmin=id(121),secondAdmin=id(122),winnerUser=id(123),challenge=id(124),reward=id(125),post=id(126);
 await db.query('INSERT INTO users(id,is_admin,phone_verified) VALUES ($1,true,false),($2,true,false),($3,false,true)',[firstAdmin,secondAdmin,winnerUser]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,starts_at,ends_at,status)
 VALUES ($1,'Cash prize QA','Share a useful local story with YRDLY','general','discussion','national',now()-interval '1 hour',now()+interval '1 hour','active')`,[challenge]);
 await db.query(`INSERT INTO daily_challenge_rewards(id,challenge_id,funding_source,reward_type,network,value_kobo,winner_count,budget_kobo,terms,status)
 VALUES ($1,$2,'yrdly','cash',NULL,100000,1,100000,'One eligible winner receives a cash prize by bank transfer','locked')`,[reward,challenge]);
 await db.query(`INSERT INTO posts(id,user_id,author_name,text,category,daily_challenge_id)
 VALUES ($1,$2,'Cash winner','eligible entry','General',$3)`,[post,winnerUser,challenge]);
 await db.query("UPDATE daily_challenges SET status='closed' WHERE id=$1",[challenge]);
 await db.query(`INSERT INTO daily_challenge_winners(challenge_id,reward_id,user_id,submission_post_id,selection_method,eligible_entry_count,selection_batch)
 VALUES ($1,$2,$3,$4,'random_draw',1,$5)`,[challenge,reward,winnerUser,post,id(127)]);
 await db.query("UPDATE daily_challenge_winners SET approval_status='approved',approved_by=$2,approved_at=now() WHERE challenge_id=$1",[challenge,firstAdmin]);
 await assert.rejects(()=>db.query("UPDATE daily_challenge_winners SET delivery_status='verified',delivery_updated_by=$2,delivery_updated_at=now() WHERE challenge_id=$1",[challenge,firstAdmin]),/bank details must be confirmed/);
 await db.query("UPDATE daily_challenge_winners SET cash_recipient_details_confirmed_at=now(),cash_recipient_details_confirmed_by=$2 WHERE challenge_id=$1",[challenge,firstAdmin]);
 await db.query("UPDATE daily_challenge_winners SET delivery_status='verified',delivery_updated_by=$2,delivery_updated_at=now() WHERE challenge_id=$1",[challenge,firstAdmin]);
 await db.query("UPDATE daily_challenge_winners SET delivery_status='awaiting_confirmation',delivery_channel='bank_transfer',delivery_amount_kobo=100000,delivery_reference='BANK-QA-REF',delivery_updated_by=$2,delivery_updated_at=now() WHERE challenge_id=$1",[challenge,firstAdmin]);
 await assert.rejects(()=>db.query("UPDATE daily_challenge_winners SET delivery_status='delivered',cash_transfer_confirmed_by=$2,cash_transfer_confirmed_at=now(),delivered_at=now() WHERE challenge_id=$1",[challenge,firstAdmin]),/different administrator/);
 await db.query("UPDATE daily_challenge_winners SET delivery_status='delivered',cash_transfer_confirmed_by=$2,cash_transfer_confirmed_at=now(),delivered_at=now() WHERE challenge_id=$1",[challenge,secondAdmin]);
 const audit=await db.query("SELECT action FROM daily_challenge_reward_audit WHERE challenge_id=$1 ORDER BY created_at",[challenge]);
 assert.deepEqual(new Set(audit.rows.map(row=>row.action)),new Set(['winner_approved','cash_recipient_details_confirmed','recipient_verified','cash_transfer_submitted','cash_transfer_confirmed']));
 const notifications=await db.query("SELECT type,title,data->>'status' AS status FROM notifications WHERE user_id=$1 ORDER BY created_at",[winnerUser]);
 assert.deepEqual(new Set(notifications.rows.map(row=>row.status)),new Set(['approved','delivered']));
 assert.ok(notifications.rows.every(row=>row.type==='daily_challenge_reward'));
 assert.equal(notifications.rows.length,2);
 assert.ok(notifications.rows.every(row=>row.type==='daily_challenge_reward'));
 assert.ok(notifications.rows.some(row=>row.title==='You won a YRDLY Daily Challenge'));
 assert.ok(notifications.rows.some(row=>row.title==='Your YRDLY reward has been fulfilled'));
 const status=await db.query("SELECT public.reconcile_daily_challenge_reward_fulfilment($1) AS status",[challenge]);
 assert.equal(status.rows[0].status,'fulfilled');
 const permissions=await db.query("SELECT has_table_privilege('anon','public.daily_challenge_reward_audit','select') AS anon_read,has_table_privilege('authenticated','public.daily_challenge_reward_audit','select') AS authenticated_read");
 assert.deepEqual(permissions.rows,[{anon_read:false,authenticated_read:false}]);
 await db.close();
});

test('monthly YRDLY reward cap reserves approved challenge budgets and prevents overspend',async()=>{
 const db=await fixture();const admin=id(131),challengeOne=id(132),challengeTwo=id(133),rewardOne=id(134),rewardTwo=id(135);
 await db.query('INSERT INTO users(id,is_admin) VALUES ($1,true)',[admin]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,starts_at,ends_at,status)
 VALUES ($1,'Monthly cap one','Share a local story for a cash reward','general','discussion','national',(date_trunc('month',now() AT TIME ZONE 'Africa/Lagos')+interval '2 days') AT TIME ZONE 'Africa/Lagos',(date_trunc('month',now() AT TIME ZONE 'Africa/Lagos')+interval '3 days') AT TIME ZONE 'Africa/Lagos','draft'),
        ($2,'Monthly cap two','Share another local story for a cash reward','general','discussion','national',(date_trunc('month',now() AT TIME ZONE 'Africa/Lagos')+interval '3 days') AT TIME ZONE 'Africa/Lagos',(date_trunc('month',now() AT TIME ZONE 'Africa/Lagos')+interval '4 days') AT TIME ZONE 'Africa/Lagos','draft')`,[challengeOne,challengeTwo]);
 await db.query(`INSERT INTO daily_challenge_rewards(id,challenge_id,funding_source,reward_type,network,value_kobo,winner_count,budget_kobo,terms,status)
 VALUES ($1,$2,'yrdly','cash',NULL,10000,1,15000,'One winner receives a cash reward','draft'),
        ($3,$4,'yrdly','cash',NULL,10000,1,10000,'One winner receives a cash reward','draft')`,[rewardOne,challengeOne,rewardTwo,challengeTwo]);
 const period=await db.query("SELECT date_trunc('month',now() AT TIME ZONE 'Africa/Lagos')::date AS period");
 const month=period.rows[0].period;
 const configured=await db.query('SELECT * FROM public.set_daily_challenge_monthly_budget($1,20000,$2)',[month,admin]);
 assert.equal(Number(configured.rows[0].budget_kobo),20000);
 const approved=await db.query('SELECT * FROM public.approve_daily_challenge_reward($1,$2)',[challengeOne,admin]);
 await assert.rejects(()=>db.query("UPDATE daily_challenge_rewards SET value_kobo=value_kobo+10000,status='draft' WHERE id=$1",[rewardOne]),/cannot be edited or reset to draft/);
 await assert.rejects(()=>db.query("UPDATE daily_challenges SET starts_at=starts_at+interval '1 month' WHERE id=$1",[challengeOne]),/cannot move to another budget month/);
 assert.equal(approved.rows[0].status,'approved');
 assert.equal(Number(approved.rows[0].committed_budget_kobo),15000);
 await assert.rejects(()=>db.query('SELECT * FROM public.approve_daily_challenge_reward($1,$2)',[challengeTwo,admin]),/exceeds the remaining YRDLY monthly giveaway budget/);
 await assert.rejects(()=>db.query('SELECT * FROM public.set_daily_challenge_monthly_budget($1,10000,$2)',[month,admin]),/cannot be lower than already committed rewards/);
 await db.query('SELECT * FROM public.set_daily_challenge_monthly_budget($1,30000,$2)',[month,admin]);
 const second=await db.query('SELECT * FROM public.approve_daily_challenge_reward($1,$2)',[challengeTwo,admin]);
 assert.equal(second.rows[0].status,'approved');
 assert.equal(Number(second.rows[0].committed_budget_kobo),25000);
 const allBudgetPeriods=await db.query('SELECT * FROM public.get_daily_challenge_monthly_reward_budgets() WHERE period_start=$1',[month]);
 assert.equal(allBudgetPeriods.rows.length,1,'current month budget row should be returned');
 assert.equal(Number(allBudgetPeriods.rows[0].committed_budget_kobo),25000);
 const budgetAudit=await db.query('SELECT previous_budget_kobo,new_budget_kobo FROM daily_challenge_reward_budget_audit WHERE period_start=$1 ORDER BY new_budget_kobo',[month]);
 assert.equal(budgetAudit.rows.length,2);
 assert.equal(Number(budgetAudit.rows[0].new_budget_kobo),20000);
 assert.equal(Number(budgetAudit.rows[1].previous_budget_kobo),20000);
 assert.equal(Number(budgetAudit.rows[1].new_budget_kobo),30000);
 const rewardAudit=await db.query("SELECT action FROM daily_challenge_reward_audit WHERE challenge_id IN ($1,$2) AND winner_id IS NULL",[challengeOne,challengeTwo]);
 assert.equal(rewardAudit.rows.length,2);
 assert.ok(rewardAudit.rows.every(row=>row.action==='challenge_reward_approved'));
 await db.close();
});


test('manual airtime and data fulfilment require approval, channel and provider reference',async()=>{
 const db=await fixture();const admin=id(91),user=id(92),airChallenge=id(93),dataChallenge=id(94);
 const airReward=id(95),dataReward=id(96),airPost=id(97),dataPost=id(98),batch=id(99);
 await db.query('INSERT INTO users(id,is_admin) VALUES ($1,true)',[admin]);
 await db.query("INSERT INTO users(id,phone_verified,status) VALUES ($1,true,'active')",[user]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,starts_at,ends_at,status)
 VALUES ($1,'QA airtime delivery','Test manual airtime fulfilment for a challenge','general','discussion','national',now()-interval '2 days',now()+interval '1 day','active'),
        ($2,'QA data reward','Test data fulfilment','general','discussion','national',now()-interval '2 days',now()+interval '1 day','active')`,[airChallenge,dataChallenge]);
 await db.query(`INSERT INTO daily_challenge_rewards(id,challenge_id,funding_source,reward_type,network,data_size_mb,value_kobo,winner_count,budget_kobo,terms,status)
 VALUES ($1,$2,'yrdly','airtime','MTN',NULL,10000,1,10000,'Manual airtime fulfilment QA','locked'),
        ($3,$4,'yrdly','data','Airtel',1024,15000,1,15000,'Manual data fulfilment QA','locked')`,[airReward,airChallenge,dataReward,dataChallenge]);
 await db.query(`INSERT INTO posts(id,user_id,author_name,text,category,daily_challenge_id)
 VALUES ($1,$3,'QA User','Airtime entry','General',$2),($4,$3,'QA User','Data entry','General',$5)`,[airPost,airChallenge,user,dataPost,dataChallenge]);
 await db.query("UPDATE daily_challenges SET ends_at=now()-interval '1 second',status='closed' WHERE id IN ($1,$2)",[airChallenge,dataChallenge]);
 await db.query(`INSERT INTO daily_challenge_winners(challenge_id,reward_id,user_id,submission_post_id,selection_method,eligible_entry_count,selection_batch,selected_by)
 VALUES ($1,$2,$3,$4,'random_draw',1,$5,$6),($7,$8,$3,$9,'random_draw',1,$5,$6)`,
 [airChallenge,airReward,user,airPost,batch,admin,dataChallenge,dataReward,dataPost]);
 for(const challenge of [airChallenge,dataChallenge]){
   await db.query("UPDATE daily_challenge_winners SET approval_status='approved',approved_by=$2,approved_at=now() WHERE challenge_id=$1",[challenge,admin]);
   await db.query("UPDATE daily_challenge_winners SET delivery_status='verified',delivery_updated_by=$2,delivery_updated_at=now() WHERE challenge_id=$1",[challenge,admin]);
 }
 await assert.rejects(()=>db.query("UPDATE daily_challenge_winners SET delivery_status='delivered' WHERE challenge_id=$1",[airChallenge]),/requires approval, channel and transaction reference/);
 await db.query("UPDATE daily_challenge_winners SET delivery_status='delivered',delivery_channel='manual_airtime',delivery_amount_kobo=10000,delivery_reference='QA-MTN-REF',delivery_updated_by=$2,delivery_updated_at=now(),delivered_at=now() WHERE challenge_id=$1",[airChallenge,admin]);
 await db.query("UPDATE daily_challenge_winners SET delivery_status='delivered',delivery_channel='manual_data',delivery_amount_kobo=15000,delivery_reference='QA-AIRTEL-DATA-REF',delivery_updated_by=$2,delivery_updated_at=now(),delivered_at=now() WHERE challenge_id=$1",[dataChallenge,admin]);
 const actions=await db.query("SELECT action FROM daily_challenge_reward_audit WHERE action='airtime_data_fulfilled'");
 assert.equal(actions.rows.length,2);
 await db.close();
});

test('a manual bank transfer reference cannot be reused for another winner',async()=>{
 const db=await fixture();
 const admin=id(141),userOne=id(142),userTwo=id(143),challengeOne=id(144),challengeTwo=id(145),rewardOne=id(146),rewardTwo=id(147),postOne=id(148),postTwo=id(149);
 await db.query('INSERT INTO users(id,is_admin,phone_verified) VALUES ($1,true,false),($2,false,true),($3,false,true)',[admin,userOne,userTwo]);
 await db.query(`INSERT INTO daily_challenges(id,title,prompt,category,format,scope,starts_at,ends_at,status)
 VALUES ($1,'Reference QA one','Test provider reference uniqueness','general','discussion','national',now()-interval '1 day',now()+interval '1 day','closed'),
        ($2,'Reference QA two','Test provider reference uniqueness','general','discussion','national',now()-interval '1 day',now()+interval '1 day','closed')`,[challengeOne,challengeTwo]);
 await db.query(`INSERT INTO daily_challenge_rewards(id,challenge_id,funding_source,reward_type,network,value_kobo,winner_count,budget_kobo,terms,status)
 VALUES ($1,$2,'yrdly','cash',NULL,10000,1,10000,'Cash QA','locked'),
        ($3,$4,'yrdly','cash',NULL,10000,1,10000,'Cash QA','locked')`,[rewardOne,challengeOne,rewardTwo,challengeTwo]);
 await db.query(`INSERT INTO posts(id,user_id,author_name,text,category) VALUES ($1,$2,'Winner One','QA','General'),($3,$4,'Winner Two','QA','General')`,[postOne,userOne,postTwo,userTwo]);
 await db.query(`INSERT INTO daily_challenge_winners(challenge_id,reward_id,user_id,submission_post_id,selection_method,eligible_entry_count,selection_batch)
 VALUES ($1,$2,$3,$4,'random_draw',1,$5),($6,$7,$8,$9,'random_draw',1,$10)`,[challengeOne,rewardOne,userOne,postOne,id(150),challengeTwo,rewardTwo,userTwo,postTwo,id(151)]);
 await db.query("UPDATE daily_challenge_winners SET approval_status='approved',approved_by=$2,approved_at=now() WHERE challenge_id IN ($1,$3)",[challengeOne,admin,challengeTwo]);
 await db.query("UPDATE daily_challenge_winners SET cash_recipient_bank_name='QA Bank',cash_recipient_account_last4='5678',cash_recipient_details_confirmed_at=now(),cash_recipient_details_confirmed_by=$2,delivery_status='verified',delivery_updated_by=$2,delivery_updated_at=now() WHERE challenge_id IN ($1,$3)",[challengeOne,admin,challengeTwo]);
 await db.query("UPDATE daily_challenge_winners SET delivery_status='awaiting_confirmation',delivery_channel='bank_transfer',delivery_amount_kobo=10000,delivery_reference='DUPLICATE-QA-REF',delivery_updated_by=$2,delivery_updated_at=now() WHERE challenge_id=$1",[challengeOne,admin]);
 await assert.rejects(()=>db.query("UPDATE daily_challenge_winners SET delivery_status='awaiting_confirmation',delivery_channel='bank_transfer',delivery_amount_kobo=10000,delivery_reference='DUPLICATE-QA-REF',delivery_updated_by=$2,delivery_updated_at=now() WHERE challenge_id=$1",[challengeTwo,admin]),/duplicate key|unique constraint/i);
 await db.close();
});
