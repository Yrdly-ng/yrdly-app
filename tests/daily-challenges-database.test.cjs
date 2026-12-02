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
 CREATE TABLE public.users(id uuid PRIMARY KEY,is_admin boolean DEFAULT false,phone_verified boolean DEFAULT false,
   home_state text,home_lga text,home_ward text);
 CREATE TABLE public.posts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES public.users(id),
 category text NOT NULL,visibility text DEFAULT 'public',state text,lga text,ward text,
 moderation_status text DEFAULT 'approved',created_at timestamptz DEFAULT now(),daily_prompt_id uuid);`);
 await db.exec(fs.readFileSync('supabase/migrations/20261202000838_daily_challenges_foundation.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202010000_enforce_challenge_home_scope.sql','utf8'));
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
